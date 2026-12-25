// Playlist sorter: sort one of your playlists by release date, date added, title, artist or duration.
//   Palette: "Playlist sorter: sort a playlist" (makes a sorted copy, or reorders the playlist in place)
//            "Playlist sorter: undo last in-place sort"
(async () => {
  await solstice.ready;

  const NAME = "Playlist sorter";
  const NS = "playlist-sorter";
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
    const rel = t.release ?? t.album?.releaseDate ?? t.album?.date ?? t.album?.release ?? t.releaseDate;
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

  // --- release dates (same block in playlist-sorter, playlist-splitter, liked-filter) ---
  // Playlist rows carry release.isoString (matched getAlbum on 10 of 10 albums live); Liked Songs rows don't,
  // so the rest come from Spotify's own getAlbum query, cached per album uri.
  const dateCache = solstice.storage("album-dates");
  const gql = (name, vars) => solstice.graphql(name, vars); // the loader finds snapshot-only operations like getAlbum
  /** Fills t.released (ms) for tracks that lack it. Unknown albums stay null and sort last. */
  async function fillReleased(tracks) {
    const cache = dateCache.get("byAlbum", {});
    const need = [...new Set(tracks.filter((t) => t.released == null && t.albumUri && !(t.albumUri in cache)).map((t) => t.albumUri))];
    if (need.length) solstice.ui.toast(`${NAME}: looking up ${need.length} album dates…`);
    for (let i = 0; i < need.length; i += 8)
      await Promise.all(
        need.slice(i, i + 8).map(async (uri) => {
          try {
            const r = await gql("getAlbum", { uri, locale: "", offset: 0, limit: 1 });
            const album = r?.data?.albumUnion;
            if (!album) return console.warn(`[${NAME}] getAlbum`, uri, r);
            cache[uri] = isNaN(Date.parse(album.date?.isoString)) ? null : Date.parse(album.date?.isoString);
          } catch (e) {
            console.warn(`[${NAME}] getAlbum`, uri, e);
          }
        }),
      );
    try {
      dateCache.set("byAlbum", cache);
    } catch (e) {
      console.warn(`[${NAME}] date cache not saved`, e);
    }
    for (const t of tracks) if (t.released == null) t.released = cache[t.albumUri] ?? null;
  }
  // --- end release dates ---

  const KEYS = {
    released: ["release date", (t) => t.released],
    added: ["date added", (t) => t.addedAt],
    title: ["title", (t) => t.name.toLowerCase() || null],
    artist: ["artist", (t) => (t.artists[0] ?? "").toLowerCase() || null],
    duration: ["duration", (t) => t.ms],
  };
  // Missing values always sort last.
  const sortBy = (tracks, key, dir) =>
    [...tracks].sort((a, b) => {
      const x = key(a);
      const y = key(b);
      if (x == null || y == null) return (x == null) - (y == null);
      return (typeof x === "string" ? x.localeCompare(y) : x - y) * dir;
    });

  const rowIds = (tracks) => tracks.map((t) => t.uid).join();

  solstice.commands.register({
    id: "playlist-sorter.sort",
    title: "Playlist sorter: sort a playlist",
    keywords: "order release date added title artist duration",
    run: safe(async () => {
      const lists = (await listPlaylists()).filter((p) => p.owned);
      if (!lists.length) return solstice.ui.toast(`${NAME}: no playlists yet`);
      const v = await form(
        "Sort a playlist",
        [
          { key: "uri", label: "Playlist", options: lists.map((p) => [p.uri, p.name]) },
          { key: "by", label: "Sort by", options: Object.entries(KEYS).map(([k, [l]]) => [k, l]) },
          { key: "desc", label: "Reverse (newest, longest or Z first)", type: "checkbox" },
          { key: "how", label: "Result", options: [["copy", "Make a sorted copy"], ["move", "Reorder this playlist"]], value: "copy" },
        ],
        "Sort",
      );
      if (!v) return;
      const [what, key] = KEYS[v.by];
      const tracks = await readTracks(v.uri);
      if (!tracks.length) return solstice.ui.toast(`${NAME}: that playlist is empty`);
      if (v.by === "released") await fillReleased(tracks);
      if (tracks.every((t) => key(t) == null)) return solstice.ui.toast(`${NAME}: Spotify doesn't give the ${what} for these tracks`);
      const sorted = sortBy(tracks, key, v.desc ? -1 : 1);
      const name = lists.find((p) => p.uri === v.uri)?.name ?? "Playlist";

      if (v.how === "copy") {
        solstice.ui.toast(`${NAME}: copying ${sorted.length} tracks…`);
        const copy = await createPlaylist(`${name} (by ${what})`);
        await addTracks(copy, sorted.map((t) => t.uri));
        return solstice.ui.toast(`${NAME}: made "${name} (by ${what})"`);
      }

      if (tracks.some((t) => !t.uid)) throw oops("reorder (Spotify gave no track uids); try a sorted copy", tracks[0]);
      // Saving an undo here would replace the real old order with the sorted one.
      if (rowIds(sorted) === rowIds(tracks)) return solstice.ui.toast(`${NAME}: "${name}" is already sorted by ${what}`);
      const ok = await solstice.ui.confirm(
        "Reorder this playlist?",
        `This reorders "${name}" itself (${sorted.length} tracks), not a copy. You can undo it from the palette: "${NAME}: undo last in-place sort".`,
        "Reorder",
      );
      if (!ok) return;
      if (reordering) return solstice.ui.toast(`${NAME}: still reordering, try again when it's done`);
      if (rowIds(await readTracks(v.uri)) !== rowIds(tracks))
        return solstice.ui.toast(`${NAME}: the playlist changed in the meantime, nothing was moved; sort it again`);
      // After a reorder that stopped halfway, the saved undo still holds the real old order: keep it.
      const old = store.get(`partial:${v.uri}`, false) ? store.get(`undo:${v.uri}`, null) : null;
      const rows = new Set(tracks.map((t) => t.uid));
      const keep = old?.length === rows.size && old.every((t) => rows.has(t.uid));
      if (!keep && !save(`undo:${v.uri}`, tracks.map(({ uri, uid }) => ({ uri, uid })))) return;
      if (!save(`partial:${v.uri}`, true)) return;
      solstice.ui.toast(`${NAME}: reordering ${sorted.length} tracks…`);
      await reorder(v.uri, sorted);
      const after = (await readTracks(v.uri)).map((t) => t.uri).join();
      if (after !== sorted.map((t) => t.uri).join()) throw oops("confirm the new order; try a sorted copy", after);
      store.remove(`partial:${v.uri}`);
      solstice.ui.toast(`${NAME}: sorted "${name}" by ${what}`);
    }),
  });

  // Chain from the back: each track goes right before its successor, ending in full target order.
  let reordering = false;
  async function reorder(uri, order) {
    if (reordering) throw oops("start: another reorder is still running");
    reordering = true;
    const n = order.length - 1;
    let i = n - 1;
    try {
      for (; i >= 0; i--) {
        const next = order[i + 1];
        await solstice.playlists.move(uri, [{ uri: order[i].uri, uid: order[i].uid }], { before: { uri: next.uri, uid: next.uid } });
      }
    } catch (e) {
      throw oops(`finish reordering (moved ${n - 1 - i} of ${n})`, e);
    } finally {
      reordering = false;
    }
  }

  solstice.commands.register({
    id: "playlist-sorter.undo",
    title: "Playlist sorter: undo last in-place sort",
    keywords: "revert restore order",
    run: safe(async () => {
      const keys = (await listPlaylists()).filter((p) => p.owned && store.get(`undo:${p.uri}`, null));
      if (!keys.length) return solstice.ui.toast(`${NAME}: nothing to undo`);
      const v = await form("Undo in-place sort", [{ key: "uri", label: "Playlist", options: keys.map((p) => [p.uri, p.name]) }], "Restore order");
      if (!v) return;
      const order = store.get(`undo:${v.uri}`, null);
      const now = new Set((await readTracks(v.uri)).map((t) => t.uid));
      // Tracks added or removed since the sort: their uids no longer line up, so replaying could misplace rows.
      if (!order || order.length !== now.size || order.some((t) => !now.has(t.uid)))
        return solstice.ui.toast(`${NAME}: the playlist changed since the sort; can't restore the old order`);
      if (reordering) return solstice.ui.toast(`${NAME}: still reordering, try again when it's done`);
      if (!save(`partial:${v.uri}`, true)) return;
      solstice.ui.toast(`${NAME}: restoring ${order.length} tracks…`);
      await reorder(v.uri, order);
      const after = (await readTracks(v.uri)).map((t) => t.uid).join();
      if (after !== order.map((t) => t.uid).join()) throw oops("confirm the restored order (undo kept, try again)", after);
      store.remove(`undo:${v.uri}`);
      store.remove(`partial:${v.uri}`);
      solstice.ui.toast(`${NAME}: restored the old order`);
    }),
  });
})();
