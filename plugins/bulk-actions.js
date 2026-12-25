// Bulk actions: tick tracks on playlist and album pages, then like, queue, add or remove them all at once.
//   Removing works on your own playlists only. Palette: "Bulk actions: turn on|off". Starts off.
(async () => {
  await solstice.ready;
  const NAME = "Bulk actions";
  const store = solstice.storage("bulk-actions");
  const toast = (t) => solstice.ui.toast(`${NAME}: ${t}`);

  // Checked live in Spotify 1.3.13.
  const SEL = { row: 'main [data-testid="tracklist-row"]', playButton: "button[aria-label]" };
  const PAGE = /^\/(playlist|album|collection\/tracks)\b/;

  window.__solsticeBulkOff?.(); // re-injecting replaces the old instance
  let observer = null, bar = null, barKey = "", lastPath = "", warned = false, pending = false;
  const selected = new Map(); // "index|uri" -> { index, uri }

  // The row's React props carry uri, index, contextUri and canRemovePlaylistItems (a few fibers up).
  function rowProps(row) {
    const key = Object.keys(row).find((k) => k.startsWith("__reactFiber$"));
    for (let f = row[key], d = 0; f && d < 8; f = f.return, d++) if (f.memoizedProps?.uri && "index" in f.memoizedProps) return f.memoizedProps;
    return null;
  }

  function decorate() {
    if (!observer) return; // turned off while a pass was still pending
    const path = solstice.platform.getHistory().location.pathname;
    if (path !== lastPath) (lastPath = path), selected.clear();
    if (!PAGE.test(path)) return renderBar();
    const rows = document.querySelectorAll(SEL.row);
    if (rows.length && !warned && ![...rows].some(rowProps)) {
      warned = true;
      console.warn("[bulk-actions] no row props on", rows[0]);
      toast("can't read the track rows (Spotify changed?)");
    }
    for (const row of rows) {
      const p = rowProps(row);
      if (!p || p.contextUri?.startsWith("spotify:internal:")) continue; // "Recommended" rows under the list
      const k = `${p.index}|${p.uri}`;
      let box = row.querySelector(":scope > .sol-bulk");
      if (!box) {
        box = Object.assign(document.createElement("input"), { type: "checkbox", className: "sol-bulk" });
        box.style.cssText = "position:absolute;left:2px;top:50%;transform:translateY(-50%);margin:0;width:16px;height:16px;cursor:pointer;z-index:1;accent-color:var(--essential-bright-accent,#1ed760)";
        // Keep clicks and keys away from the row, where a double-click would start playback.
        for (const t of ["click", "dblclick", "mousedown", "pointerdown", "keydown"]) box.addEventListener(t, (e) => e.stopPropagation());
        box.addEventListener("change", () => {
          const q = rowProps(row);
          if (!q) return;
          const key = `${q.index}|${q.uri}`;
          box.checked ? selected.set(key, { index: q.index, uri: q.uri, canRemove: !!q.canRemovePlaylistItems, context: q.contextUri }) : selected.delete(key);
          renderBar();
        });
        if (getComputedStyle(row).position === "static") row.style.position = "relative";
        row.append(box);
      }
      const name = row.querySelector(SEL.playButton)?.getAttribute("aria-label")?.replace(/^Play /, "") || "track";
      box.setAttribute("aria-label", `Select ${name}`);
      box.checked = selected.has(k); // rows are recycled while scrolling
    }
    renderBar();
  }

  const items = () => [...selected.values()].sort((a, b) => a.index - b.index);

  async function act(label, fn) {
    try {
      await fn();
    } catch (e) {
      console.warn(`[bulk-actions] ${label}`, e);
      toast(`${label} failed: ${e?.message ?? e}`);
    }
  }

  async function addToPlaylist() {
    const walk = (list) => (list || []).flatMap((i) => (i.type === "folder" ? walk(i.items) : i.type === "playlist" ? [i] : []));
    const lists = walk((await solstice.service("RootlistAPI").getContents()).items).filter((p) => p.isOwnedBySelf || p.canAdd);
    if (!lists.length) return toast("no playlists you can add to");
    const label = Object.assign(document.createElement("label"), { textContent: "Playlist" });
    const select = document.createElement("select");
    select.style.cssText = "display:block;width:100%;margin-top:4px;padding:8px;border-radius:6px;border:1px solid var(--essential-subdued,#7c7c7c);background:var(--background-base,#121212);color:inherit;font:inherit";
    for (const p of lists) select.append(Object.assign(document.createElement("option"), { value: p.uri, textContent: p.name }));
    label.append(select);
    const uris = items().map((i) => i.uri);
    solstice.ui.dialog({
      title: `Add ${uris.length} track${uris.length > 1 ? "s" : ""} to a playlist`,
      body: label,
      buttons: [
        { label: "Cancel" },
        {
          label: "Add",
          primary: true,
          onClick: (close) => {
            close();
            act("add to playlist", async () => {
              for (let i = 0; i < uris.length; i += 100) {
                try {
                  await solstice.playlists.add(select.value, uris.slice(i, i + 100), { after: "end" });
                } catch (e) {
                  throw i ? new Error(`only the first ${i} of ${uris.length} were added (${e?.message ?? e})`) : e;
                }
              }
              toast(`added ${uris.length} to ${select.selectedOptions[0].textContent}`);
            });
          },
        },
      ],
    });
  }

  async function removeHere() {
    const sel = items();
    const ctx = sel[0]?.context;
    if (!ctx?.startsWith("spotify:playlist:") || !sel.every((i) => i.canRemove)) return toast("you can only remove from your own playlists");
    if (!(await solstice.ui.confirm("Remove tracks", `Remove ${sel.length} track${sel.length > 1 ? "s" : ""} from this playlist?`, "Remove"))) return;
    act("remove", async () => {
      // Removing needs each row's uid, which the row doesn't carry; read it at the same position.
      const rows = [];
      for (const i of sel) {
        const item = (await solstice.playlists.getContents(ctx, { offset: i.index, limit: 1 }))?.items?.[0];
        if (item?.uri !== i.uri || !item.uid) throw new Error("the playlist changed, reload the page and try again");
        rows.push({ uri: item.uri, uid: item.uid });
      }
      await solstice.service("PlaylistAPI").remove(ctx, rows);
      selected.clear();
      decorate();
      toast(`removed ${rows.length}`);
    });
  }

  // Rebuilt only when the selection changes, so keyboard focus on the bar survives Spotify's re-renders.
  function renderBar() {
    const n = selected.size;
    const key = [...selected.keys()].join(",");
    if (key === barKey && (bar || !n)) return;
    barKey = key;
    if (!n) return bar?.remove(), (bar = null);
    if (!bar) {
      bar = document.createElement("div");
      bar.setAttribute("role", "toolbar");
      bar.setAttribute("aria-label", "Selected tracks");
      bar.style.cssText =
        "position:fixed;bottom:160px;left:50%;transform:translateX(-50%);z-index:9999;display:flex;gap:8px;align-items:center;" +
        "padding:10px 14px;border-radius:12px;background:var(--background-elevated-base,#1f1f1f);color:var(--text-base,#fff);" +
        "box-shadow:0 8px 24px #000a;font-size:14px";
      document.body.append(bar);
    }
    const count = Object.assign(document.createElement("span"), { textContent: `${n} selected` });
    count.style.cssText = "font-weight:700;margin-right:4px";
    const uris = () => items().map((i) => i.uri);
    const btns = [
      solstice.ui.button("Like all", false, () =>
        act("like", async () => (await solstice.service("LibraryAPI").add({ uris: uris() }), toast(`liked ${n}`))),
      ),
      solstice.ui.button("Add to queue", false, () => act("queue", async () => (await solstice.player.queue(...uris()), toast(`queued ${n}`)))),
      solstice.ui.button("Add to playlist", false, () => act("add to playlist", addToPlaylist)),
    ];
    if (items().every((i) => i.canRemove && i.context?.startsWith("spotify:playlist:"))) btns.push(solstice.ui.button("Remove", false, removeHere));
    btns.push(solstice.ui.button("Clear", true, () => (selected.clear(), decorate())));
    bar.replaceChildren(count, ...btns);
  }

  function start() {
    // One pass per burst of mutations; Spotify re-renders rows a lot while scrolling.
    observer = new MutationObserver(() => pending || ((pending = true), setTimeout(() => ((pending = false), decorate()), 50)));
    observer.observe(document.querySelector("main") || document.body, { childList: true, subtree: true });
    decorate();
  }
  function stop() {
    observer?.disconnect();
    observer = null;
    selected.clear();
    bar?.remove();
    bar = null;
    barKey = "";
    document.querySelectorAll(".sol-bulk").forEach((b) => b.remove());
  }
  window.__solsticeBulkOff = stop;

  const isOn = () => store.get("on", false);
  function setOn(on) {
    store.set("on", on);
    if (!on) stop();
    else if (!observer) start();
    register();
  }

  function register() {
    const on = isOn();
    solstice.commands.register({
      id: "bulk-actions.toggle",
      title: on ? "Bulk actions: turn off" : "Bulk actions: turn on",
      keywords: "select multiple checkbox tracks like queue",
      run() {
        setOn(!on);
        settings?.refresh();
        toast(!on ? "on: tick tracks on a playlist or album page" : "off");
      },
    });
  }
  const settings = solstice.settings?.register?.({
    file: "bulk-actions.js",
    fields: [
      {
        type: "toggle",
        label: "Select tracks with checkboxes",
        help: "Shows a checkbox on each track of a playlist, an album or Liked Songs. Tick some to like, queue, add or remove them together.",
        get: isOn,
        set: setOn,
      },
    ],
    hideCommands: ["bulk-actions.toggle"],
  });
  register();
  if (isOn()) start();
})();
