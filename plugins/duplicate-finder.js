// Duplicate finder: the same song twice in a playlist or Liked Songs (same track, or same title and
// artist once "Remastered", "Live", "Radio Edit"... are stripped). Review, then remove the later copies.
//   Palette: "Duplicate finder: find duplicates"
(async () => {
  await solstice.ready;

  const NAME = "Duplicate finder";
  const NS = "duplicate-finder";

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

  const TAGS = "remaster(?:ed)?|live|version|mono|stereo|edit|deluxe|bonus";
  const BRACKETS = new RegExp(`\\s*[([][^)\\]]*\\b(?:${TAGS})\\b[^)\\]]*[)\\]]`, "gi");
  // Only trailing " - " parts that carry a tag: "Sonata - I. Adagio - Live" must keep its movement.
  const PART = "(?:(?!\\s-\\s).)*";
  const DASH = new RegExp(`(?:\\s+-\\s+${PART}\\b(?:${TAGS})\\b${PART})+$`, "i");
  const plain = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  /** null when title or artist is missing (episodes, untagged local files): those only match by uri. */
  const songKey = (t) => {
    const title = plain(t.name.replace(BRACKETS, "").replace(DASH, "")) || plain(t.name) || t.name.trim();
    return title && t.artists[0] ? `${title}|${t.artists[0].toLowerCase()}` : null;
  };
  console.assert(songKey({ name: "Hey Jude - Remastered 2015", artists: ["The Beatles"] }) === "hey jude|the beatles");
  console.assert(songKey({ name: "Hey Jude (Live at Wembley)", artists: ["The Beatles"] }) === "hey jude|the beatles");
  console.assert(songKey({ name: "Heroes (feat. X)", artists: ["A"] }) === "heroes feat x|a");

  /** Later copies, each with the index of the first one it repeats. */
  function findDupes(tracks) {
    const byUri = new Map();
    const byKey = new Map();
    const dupes = [];
    tracks.forEach((t, i) => {
      const key = songKey(t);
      const first = byUri.get(t.uri) ?? byKey.get(key);
      if (first != null) dupes.push({ i, first, same: tracks[first].uri === t.uri });
      if (!byUri.has(t.uri)) byUri.set(t.uri, i);
      if (key && !byKey.has(key)) byKey.set(key, i);
    });
    return dupes;
  }

  /** Removes the picked dupes, unless the list changed since it was read: the copy meant to stay may be gone. */
  async function removeDupes(uri, tracks, picked) {
    const id = (t) => (uri === LIKED ? t.uri : t.uid);
    const now = new Set((await readTracks(uri)).map(id));
    if (picked.some((d) => !now.has(id(tracks[d.i])) || !now.has(id(tracks[d.first]))))
      return solstice.ui.toast(`${NAME}: the list changed, nothing removed. Search again`);
    const rows = picked.map((d) => tracks[d.i]);
    for (let i = 0; i < rows.length; i += PAGE) {
      const chunk = rows.slice(i, i + PAGE);
      try {
        if (uri === LIKED) await solstice.library.remove({ uris: chunk.map((t) => t.uri) });
        else await removeRows(uri, chunk);
      } catch (e) {
        throw i ? oops(`remove them all (removed ${i} of ${rows.length})`, e) : e?.what ? e : oops("remove the duplicates", e);
      }
    }
    solstice.ui.toast(`${NAME}: removed ${rows.length} duplicate${rows.length > 1 ? "s" : ""}`);
  }

  solstice.commands.register({
    id: "duplicate-finder.find",
    title: "Duplicate finder: find duplicates",
    keywords: "dupes same song twice remaster",
    run: safe(async () => {
      const lists = (await listPlaylists()).filter((p) => p.owned);
      const v = await form("Find duplicates", [
        { key: "uri", label: "Where", options: [[LIKED, "Liked Songs"], ...lists.map((p) => [p.uri, p.name])] },
      ]);
      if (!v) return;
      const tracks = await readTracks(v.uri);
      // In Liked Songs a song is liked once per uri, so only different-uri copies can be removed there.
      const dupes = findDupes(tracks).filter((d) => v.uri !== LIKED || !d.same);
      if (!dupes.length) return solstice.ui.toast(`${NAME}: no duplicates found`);
      const box = checkBody(
        `${dupes.length} later ${dupes.length > 1 ? "copies" : "copy"}. Ticked ones are removed; the first copy stays. Other versions start unticked.`,
        dupes.map((d) => ({
          text: `#${d.i + 1} ${label(tracks[d.i])}  (${d.same ? "same track as" : "same song as"} #${d.first + 1}${d.same ? "" : ` ${tracks[d.first].name}`})`,
          checked: d.same,
        })),
      );
      solstice.ui.dialog({
        title: "Duplicates",
        body: box.el,
        buttons: [
          {
            label: "Remove ticked",
            onClick: (close) => {
              const picked = box.checked().map((n) => dupes[n]);
              close();
              if (picked.length) safe(() => removeDupes(v.uri, tracks, picked))();
            },
          },
          { label: "Cancel", primary: true }, // focused on open, so a stray Enter removes nothing
        ],
      });
    }),
  });
})();
