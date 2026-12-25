// Sample finder: looks up the playing track on WhoSampled (its samples, covers and remixes) in your browser.
//   Palette: "Sample finder: look up this track", "Sample finder: copy search link"
(async () => {
  await solstice.ready;
  const NAME = "Sample finder";
  const toast = (t) => solstice.ui.toast(`${NAME}: ${t}`);

  // "Song - Remastered 2011" or "Song (feat. X)" or "Song ft. X" finds nothing on WhoSampled; search the bare title.
  const bare = (title) => title.replace(/\s+-\s+.*$/, "").replace(/\s*[([](feat|ft|with)\.?\s[^)\]]*[)\]]/gi, "").replace(/\s+(feat|ft)\.\s.*$/i, "").trim() || title;

  function searchUrl() {
    const item = solstice.player.state()?.item;
    if (!item?.name) return toast("nothing playing"), null;
    if (/^spotify:episode:/.test(item.uri || "")) return toast("only works for music tracks"), null;
    const q = `${item.artists?.[0]?.name ?? ""} ${bare(item.name)}`.trim();
    return `https://www.whosampled.com/search/?q=${encodeURIComponent(q)}`;
  }

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // The async clipboard refuses when the window isn't focused; the old way still works then.
      const ta = Object.assign(document.createElement("textarea"), { value: text });
      ta.style.cssText = "position:fixed;opacity:0";
      document.body.append(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    }
  }

  solstice.commands.register({
    id: "sample-finder.open",
    title: "Sample finder: look up this track",
    keywords: "whosampled samples covers remixes interpolation",
    run() {
      const url = searchUrl();
      if (!url) return;
      // Spotify's own openURL is window.open(url, "_blank"); the desktop app hands that to the system browser.
      try {
        window.open(url, "_blank");
        toast("opening WhoSampled in your browser");
      } catch (e) {
        console.warn(`[${NAME}] window.open`, e);
        toast(`couldn't open the browser; the link is ${url}`);
      }
    },
  });
  solstice.commands.register({
    id: "sample-finder.copy",
    title: "Sample finder: copy search link",
    keywords: "whosampled samples link url clipboard",
    async run() {
      const url = searchUrl();
      if (url) toast((await copy(url)) ? "search link copied" : `couldn't copy; the link is ${url}`);
    },
  });
})();
