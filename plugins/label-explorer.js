// Label explorer: finds more albums from the playing album's record label, each with Play and Open buttons.
// Palette: "Label explorer: more from this label"
(async () => {
  await solstice.ready;

  const NAME = "Label explorer";
  const toast = (t) => solstice.ui.toast(`${NAME}: ${t}`);
  const oops = (what, raw) => Object.assign(new Error(what), { what, raw });

  const getAlbum = (uri) => solstice.graphql("getAlbum", { uri, locale: "", offset: 0, limit: 1 });

  function row(album, close) {
    const li = document.createElement("li");
    li.style.cssText = "display:flex;align-items:center;gap:12px;padding:6px 0";
    const img = Object.assign(document.createElement("img"), { alt: "", width: 48, height: 48, loading: "lazy" });
    const src = album.coverArt?.sources?.find((s) => s.width === 64)?.url ?? album.coverArt?.sources?.[0]?.url;
    if (src) img.src = src;
    img.style.cssText = "border-radius:4px;flex:none;background:var(--background-tinted-base,#333)";
    const text = document.createElement("div");
    text.style.cssText = "flex:1;min-width:0";
    const title = document.createElement("div");
    title.textContent = album.name;
    title.style.cssText = "overflow-wrap:anywhere";
    const sub = document.createElement("div");
    const artist = album.artists?.items?.map((a) => a?.profile?.name).filter(Boolean).join(", ");
    sub.textContent = [artist, album.date?.year].filter(Boolean).join(" · ");
    sub.style.cssText = "color:var(--text-subdued,#a7a7a7);font-size:13px";
    text.append(title, sub);
    const play = solstice.ui.button("Play", true, () => {
      Promise.resolve(solstice.player.play(album.uri)).catch((e) => {
        console.warn(`[${NAME}]`, e);
        toast("couldn't play that album");
      });
    });
    play.setAttribute("aria-label", `Play ${album.name}`);
    const open = solstice.ui.button("Open", false, () => {
      close();
      solstice.platform.getHistory().push(`/album/${album.uri.split(":")[2]}`);
    });
    open.setAttribute("aria-label", `Open ${album.name}`);
    li.append(img, text, play, open);
    return li;
  }

  solstice.commands.register({
    id: "label-explorer.show",
    title: "Label explorer: more from this label",
    keywords: "record label albums discover",
    async run() {
      try {
        const albumUri = solstice.player.state()?.item?.album?.uri;
        if (!albumUri?.startsWith("spotify:album:")) return toast("play a song from an album first");
        const a = await getAlbum(albumUri);
        const label = a?.data?.albumUnion?.label;
        if (label === undefined) throw oops("read the album's label", a);
        if (!label) return toast("Spotify lists no label for this album");
        const r = await solstice.graphql("searchAlbums", {
          searchTerm: `label:"${label.replace(/"/g, "")}"`,
          offset: 0,
          limit: 50,
          numberOfTopResults: 5,
          includeAudiobooks: false,
          includePreReleases: false,
        });
        const items = r?.data?.searchV2?.albumsV2?.items;
        if (!Array.isArray(items)) throw oops("search the label", r);
        const albums = items.map((i) => i?.data).filter((d) => d?.uri?.startsWith("spotify:album:") && d.uri !== albumUri);
        const body = document.createElement("div");
        const { close } = solstice.ui.dialog({ title: `More from ${label}`, body, width: "min(560px,92vw)" });
        if (!albums.length) {
          body.textContent = `Spotify search found no other albums from ${label}.`;
          return;
        }
        const ul = document.createElement("ul");
        ul.style.cssText = "list-style:none;margin:0;padding:0";
        ul.append(...albums.map((al) => row(al, close)));
        body.append(ul);
      } catch (e) {
        console.warn(`[${NAME}]`, e?.what ?? "", e?.raw ?? e);
        toast(`couldn't ${e?.what ?? "finish"} (Spotify changed?)`);
      }
    },
  });
})();
