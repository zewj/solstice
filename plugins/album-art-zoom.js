// Album art zoom: the current cover at full resolution in a dialog.
//   Palette: "Album art zoom: show cover"
(async () => {
  await solstice.ready;

  const CDN = "https://i.scdn.co/image/";
  // Spotify's 640px cover id prefix, and the prefix that serves the original upload (often 1000px+).
  // Undocumented CDN naming: if it stops working, the 640px image is used instead.
  const SIZE_640 = "ab67616d0000b273";
  const SIZE_MAX = "ab67616d000082c1";

  function coverUrl(item) {
    const imgs = item?.images?.length ? item.images : item?.album?.images || [];
    const pick = [...imgs].sort((a, b) => (b.width || 0) - (a.width || 0))[0];
    const url = pick?.url;
    return url?.startsWith("spotify:image:") ? CDN + url.slice(14) : url || null;
  }

  function show() {
    const item = solstice.player.state()?.item;
    const url = coverUrl(item);
    if (!url) return solstice.ui.toast("Album art zoom: nothing is playing");

    const body = document.createElement("div");
    const img = document.createElement("img");
    const name = item.album?.name || item.name;
    img.alt = `Cover of ${name}`;
    img.width = img.height = 640;
    img.style.cssText = "display:block;width:min(62vh,100%);height:auto;aspect-ratio:1;object-fit:contain;margin:0 auto;border-radius:4px";
    const caption = document.createElement("p");
    caption.style.cssText = "margin:10px 0 0;color:var(--text-subdued,#b3b3b3)";
    caption.textContent = "Loading full size…";
    img.onload = () => (caption.textContent = `${img.naturalWidth} × ${img.naturalHeight} px`);
    const big = url.replace(SIZE_640, SIZE_MAX);
    // img.src reads back normalized, so comparing it with url could retry forever.
    let retry = big !== url;
    img.onerror = () => {
      if (retry) {
        retry = false;
        img.src = url;
      } else caption.textContent = "Couldn't load the cover.";
    };
    img.src = big;
    body.append(img, caption);

    solstice.ui.dialog({
      title: name,
      body,
      width: "min(72vh,90vw)",
    });
  }

  solstice.commands.register({ id: "album-art-zoom.show", title: "Album art zoom: show cover", keywords: "image picture full size", run: show });
})();
