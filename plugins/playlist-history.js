// Playlist history: snapshot a playlist's tracks (on demand, and again each time Spotify starts) and
// see what was added or removed since the previous snapshot. Keeps the last 5 changed snapshots.
//   Palette: "Playlist history: snapshot a playlist", "Playlist history: show changes", "Playlist history: stop watching a playlist"
(async () => {
  await solstice.ready;

  const NAME = "Playlist history";
  const NS = "playlist-history";

  // --- shared helpers (same block in every Library & playlists plugin; files load independently) ---
  const PAGE = 100;
  const LIKED = "liked";
  const oops = (what, raw) => Object.assign(new Error(what), { what, raw });
  // Every command runs through this: nothing ever throws out of a callback.
  const safe = (fn) => async () => {
    try {
      await fn();
    } catch (e) {
      console.warn(`[${NAME}]`, e?.what ?? "", e?.raw ?? e);
      solstice.ui.toast(`${NAME}: couldn't ${e?.what ?? "finish"} (Spotify changed?)`);
    }
  };
  const store = solstice.storage(NS);
  const save = (key, value) => {
    try {
      store.set(key, value);
      return true;
    } catch (e) {
      console.warn(`[${NAME}] storage full?`, e);
      solstice.ui.toast(`${NAME}: couldn't save (storage full?)`);
      return false;
    }
  };

  // Reads every page; throws when the shape is unexpected or the read comes back short,
  // so destructive actions never run on a partial list.
  async function readAll(fetchPage, what) {
    const out = [];
    let total = null;
    let firstUri;
    for (;;) {
      const r = await fetchPage(out.length, PAGE);
      const items = Array.isArray(r?.items) ? r.items : null;
      if (!items) throw oops(what, r);
      if (typeof r.totalLength === "number") total = r.totalLength;
      const first = items[0]?.uid ?? items[0]?.uri; // uid: the same song can sit at offset 0 and 100
      if (!items.length || (out.length && first && first === firstUri)) break; // offset ignored
      firstUri = first;
      out.push(...items);
      if (total != null && out.length >= total) break; // no total: keep going until an empty page (Spotify may cap below PAGE)
    }
    if (total != null && out.length < total) throw oops(`${what} completely (got ${out.length} of ${total})`, out);
    return out.filter(Boolean);
  }

  const norm = (t) => {
    const rel = t.album?.releaseDate ?? t.album?.date ?? t.album?.release ?? t.releaseDate;
    const relStr = typeof rel === "object" && rel ? rel.isoString ?? rel.year : rel;
    return {
      uri: t.uri,
      uid: t.uid,
      name: t.name ?? "",
      artists: (t.artists || []).map((a) => a?.name).filter(Boolean),
      album: t.album?.name ?? "",
      albumUri: t.album?.uri,
      ms: t.duration?.milliseconds ?? (typeof t.duration === "number" ? t.duration : null),
      addedAt: t.addedAt ? +new Date(t.addedAt) || null : null,
      explicit: !!(t.isExplicit ?? t.explicit),
      released: relStr != null && !isNaN(Date.parse(String(relStr))) ? Date.parse(String(relStr)) : null, // 0 = 1970 is a real date
    };
  };

  /** Tracks of a playlist uri, or of Liked Songs when uri === LIKED. */
  async function readTracks(uri) {
    const items = await readAll(
      (offset, limit) =>
        uri === LIKED ? solstice.library.getTracks({ offset, limit }) : solstice.playlists.getContents(uri, { offset, limit }),
      "read tracks",
    );
    return items.filter((t) => typeof t?.uri === "string").map(norm);
  }

  /** The user's playlists as [{uri, name, owned}]. RootlistAPI first, then the library filtered to playlists. */
  async function listPlaylists() {
    // Folders hold their playlists under `items`; asking for { flatten: true } drops those playlists.
    const flat = (list) => list.flatMap((i) => (i?.type === "folder" ? flat(i.items || []) : [i]));
    let raw;
    try {
      raw = await solstice.service("RootlistAPI").getContents();
    } catch (e) {
      raw = e;
    }
    let items = Array.isArray(raw?.items) ? flat(raw.items) : null;
    if (!items) {
      try {
        const lib = solstice.library;
        const f = lib.getContentsPrimaryFilterId?.("playlist");
        items = await readAll((offset, limit) => lib.getContents({ offset, limit, ...(f ? { filters: [f] } : {}) }), "read playlists");
      } catch (e) {
        throw oops("read playlists", [raw, e]);
      }
    }
    const list = items
      .filter((p) => typeof p?.uri === "string" && p.uri.startsWith("spotify:playlist:"))
      .map((p) => ({ uri: p.uri, name: p.name ?? p.uri, owned: p.isOwnedBySelf ?? p.owner?.isSelf ?? false }));
    // Zero playlists is a real (empty) library; items without a uri mean the API shape changed.
    if (!list.length && items.some((p) => typeof p?.uri !== "string")) throw oops("read playlists", raw);
    return list;
  }

  async function createPlaylist(name) {
    const r = await solstice.service("RootlistAPI").createPlaylist(name, { before: "start" });
    const uri = typeof r === "string" ? r : r?.uri;
    if (typeof uri !== "string" || !uri.startsWith("spotify:playlist:")) throw oops("create a playlist", r);
    return uri;
  }

  /** Appends uris in order. Tries {after:"end"}; if Spotify rejects that, inserts chunks in reverse at {before:"start"}. */
  async function addTracks(playlist, uris) {
    const chunks = [];
    for (let i = 0; i < uris.length; i += PAGE) chunks.push(uris.slice(i, i + PAGE));
    if (!chunks.length) return;
    try {
      await solstice.playlists.add(playlist, chunks[0], { after: "end" });
    } catch (e) {
      console.warn(`[${NAME}] add {after:"end"} failed, trying {before:"start"}`, e);
      for (const c of chunks.reverse()) await solstice.playlists.add(playlist, c, { before: "start" });
      return;
    }
    for (const c of chunks.slice(1)) await solstice.playlists.add(playlist, c, { after: "end" });
  }

  /** Removes exactly these rows (by uid, so other copies of the same song stay). */
  async function removeRows(playlist, rows) {
    if (rows.some((t) => !t.uid)) throw oops("remove tracks safely (Spotify gave no track uids)", rows[0]);
    for (let i = 0; i < rows.length; i += PAGE)
      await solstice.playlists.remove(playlist, rows.slice(i, i + PAGE).map(({ uri, uid }) => ({ uri, uid })));
  }

  const INPUT_CSS =
    "padding:8px;border-radius:4px;font:14px system-ui,sans-serif;color:var(--text-base,#fff);" +
    "background:var(--background-tinted-base,#2a2a2a);border:1px solid var(--essential-subdued,#7c7c7c)";

  /** Dialog form. fields: [{key, label, options?:[[value,text]], multiple?, type?, value?}]. Resolves values or null. */
  function form(title, fields, okLabel = "OK") {
    return new Promise((resolve) => {
      const body = document.createElement("div");
      body.style.cssText = "display:grid;gap:12px";
      const inputs = {};
      for (const f of fields) {
        const label = document.createElement("label");
        label.style.cssText = "display:grid;gap:4px;font-size:13px;color:var(--text-subdued,#b3b3b3)";
        let el;
        if (f.options) {
          el = document.createElement("select");
          el.multiple = !!f.multiple;
          if (f.multiple) el.size = Math.min(10, f.options.length);
          for (const [value, text] of f.options) el.add(new Option(text, value, false, value === f.value));
        } else {
          el = document.createElement("input");
          el.type = f.type || "text";
          if (el.type === "checkbox") el.checked = !!f.value;
          else el.value = f.value ?? "";
        }
        if (el.type !== "checkbox") el.style.cssText = INPUT_CSS;
        label.append(f.label, el);
        body.append(label);
        inputs[f.key] = el;
      }
      let done = false;
      const read = () =>
        Object.fromEntries(
          Object.entries(inputs).map(([k, el]) => [
            k,
            el.multiple ? [...el.selectedOptions].map((o) => o.value) : el.type === "checkbox" ? el.checked : el.value,
          ]),
        );
      const d = solstice.ui.dialog({
        title,
        body,
        buttons: [
          { label: "Cancel" },
          {
            label: okLabel,
            primary: true,
            onClick: (close) => {
              done = true;
              resolve(read());
              close();
            },
          },
        ],
      });
      d.el.addEventListener("close", () => done || resolve(null));
      inputs[fields[0]?.key]?.focus();
    });
  }

  /** Scrollable list of lines for a result dialog body. */
  function listBody(intro, lines) {
    const wrap = document.createElement("div");
    const p = document.createElement("p");
    p.textContent = intro;
    p.style.cssText = "margin:0 0 8px;color:var(--text-subdued,#b3b3b3)";
    const ol = document.createElement("ol");
    ol.style.cssText = "margin:0;padding-left:20px;max-height:50vh;overflow:auto;display:grid;gap:4px";
    for (const line of lines) ol.append(Object.assign(document.createElement("li"), { textContent: line }));
    wrap.append(p, ol);
    return wrap;
  }

  /** Checkbox list for a confirm dialog. rows: [{text, checked}]. checked() returns the ticked indices. */
  function checkBody(intro, rows) {
    const wrap = document.createElement("div");
    const p = document.createElement("p");
    p.textContent = intro;
    p.style.cssText = "margin:0 0 8px;color:var(--text-subdued,#b3b3b3)";
    const list = document.createElement("div");
    list.style.cssText = "max-height:50vh;overflow:auto;display:grid;gap:6px";
    const boxes = rows.map((r) => {
      const l = document.createElement("label");
      l.style.cssText = "display:flex;gap:8px;align-items:flex-start";
      const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: r.checked !== false });
      l.append(box, r.text);
      list.append(l);
      return box;
    });
    wrap.append(p, list);
    return { el: wrap, checked: () => boxes.flatMap((b, i) => (b.checked ? [i] : [])) };
  }

  const label = (t) => `${t.name} · ${t.artists.join(", ")}`;
  // --- end shared helpers ---

  const KEEP = 5;
  // ~40 chars a uri: 25000 is ~1 MB of the ~5 M-char localStorage shared with Spotify and every other plugin.
  const MAX_URIS = 25000;
  // snaps: { [playlistUri]: { name, list: [{ ts, uris }] } }; names: { [trackUri]: "Title · Artist" }
  // Counts copies: a playlist can hold the same song twice, and adding or removing one copy is a change.
  const minus = (list, other) => {
    const left = new Map();
    for (const u of other) left.set(u, (left.get(u) ?? 0) + 1);
    return list.filter((u) => {
      const n = left.get(u) ?? 0;
      if (n) left.set(u, n - 1);
      return !n;
    });
  };
  const diff = (prev, cur) => ({ added: minus(cur, prev), removed: minus(prev, cur) });
  console.assert(JSON.stringify(diff(["a", "b"], ["b", "c"])) === '{"added":["c"],"removed":["a"]}');

  /**
   * Takes a snapshot; returns false when nothing changed since the last one, null when it was skipped as too big,
   * undefined when storage refused it (save() has told the user).
   */
  async function snapshot(uri, name, onlyIfWatched = false) {
    const tracks = await readTracks(uri);
    const uris = tracks.map((t) => t.uri);
    const snaps = store.get("snaps", {});
    if (onlyIfWatched && !snaps[uri]) return false; // unwatched while its tracks were being read
    const entry = (snaps[uri] ??= { name, list: [] });
    entry.name = name;
    const last = entry.list.at(-1);
    if (last) {
      // Order alone is no change: saving it would push the last real change out of "show changes".
      const { added, removed } = diff(last.uris, uris);
      if (!added.length && !removed.length) return false;
    }
    entry.list = [...entry.list, { ts: Date.now(), uris }].slice(-KEEP);
    // Over the size guard: drop oldest snapshots, this playlist first, then every playlist's, down to the two
    // "show changes" compares (the only ones read); still too big: skip.
    const total = () => Object.values(snaps).reduce((n, s) => n + s.list.reduce((m, x) => m + x.uris.length, 0), 0);
    while (total() > MAX_URIS && entry.list.length > 2) entry.list.shift();
    if (total() > MAX_URIS) for (const s of Object.values(snaps)) s.list = s.list.slice(-2);
    if (total() > MAX_URIS) {
      console.warn(`[${NAME}] skipped ${name}: snapshots would hold ${total()} tracks (limit ${MAX_URIS})`);
      return null;
    }
    const names = store.get("names", {});
    for (const t of tracks) if (t.name) names[t.uri] = label(t); // a nameless (unavailable) track keeps its known name
    const before = store.get("snaps", {});
    if (!save("snaps", snaps)) return undefined;
    if (save("names", keepNames(names, snaps))) return true;
    // Without this the next run sees "no changes" and the new tracks never get names.
    save("snaps", before);
    return undefined;
  }

  // Names only for uris some snapshot still holds, so the map shrinks as snapshots age out or are unwatched.
  const keepNames = (names, snaps) => {
    const used = new Set(Object.values(snaps).flatMap((s) => s.list.flatMap((x) => x.uris)));
    return Object.fromEntries(Object.entries(names).filter(([u]) => used.has(u)));
  };
  console.assert(JSON.stringify(keepNames({ a: 1, b: 2 }, { p: { list: [{ uris: ["b"] }] } })) === '{"b":2}');

  const watchedOptions = () => Object.entries(store.get("snaps", {})).map(([uri, s]) => [uri, s.name]);

  solstice.commands.register({
    id: "playlist-history.snapshot",
    title: "Playlist history: snapshot a playlist",
    keywords: "save track list watch",
    run: safe(async () => {
      const lists = await listPlaylists();
      if (!lists.length) return solstice.ui.toast(`${NAME}: no playlists yet`);
      const v = await form("Snapshot a playlist", [{ key: "uri", label: "Playlist (re-snapshotted each Spotify start)", options: lists.map((p) => [p.uri, p.name]) }], "Snapshot");
      if (!v) return;
      const changed = await snapshot(v.uri, lists.find((p) => p.uri === v.uri)?.name ?? v.uri);
      if (changed === undefined) return;
      if (changed === null)
        return solstice.ui.toast(`${NAME}: not saved, snapshots would pass ${MAX_URIS} tracks in all. Stop watching a big playlist first.`);
      solstice.ui.toast(`${NAME}: ${changed ? "snapshot saved" : "no changes since the last snapshot"}`);
    }),
  });

  solstice.commands.register({
    id: "playlist-history.changes",
    title: "Playlist history: show changes",
    keywords: "added removed diff",
    run: safe(async () => {
      const options = watchedOptions();
      if (!options.length) return solstice.ui.toast(`${NAME}: no snapshots yet`);
      const v = await form("Show changes", [{ key: "uri", label: "Playlist", options }], "Show");
      if (!v) return;
      const { name, list } = store.get("snaps", {})[v.uri];
      const names = store.get("names", {});
      const day = (ts) => new Date(ts).toLocaleString();
      if (list.length < 2) return solstice.ui.toast(`${NAME}: only one snapshot (${day(list[0].ts)}), nothing to compare yet`);
      const [prev, cur] = list.slice(-2);
      const { added, removed } = diff(prev.uris, cur.uris);
      const lines = [...added.map((u) => `+ ${names[u] ?? u}`), ...removed.map((u) => `− ${names[u] ?? u}`)];
      solstice.ui.dialog({
        title: `${name}: changes`,
        body: listBody(`${day(prev.ts)} → ${day(cur.ts)}: ${added.length} added, ${removed.length} removed.`, lines),
      });
    }),
  });

  solstice.commands.register({
    id: "playlist-history.unwatch",
    title: "Playlist history: stop watching a playlist",
    keywords: "forget delete snapshots",
    run: safe(async () => {
      const options = watchedOptions();
      if (!options.length) return solstice.ui.toast(`${NAME}: no snapshots yet`);
      const v = await form("Stop watching", [{ key: "uri", label: "Playlist (its snapshots are deleted)", options }], "Stop watching");
      if (!v) return;
      const snaps = store.get("snaps", {});
      delete snaps[v.uri];
      if (save("snaps", snaps) && save("names", keepNames(store.get("names", {}), snaps))) solstice.ui.toast(`${NAME}: stopped watching`);
    }),
  });

  // Snapshot every watched playlist once Spotify has settled after start.
  setTimeout(async () => {
    let skipped = 0;
    for (const [uri, name] of watchedOptions()) {
      try {
        if ((await snapshot(uri, name, true)) === null) skipped++;
      } catch (e) {
        console.warn(`[${NAME}] startup snapshot of ${name} failed`, e?.raw ?? e);
      }
    }
    if (skipped) solstice.ui.toast(`${NAME}: skipped ${skipped} snapshot(s), over ${MAX_URIS} tracks in all. Stop watching a big playlist.`);
  }, 8000);
})();
