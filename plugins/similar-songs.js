// Similar songs: a radio from the current track, built from related artists' top tracks (and the artist's own).
// Queue it or save it as a new playlist. Palette: "Similar songs: radio from this track"
(async () => {
  await solstice.ready;

  const NAME = "Similar songs";
  const toast = (t) => solstice.ui.toast(`${NAME}: ${t}`);
  const oops = (what, raw) => Object.assign(new Error(what), { what, raw });
  const safe = (fn) => async () => {
    try {
      await fn();
    } catch (e) {
      console.warn(`[${NAME}]`, e?.what ?? "", e?.raw ?? e);
      toast(`couldn't ${e?.what ?? "finish"} (Spotify changed?)`);
    }
  };
  const MAX_ARTISTS = 10; // related artists asked for top tracks, one request each

  const playedUris = () => {
    const plays = solstice.storage("history").get("plays", []);
    return new Set(Array.isArray(plays) ? plays.map((p) => p?.uri).filter(Boolean) : []);
  };

  async function topTracks(artistUri) {
    const r = await solstice.graphql("queryArtistOverview", { uri: artistUri, locale: "", includePrerelease: false });
    const items = r?.data?.artistUnion?.discography?.topTracks?.items;
    if (!Array.isArray(items)) throw oops("read top tracks", r);
    return items.map((i) => i?.track?.uri).filter((u) => typeof u === "string");
  }

  async function build(item, n, includeOwn, skipPlayed) {
    const own = item.artists?.[0]?.uri;
    const r = await solstice.graphql("queryArtistRelated", { uri: own, locale: "" });
    const related = r?.data?.artistUnion?.relatedContent?.relatedArtists?.items;
    if (!Array.isArray(related)) throw oops("read related artists", r);
    const artists = related.map((a) => a?.uri).filter(Boolean).slice(0, MAX_ARTISTS);
    if (includeOwn) artists.unshift(own);
    const lists = [];
    let lastErr;
    for (const a of artists) {
      // One at a time: Spotify rate-limits bursts. A failed artist is skipped.
      try {
        lists.push(await topTracks(a));
      } catch (e) {
        lastErr = e;
        console.warn(`[${NAME}] skipped ${a}`, e?.what ?? "", e?.raw ?? e);
      }
    }
    if (!lists.length && lastErr) throw lastErr;
    const skip = skipPlayed ? playedUris() : new Set();
    skip.add(item.uri);
    const out = [];
    // Round-robin so the radio mixes artists instead of playing one artist's ten hits in a row.
    for (let i = 0; out.length < n && lists.some((l) => i < l.length); i++)
      for (const l of lists) {
        const u = l[i];
        if (u && !skip.has(u) && out.length < n) out.push(u), skip.add(u);
      }
    return out;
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
    wrap.append(label, input);
    input.style.cssText =
      input.type === "checkbox"
        ? "width:18px;height:18px;accent-color:var(--essential-bright-accent,#1ed760)"
        : "width:220px;padding:6px 8px;border-radius:6px;border:1px solid var(--essential-subdued,#7c7c7c);background:transparent;color:inherit;font:inherit";
    return wrap;
  }

  solstice.commands.register({
    id: "similar-songs.radio",
    title: "Similar songs: radio from this track",
    keywords: "radio related artists recommend queue playlist",
    run: safe(async () => {
      const item = solstice.player.state()?.item;
      if (!item?.uri || !item.artists?.[0]?.uri?.startsWith("spotify:artist:")) return toast("play a song first");
      const count = Object.assign(document.createElement("input"), { type: "number", min: 5, max: 100, value: 30 });
      const own = Object.assign(document.createElement("input"), { type: "checkbox", checked: true });
      const skip = Object.assign(document.createElement("input"), { type: "checkbox", checked: true });
      const name = Object.assign(document.createElement("input"), { type: "text", value: `Radio: ${item.name}` });
      const body = document.createElement("div");
      body.append(
        field("How many tracks", count),
        field(`Include ${item.artists[0].name}`, own),
        field("Skip tracks I've played (History)", skip),
        field("Playlist name (for Save)", name),
      );
      const go = (save) => async (close) => {
        close();
        if (busy) return toast("already working");
        busy = true;
        try {
          const n = Math.min(100, Math.max(1, Math.round(Number(count.value) || 30)));
          toast("finding tracks…");
          const uris = await build(item, n, own.checked, skip.checked);
          if (!uris.length) return toast("no new tracks found");
          if (save) await saveAsPlaylist(name.value.trim() || `Radio: ${item.name}`, uris);
          else {
            await solstice.player.queue(...uris);
            toast(`queued ${uris.length} tracks`);
          }
        } catch (e) {
          console.warn(`[${NAME}]`, e?.what ?? "", e?.raw ?? e);
          toast(`couldn't ${e?.what ?? "build the radio"} (Spotify changed?)`);
        } finally {
          busy = false;
        }
      };
      solstice.ui.dialog({
        title: "Radio from this track",
        body,
        buttons: [{ label: "Cancel" }, { label: "Save as playlist", onClick: go(true) }, { label: "Queue", primary: true, onClick: go(false) }],
      });
    }),
  });
})();
