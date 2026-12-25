// Listening stats, kept only in Spotify's localStorage on this PC.
//   Alt+Shift+T  show top tracks and artists     (palette: "Stats: ...")
// shortcut: counts a play when a track starts, not when it finishes; plugins/history.js tracks listen time.
(async () => {
  await solstice.ready;
  const { dialog, confirm } = solstice.ui;

  const KEY = "solstice.stats";
  const fresh = () => ({ since: Date.now(), total: 0, tracks: {}, artists: {}, lastUri: null });
  const load = () => {
    try {
      return JSON.parse(localStorage.getItem(KEY)) || fresh();
    } catch {
      return fresh();
    }
  };
  const blocked = () => {
    try {
      return new Set(JSON.parse(localStorage.getItem("solstice.skipList") || "[]"));
    } catch {
      return new Set();
    }
  };
  let stats = load();
  const plays = (n) => `${n} ${n === 1 ? "play" : "plays"}`;

  solstice.player.onChange((state) => {
    const item = state?.item;
    // lastUri is saved, so a reload mid-track doesn't count the same play again.
    if (!item?.uri || state.isPaused || item.uri === stats.lastUri || item.type === "ad" || blocked().has(item.uri)) return;
    stats.lastUri = item.uri;
    const artists = (item.artists || []).map((a) => a.name);
    const t = (stats.tracks[item.uri] ||= { name: item.name, artists: artists.join(", "), count: 0 });
    t.count++;
    for (const a of artists) stats.artists[a] = (Object.hasOwn(stats.artists, a) ? stats.artists[a] : 0) + 1; // an artist can be called "constructor"
    stats.total++;
    try {
      localStorage.setItem(KEY, JSON.stringify(stats));
    } catch (e) {
      console.warn("[stats] couldn't save", e);
    }
  });

  const top = (entries, n) => entries.sort((a, b) => b[1] - a[1]).slice(0, n);

  function show() {
    const body = document.createElement("div");
    const sub = document.createElement("p");
    sub.textContent = `${plays(stats.total)} since ${new Date(stats.since).toLocaleDateString()}`;
    sub.style.cssText = "margin:0 0 8px;color:var(--text-subdued,#b3b3b3)";
    body.appendChild(sub);

    const section = (title, rows) => {
      const h3 = Object.assign(document.createElement("h3"), { textContent: title });
      h3.style.cssText = "margin:12px 0 6px;font-size:15px";
      const ol = document.createElement("ol");
      ol.style.cssText = "margin:0;padding-left:24px;display:grid;gap:4px";
      if (!rows.length) {
        const p = Object.assign(document.createElement("p"), { textContent: "Nothing yet. Play some music." });
        p.style.margin = "0";
        body.append(h3, p);
        return;
      }
      for (const [label, count] of rows) {
        const li = Object.assign(document.createElement("li"), { textContent: `${label} ` });
        const c = Object.assign(document.createElement("span"), { textContent: `· ${plays(count)}` });
        c.style.color = "var(--text-subdued,#b3b3b3)";
        li.appendChild(c);
        ol.appendChild(li);
      }
      body.append(h3, ol);
    };
    section("Top tracks", top(Object.values(stats.tracks).map((t) => [`${t.name} · ${t.artists}`, t.count]), 10));
    section("Top artists", top(Object.entries(stats.artists), 10));

    dialog({
      title: "Your listening",
      body,
      width: "min(560px,90vw)",
      buttons: [
        {
          label: "Reset",
          onClick: async (close) => {
            close();
            if (await confirm("Clear listening stats?", "This deletes every play counted so far.", "Clear stats")) {
              stats = fresh();
              localStorage.setItem(KEY, JSON.stringify(stats));
            }
          },
        },
        { label: "Close", primary: true },
      ],
    });
  }

  solstice.commands.register({ id: "stats.show", title: "Stats: show top tracks and artists", run: show });
  document.addEventListener("keydown", (e) => {
    if (e.altKey && e.shiftKey && !e.ctrlKey && !e.repeat && e.code === "KeyT") {
      e.preventDefault();
      if (!document.querySelector("dialog.sol[open]")) show(); // a second press must not stack dialogs
    }
  });
})();
