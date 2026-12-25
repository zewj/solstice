// Lyrics search: find a song from a line of its lyrics, then play or queue it.
//   Palette: "Lyrics search: find a song by its lyrics"
// Asks Spotify's search (it indexes lyrics) and LRCLIB (titles, artists, albums; its lyrics are checked for the line).
(async () => {
  await solstice.ready;

  const el = (tag, props = {}, css = "") => Object.assign(document.createElement(tag), props, css ? { style: css } : {});
  const subdued = "color:var(--text-subdued,#b3b3b3)";
  const norm = (s) => String(s).toLowerCase().replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

  async function searchTracks(term) {
    const r = await solstice.graphql("searchTracks", {
      searchTerm: term,
      offset: 0,
      limit: 5,
      numberOfTopResults: 5,
      includeAudiobooks: false,
      includePreReleases: false,
      includeLocalConcertsField: false,
      includeArtistHasConcertsField: false,
    });
    const items = r?.data?.searchV2?.tracksV2?.items;
    if (!Array.isArray(items)) {
      console.warn("[lyrics-search] searchTracks returned", r);
      throw new Error("Spotify search failed (Spotify changed?)");
    }
    return items.map((x) => x?.item?.data).filter((t) => t?.uri);
  }

  const fail = (what, e) => {
    console.warn("[lyrics-search]", e);
    solstice.ui.toast(`Lyrics search: ${what} (${e?.message || e})`);
  };

  // One Spotify track with Play and Queue.
  function trackRow(t) {
    const who = (t.artists?.items || []).map((a) => a.profile?.name).filter(Boolean).join(", ");
    const what = `${t.name} - ${who}${t.albumOfTrack?.name ? ` (${t.albumOfTrack.name})` : ""}`;
    const play = solstice.ui.button("Play", true, () => Promise.resolve().then(() => solstice.player.play(t.uri)).catch((e) => fail("couldn't play", e)));
    const queue = solstice.ui.button("Queue", false, () =>
      Promise.resolve()
        .then(() => solstice.player.queue(t.uri))
        .then(() => solstice.ui.toast(`Lyrics search: queued ${t.name}`), (e) => fail("couldn't queue", e)),
    );
    play.setAttribute("aria-label", `Play ${what}`);
    queue.setAttribute("aria-label", `Queue ${what}`);
    const li = el("li", {}, "display:flex;gap:8px;align-items:center;flex-wrap:wrap");
    li.append(el("span", { textContent: what }, "flex:1;min-width:160px"), play, queue);
    return li;
  }

  // One LRCLIB song; its Spotify copies are looked up on request.
  function lrclibRow(h, line) {
    const li = el("li");
    const snippet = line ? `"${line}"` : "Your line isn't in its lyrics; the title, artist or album matched.";
    const matches = el("ul", {}, "list-style:none;margin:6px 0 0;padding:0;display:grid;gap:6px");
    const find = solstice.ui.button("Find on Spotify", false, async () => {
      find.disabled = true;
      matches.replaceChildren(el("li", { textContent: "Searching Spotify" }, subdued));
      try {
        let tracks = await searchTracks(`${h.trackName} ${h.artistName}`);
        if (!tracks.length) tracks = await searchTracks(h.trackName);
        matches.replaceChildren(...(tracks.length ? tracks.slice(0, 3).map(trackRow) : [el("li", { textContent: "Not on Spotify." }, subdued)]));
      } catch (e) {
        matches.replaceChildren(el("li", { textContent: e.message }, subdued));
      }
      find.disabled = false;
    });
    find.style.marginTop = "6px";
    li.append(el("div", { textContent: `${h.trackName} - ${h.artistName}` }, "font-weight:700"), el("div", { textContent: snippet }, subdued), find, matches);
    return li;
  }

  function open() {
    const form = el("form", {}, "display:flex;gap:8px;align-items:end;flex-wrap:wrap");
    const label = el("label", { textContent: "A line from the song" }, "display:grid;gap:6px;flex:1;min-width:200px;font-weight:600");
    const input = el("input", { type: "search", required: true, placeholder: "Type the words you remember" },
      "padding:8px 10px;border-radius:4px;border:1px solid var(--essential-subdued,#7c7c7c);background:var(--background-base,#121212);color:var(--text-base,#fff);font:inherit");
    label.appendChild(input);
    const go = solstice.ui.button("Search", true, () => {});
    go.type = "submit";
    form.append(label, go);
    const status = el("p", {}, `margin:12px 0 0;${subdued}`);
    status.setAttribute("aria-live", "polite");
    const h3 = (t) => el("h3", { textContent: t }, "margin:16px 0 6px;font-size:16px");
    const list = () => el("ul", {}, "list-style:none;margin:0;padding:0;display:grid;gap:12px");
    const spotifyHead = h3("Spotify");
    const spotifyList = list();
    const lrclibHead = h3("LRCLIB");
    const lrclibList = list();
    const sections = el("div");
    sections.hidden = true;
    sections.append(spotifyHead, spotifyList, lrclibHead, lrclibList);
    const body = el("div");
    body.append(form, status, sections);

    let gen = 0;
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const q = input.value.trim();
      if (!q) return;
      const mine = ++gen;
      sections.hidden = true;
      status.textContent = "Searching";
      const words = norm(q);
      const [sp, lr] = await Promise.allSettled([
        searchTracks(q),
        fetch(`https://lrclib.net/api/search?${new URLSearchParams({ q })}`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`LRCLIB answered ${r.status}`)))),
      ]);
      if (mine !== gen) return;

      const tracks = sp.status === "fulfilled" ? sp.value : [];
      spotifyList.replaceChildren(
        ...(tracks.length ? tracks.map(trackRow) : [el("li", { textContent: sp.status === "fulfilled" ? "No matches." : sp.reason.message }, subdued)]),
      );

      const seen = new Set();
      const hits = (lr.status === "fulfilled" && Array.isArray(lr.value) ? lr.value : [])
        .filter((x) => {
          const k = norm(`${x.trackName}|${x.artistName}`);
          return !seen.has(k) && seen.add(k);
        })
        .map((h) => ({ h, line: String(h.plainLyrics || "").split(/\r?\n/).find((l) => words && norm(l).includes(words))?.trim() }))
        .sort((a, b) => !a.line - !b.line)
        .slice(0, 10);
      if (lr.status === "rejected") console.warn("[lyrics-search]", lr.reason);
      lrclibList.replaceChildren(
        ...(hits.length
          ? hits.map(({ h, line }) => lrclibRow(h, line))
          : [el("li", { textContent: lr.status === "fulfilled" ? "No matches." : `Couldn't reach LRCLIB (${lr.reason.message}).` }, subdued)]),
      );
      sections.hidden = false;
      status.textContent = `${tracks.length} from Spotify, ${hits.length} from LRCLIB`;
    });

    solstice.ui.dialog({ title: "Find a song by its lyrics", body, width: "min(600px,92vw)" });
    input.focus();
  }

  solstice.commands.register({
    id: "lyrics-search.open",
    title: "Lyrics search: find a song by its lyrics",
    keywords: "lyrics search identify song words",
    run: open,
  });
})();
