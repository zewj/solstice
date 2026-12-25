// Dead track detector: find tracks in a playlist that Spotify can no longer play, and swap in a playable copy of the same song.
//   Palette: "Dead track detector: scan a playlist" (lists them; on your own playlists, offers to replace the ticked ones)
(async () => {
  await solstice.ready;

  const NAME = "Dead track detector";
  const NS = "dead-track-detector";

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

  // Same base() but different full title = the suffix base() strips differs (Live, Remix, Remaster, Acoustic...).
  // A title of only symbols ("???") keeps them, else it would equal every other such title.
  const clean = (s) => {
    const low = String(s ?? "").toLowerCase();
    return low.replace(/[^\p{L}\p{N}]+/gu, " ").trim() || low.trim();
  };
  // "Song Title - 2016 Remaster (Live)" -> "song title"; "(Intro)" -> "intro"
  const base = (s) => clean(String(s ?? "").replace(/\s*[([].*?[)\]]/g, "").replace(/\s+-\s+.*$/, "")) || clean(s);

  /** A playable track with the same base title and first artist (the same version if there is one), or null. */
  async function findReplacement(t) {
    const r = await solstice.graphql("searchTracks", {
      searchTerm: `${base(t.name)} ${t.artists[0] ?? ""}`, offset: 0, limit: 10, numberOfTopResults: 5,
      includeAudiobooks: false, includePreReleases: false, includeLocalConcertsField: false, includeArtistHasConcertsField: false,
    });
    const items = r?.data?.searchV2?.tracksV2?.items;
    if (!Array.isArray(items)) throw oops("search Spotify", r);
    const artist = (t.artists[0] ?? "").toLowerCase();
    let other = null;
    for (const i of items) {
      const d = i?.item?.data;
      if (!d?.uri || d.uri === t.uri || d.playability?.playable !== true) continue;
      if (base(d.name) !== base(t.name)) continue;
      if ((d.artists?.items?.[0]?.profile?.name ?? "").toLowerCase() !== artist) continue;
      const rep = { uri: d.uri, name: d.name, album: d.albumOfTrack?.name ?? "" };
      if (clean(d.name) === clean(t.name)) return rep;
      other ??= rep;
    }
    return other;
  }

  solstice.commands.register({
    id: "dead-track-detector.scan",
    title: "Dead track detector: scan a playlist",
    keywords: "unplayable greyed unavailable broken replace",
    run: safe(async () => {
      const lists = await listPlaylists();
      if (!lists.length) return solstice.ui.toast(`${NAME}: no playlists yet`);
      const v = await form("Scan for dead tracks", [{ key: "uri", label: "Playlist", options: lists.map((p) => [p.uri, p.name]) }], "Scan");
      if (!v) return;
      const pl = lists.find((p) => p.uri === v.uri);
      // Rows from getContents carry isPlayable (Liked Songs rows have it too); greyed-out tracks have isPlayable === false.
      const raw = await readAll((offset, limit) => solstice.playlists.getContents(v.uri, { offset, limit }), "read tracks");
      if (raw.length && !raw.some((t) => typeof t?.isPlayable === "boolean")) throw oops("tell which tracks are playable", raw[0]);
      const dead = raw.filter((t) => t?.isPlayable === false && typeof t.uri === "string");
      if (!dead.length) return solstice.ui.toast(`${NAME}: every track in "${pl.name}" plays`);

      solstice.ui.toast(`${NAME}: ${dead.length} dead; looking for replacements…`);
      const found = [];
      const lines = [];
      for (const t of dead) {
        const n = norm(t);
        if (t.isLocal) {
          lines.push(`${label(n)}: local file, nothing to search for`);
          continue;
        }
        let rep;
        try {
          rep = await findReplacement(n);
        } catch (e) {
          console.warn(`[${NAME}]`, e);
          lines.push(`${label(n)}: search failed, scan again later`);
          continue;
        }
        if (rep) found.push({ n, rep });
        else lines.push(`${label(n)}: no playable copy found`);
      }

      if (!found.length || !pl.owned) {
        const all = [...found.map(({ n, rep }) => `${label(n)} → ${rep.name} (${rep.album})`), ...lines];
        return solstice.ui.dialog({
          title: `${dead.length} dead track${dead.length > 1 ? "s" : ""}`,
          body: listBody(pl.owned ? "No playable copy to swap in:" : "This isn't your playlist, so nothing can be replaced:", all),
          buttons: [{ label: "Close", primary: true }],
        });
      }
      const intro = `${dead.length} dead. Tick the ones to replace (the copy goes where the dead one was).` +
        (lines.length ? ` Not replaceable: ${lines.join("; ")}.` : "");
      const pick = checkBody(
        intro,
        found.map(({ n, rep }) => {
          const other = clean(rep.name) !== clean(n.name);
          return { text: `${label(n)} → ${rep.name} (${rep.album})${other ? " (different version)" : ""}`, checked: !other };
        }),
      );
      solstice.ui.dialog({
        title: "Replace dead tracks",
        body: pick.el,
        buttons: [
          { label: "Cancel" },
          {
            label: "Replace",
            primary: true,
            onClick: (close) => {
              const chosen = pick.checked().map((i) => found[i]);
              close();
              if (!chosen.length) return;
              safe(async () => {
                if (chosen.some(({ n }) => !n.uid)) throw oops("replace safely (Spotify gave no track uids)", chosen);
                let k = 0;
                for (const { n, rep } of chosen) {
                  let added = false;
                  try {
                    await solstice.playlists.add(v.uri, [rep.uri], { after: { uri: n.uri, uid: n.uid } });
                    added = true;
                    await removeRows(v.uri, [n]);
                  } catch (e) {
                    const stuck = added ? `; the replacement for "${n.name}" was added but the dead original row is still there` : "";
                    throw oops(`replace them all (replaced ${k} of ${chosen.length}${stuck})`, e);
                  }
                  k++;
                }
                solstice.ui.toast(`${NAME}: replaced ${chosen.length} track${chosen.length > 1 ? "s" : ""}`);
              })();
            },
          },
        ],
      });
    }),
  });
})();
