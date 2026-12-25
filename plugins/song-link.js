// Song link: copies a link to the current track that opens in any streaming service (song.link), or its Spotify link.
//   Palette: "Song link: copy universal link" / "Song link: copy Spotify link"
(async () => {
  await solstice.ready;
  const NAME = "Song link";
  const toast = (t) => solstice.ui.toast(`${NAME}: ${t}`);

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

  // spotify:track:<id> -> ["track", id]
  const current = () => {
    const m = /^spotify:(track|episode):([A-Za-z0-9]+)$/.exec(solstice.player.state()?.item?.uri || "");
    return m && [m[1], m[2]];
  };

  async function run(build) {
    const cur = current();
    if (!cur) return toast(solstice.player.state()?.item ? "this item has no link (local file?)" : "nothing playing");
    const url = build(...cur);
    if (!url) return toast("song.link only covers music tracks");
    toast((await copy(url)) ? `copied ${url}` : `couldn't copy; the link is ${url}`);
  }

  solstice.commands.register({
    id: "song-link.universal",
    title: "Song link: copy universal link",
    keywords: "share odesli songlink apple youtube",
    run: () => run((type, id) => (type === "track" ? `https://song.link/s/${id}` : null)),
  });
  solstice.commands.register({
    id: "song-link.spotify",
    title: "Song link: copy Spotify link",
    keywords: "share url open.spotify.com",
    run: () => run((type, id) => `https://open.spotify.com/${type}/${id}`),
  });
})();
