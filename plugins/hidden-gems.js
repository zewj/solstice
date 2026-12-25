// Hidden gems: low-playcount album tracks from artists you already listen to (Liked Songs and History).
// Queue them or save them as a new playlist. Palette: "Hidden gems: find deep cuts"
(async () => {
  await solstice.ready;

  const NAME = "Hidden gems";
  const toast = (t) => solstice.ui.toast(`${NAME}: ${t}`);
  const oops = (what, raw) => Object.assign(new Error(what), { what, raw });
  const ARTISTS = 8; // artists sampled per run
  const ALBUMS = 2; // albums read per artist
  const PAGE = 100;

  const getAlbum = (uri) => solstice.graphql("getAlbum", { uri, locale: "", offset: 0, limit: 50 });
  // Fisher-Yates: sorting by a random comparator favours some positions.
  const pick = (arr, k) => {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a.slice(0, k);
  };

  // All of Liked Songs, page by page (same guards as auto-archive's readAll).
  async function readLiked() {
    const out = [];
    let total = null;
    let firstUri;
    for (;;) {
      const r = await solstice.library.getTracks({ offset: out.length, limit: PAGE });
      const items = Array.isArray(r?.items) ? r.items : null;
      if (!items) throw oops("read Liked Songs", r);
      if (typeof r.totalLength === "number") total = r.totalLength;
      const first = items[0]?.uid ?? items[0]?.uri; // uid: the same song can sit at offset 0 and 100
      if (!items.length || (out.length && first && first === firstUri)) break; // offset ignored
      firstUri = first;
      out.push(...items);
      if (total != null && out.length >= total) break; // no total: keep going until an empty page
    }
    return out.filter(Boolean);
  }

  // Every recorded play, oldest first. history.js keeps them in IndexedDB; new ones wait in localStorage until they're there.
  // history.js can be switched off, so each plugin that reads plays has this same function (history.test.mjs compares them).
  async function loadPlays() {
    const store = solstice.storage("history");
    // Read before IndexedDB: a play leaves localStorage only once it's in there, so none is missed in between.
    const saved = store.get("plays", []);
    const waiting = Array.isArray(saved) ? saved.filter(Boolean) : [];
    let moved = [];
    try {
      const done = (r) => new Promise((ok, no) => ((r.onsuccess = () => ok(r.result)), (r.onerror = () => no(r.error))));
      const open = indexedDB.open("solstice-history", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("plays");
      const db = await done(open);
      try {
        moved = (await done(db.transaction("plays").objectStore("plays").getAll())).flat();
      } finally {
        db.close();
      }
    } catch (raw) {
      // Once plays have moved, the few in localStorage must not pass for the whole history.
      if (store.get("moved", false) === true) throw Object.assign(new Error("couldn't read the play history"), { what: "read the play history", raw });
    }
    const id = (p) => `${p.ts}|${p.uri}`;
    const ids = new Set(waiting.map(id));
    return (ids.size ? moved.filter((p) => !ids.has(id(p))).concat(waiting) : moved).sort((a, b) => a.ts - b.ts);
  }

  async function sources() {
    const counts = new Map();
    const known = new Set();
    const bump = (u) => u?.startsWith?.("spotify:artist:") && counts.set(u, (counts.get(u) ?? 0) + 1);
    for (const p of await loadPlays()) {
      known.add(p?.uri);
      (p?.artistUris ?? []).forEach(bump);
    }
    for (const t of await readLiked()) {
      known.add(t?.uri);
      (t?.artists ?? []).forEach((a) => bump(a?.uri));
    }
    // Your 30 most frequent artists, then a random handful of them so each run digs somewhere new.
    const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([u]) => u);
    return { artists: pick(top, ARTISTS), known };
  }

  async function gems(threshold, n) {
    const { artists, known } = await sources();
    if (!artists.length) return null;
    const found = [];
    let ok = 0;
    let lastErr;
    // One failed artist or album is skipped; only when every request failed does the run fail.
    const tryRead = async (fn) => {
      try {
        await fn();
        ok++;
      } catch (e) {
        lastErr = e;
        console.warn(`[${NAME}] skipped`, e?.what ?? "", e?.raw ?? e);
      }
    };
    for (const artist of artists) {
      let albums = [];
      await tryRead(async () => {
        const d = await solstice.graphql("queryArtistDiscographyAll", { uri: artist, offset: 0, limit: 30, order: "DATE_DESC" });
        const releases = d?.data?.artistUnion?.discography?.all?.items;
        if (!Array.isArray(releases)) throw oops("read an artist's albums", d);
        albums = releases.map((r) => r?.releases?.items?.[0]).filter((r) => r?.uri && r.type !== "SINGLE");
      });
      for (const al of pick(albums, ALBUMS)) {
        await tryRead(async () => {
          const a = await getAlbum(al.uri);
          const tracks = a?.data?.albumUnion?.tracksV2?.items;
          if (!Array.isArray(tracks)) throw oops("read an album", a);
          for (const { track: t } of tracks) {
            const plays = Number(t?.playcount); // a string in GraphQL; missing means unknown, not zero
            if (t?.uri && t?.playcount != null && Number.isFinite(plays) && plays < threshold && !known.has(t.uri)) found.push(t.uri);
          }
        });
      }
    }
    if (!ok && lastErr) throw lastErr;
    return pick([...new Set(found)], n);
  }

  let busy = false;

  // If adding the tracks fails, remove the empty playlist again so it doesn't litter the sidebar.
  async function saveAsPlaylist(title, uris) {
    const made = await solstice.service("RootlistAPI").createPlaylist(title, { before: "start" }, true);
    const pl = typeof made === "string" ? made : made?.uri;
    if (typeof pl !== "string") throw oops("create the playlist", made);
    try {
      await solstice.playlists.add(pl, uris, { after: "end" });
    } catch (e) {
      let removed = true;
      try {
        await solstice.service("RootlistAPI").remove([{ uri: pl }]);
      } catch (e2) {
        removed = false;
        console.warn(`[${NAME}] remove empty playlist`, e2);
      }
      throw oops(`add the tracks; ${removed ? "removed the empty playlist" : "an empty playlist was left behind"}`, e);
    }
    toast(`saved ${uris.length} tracks`);
  }

  function field(label, input) {
    const wrap = document.createElement("label");
    wrap.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:12px;margin:10px 0";
    input.style.cssText =
      "width:200px;padding:6px 8px;border-radius:6px;border:1px solid var(--essential-subdued,#7c7c7c);background:transparent;color:inherit;font:inherit";
    wrap.append(label, input);
    return wrap;
  }

  solstice.commands.register({
    id: "hidden-gems.find",
    title: "Hidden gems: find deep cuts",
    keywords: "deep cuts low playcount discover obscure",
    run() {
      const threshold = Object.assign(document.createElement("input"), { type: "number", min: 1000, step: 100000, value: 1000000 });
      const count = Object.assign(document.createElement("input"), { type: "number", min: 5, max: 100, value: 25 });
      const name = Object.assign(document.createElement("input"), { type: "text", value: "Hidden gems" });
      const note = document.createElement("p");
      note.textContent = `Reads ${ARTISTS} of your most played or liked artists, ${ALBUMS} albums each, and keeps tracks you haven't liked or played.`;
      note.style.cssText = "margin:0 0 8px;color:var(--text-subdued,#a7a7a7)";
      const body = document.createElement("div");
      body.append(note, field("Fewer plays than", threshold), field("How many tracks", count), field("Playlist name (for Save)", name));
      const go = (save) => async (close) => {
        close();
        if (busy) return toast("already working");
        busy = true;
        try {
          toast("digging…");
          const uris = await gems(Number(threshold.value) || 1000000, Math.min(100, Math.max(1, Math.round(Number(count.value) || 25))));
          if (!uris) return toast("like some songs first, so it knows which artists you listen to");
          if (!uris.length) return toast("nothing under that play count this time; raise it or try again");
          if (save) await saveAsPlaylist(name.value.trim() || "Hidden gems", uris);
          else {
            await solstice.player.queue(...uris);
            toast(`queued ${uris.length} tracks`);
          }
        } catch (e) {
          console.warn(`[${NAME}]`, e?.what ?? "", e?.raw ?? e);
          toast(`couldn't ${e?.what ?? "finish"} (Spotify changed?)`);
        } finally {
          busy = false;
        }
      };
      solstice.ui.dialog({
        title: "Hidden gems",
        body,
        buttons: [{ label: "Cancel" }, { label: "Save as playlist", onClick: go(true) }, { label: "Queue", primary: true, onClick: go(false) }],
      });
    },
  });
})();
