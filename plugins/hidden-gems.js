// Hidden gems: low-playcount album tracks from artists you already listen to (Liked Songs and History).
// Queue them or save them as a new playlist. Palette: "Hidden gems: find deep cuts"
(async () => {
  await solstice.ready;

  const NAME = "Hidden gems";
  const toast = (t) => solstice.ui.toast(`${NAME}: ${t}`);
  const oops = (what, raw) => Object.assign(new Error(what), { what, raw });
  const ARTISTS = 8; // artists sampled per run
  const ALBUMS = 2; // albums read per artist
  const LIKED_READ = 300;

  const getAlbum = (uri) => solstice.graphql("getAlbum", { uri, locale: "", offset: 0, limit: 50 });
  const pick = (arr, k) => [...arr].sort(() => Math.random() - 0.5).slice(0, k);

  async function sources() {
    const counts = new Map();
    const known = new Set();
    const bump = (u) => u?.startsWith?.("spotify:artist:") && counts.set(u, (counts.get(u) ?? 0) + 1);
    const plays = solstice.storage("history").get("plays", []);
    for (const p of Array.isArray(plays) ? plays : []) {
      known.add(p?.uri);
      (p?.artistUris ?? []).forEach(bump);
    }
    const liked = await solstice.library.getTracks({ offset: 0, limit: LIKED_READ });
    if (!Array.isArray(liked?.items)) throw oops("read Liked Songs", liked);
    for (const t of liked.items) {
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
    for (const artist of artists) {
      const d = await solstice.graphql("queryArtistDiscographyAll", { uri: artist, offset: 0, limit: 30, order: "DATE_DESC" });
      const releases = d?.data?.artistUnion?.discography?.all?.items;
      if (!Array.isArray(releases)) throw oops("read an artist's albums", d);
      const albums = releases.map((r) => r?.releases?.items?.[0]).filter((r) => r?.uri && r.type !== "SINGLE");
      for (const al of pick(albums, ALBUMS)) {
        const a = await getAlbum(al.uri);
        const tracks = a?.data?.albumUnion?.tracksV2?.items;
        if (!Array.isArray(tracks)) throw oops("read an album", a);
        for (const { track: t } of tracks) {
          const plays = Number(t?.playcount); // a string in GraphQL
          if (t?.uri && Number.isFinite(plays) && plays < threshold && !known.has(t.uri)) found.push(t.uri);
        }
      }
    }
    return pick([...new Set(found)], n);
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
        try {
          toast("digging…");
          const uris = await gems(Number(threshold.value) || 1000000, Math.min(100, Math.max(1, Math.round(Number(count.value) || 25))));
          if (!uris) return toast("like some songs first, so it knows which artists you listen to");
          if (!uris.length) return toast("nothing under that play count this time; raise it or try again");
          if (save) {
            const pl = await solstice.service("RootlistAPI").createPlaylist(name.value.trim() || "Hidden gems", { before: "start" }, true);
            if (typeof pl !== "string") throw oops("create the playlist", pl);
            await solstice.playlists.add(pl, uris, { after: "end" });
            toast(`saved ${uris.length} tracks`);
          } else {
            await solstice.player.queue(...uris);
            toast(`queued ${uris.length} tracks`);
          }
        } catch (e) {
          console.warn(`[${NAME}]`, e?.what ?? "", e?.raw ?? e);
          toast(`couldn't ${e?.what ?? "finish"} (Spotify changed?)`);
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
