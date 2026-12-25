// Playlist splitter: split a playlist into new playlists by decade of release or by main artist; you see the counts first.
//   Palette: "Playlist splitter: split a playlist" (the original playlist is not changed)
(async () => {
  await solstice.ready;

  const NAME = "Playlist splitter";
  const NS = "playlist-splitter";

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

  solstice.commands.register({
    id: "playlist-splitter.split",
    title: "Playlist splitter: split a playlist",
    keywords: "decade year artist divide break up",
    run: safe(async () => {
      const lists = await listPlaylists();
      if (!lists.length) return solstice.ui.toast(`${NAME}: no playlists yet`);
      const v = await form(
        "Split a playlist",
        [
          { key: "uri", label: "Playlist", options: lists.map((p) => [p.uri, p.name]) },
          { key: "by", label: "Split by", options: [["decade", "Decade of release"], ["artist", "Main artist"]], value: "decade" },
        ],
        "Preview",
      );
      if (!v) return;
      const tracks = await readTracks(v.uri);
      if (!tracks.length) return solstice.ui.toast(`${NAME}: that playlist is empty`);
      if (v.by === "decade") await fillReleased(tracks);

      const groups = new Map();
      for (const t of tracks) {
        const key =
          v.by === "decade"
            ? t.released == null ? "Unknown year" : `${Math.floor(new Date(t.released).getUTCFullYear() / 10) * 10}s`
            : t.artists[0] ?? "Unknown artist";
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(t.uri);
      }
      // Decades in order; artists biggest first.
      const keys = [...groups.keys()].sort((a, b) => (v.by === "decade" ? a.localeCompare(b) : groups.get(b).length - groups.get(a).length));
      const name = lists.find((p) => p.uri === v.uri)?.name ?? "Playlist";
      const rows = keys.map((k) => ({
        text: `${name} · ${k} (${groups.get(k).length} track${groups.get(k).length > 1 ? "s" : ""})`,
        // Artist splits can make hundreds of lists: pre-tick only artists with 3+ tracks.
        checked: v.by === "decade" ? k !== "Unknown year" : groups.get(k).length >= 3,
      }));
      const pick = checkBody(`${tracks.length} tracks fall into ${keys.length} groups. Tick the playlists to create:`, rows);
      solstice.ui.dialog({
        title: "Split preview",
        body: pick.el,
        buttons: [
          { label: "Cancel" },
          {
            label: "Create playlists",
            primary: true,
            onClick: (close) => {
              const chosen = pick.checked().map((i) => keys[i]);
              close();
              if (!chosen.length) return;
              safe(async () => {
                solstice.ui.toast(`${NAME}: creating ${chosen.length} playlist${chosen.length > 1 ? "s" : ""}…`);
                const made = [];
                let filled = true;
                try {
                  for (const k of chosen) {
                    const uri = await createPlaylist(`${name} · ${k}`);
                    made.push(`"${name} · ${k}"`);
                    filled = false;
                    await addTracks(uri, groups.get(k));
                    filled = true;
                  }
                } catch (e) {
                  const names = made.slice(0, 5).join(", ") + (made.length > 5 ? ", …" : "");
                  throw oops(
                    `finish (made ${made.length} of ${chosen.length}${made.length ? `: ${names}` : ""}${filled ? "" : "; the last one is missing tracks"})`,
                    e,
                  );
                }
                solstice.ui.toast(`${NAME}: made ${chosen.length} playlist${chosen.length > 1 ? "s" : ""}`);
              })();
            },
          },
        ],
      });
    }),
  });
})();
