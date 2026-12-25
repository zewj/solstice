// Share card: draws a 1080x1080 image of the current track (cover, title, artist, colors from the cover).
//   Palette: "Share card: make image" (then Copy image or Download PNG).
(async () => {
  await solstice.ready;
  const NAME = "Share card";
  const toast = (t) => solstice.ui.toast(`${NAME}: ${t}`);
  const SIZE = 1080;

  const coverUrl = (item) => {
    const imgs = item?.images?.length ? item.images : item?.album?.images || [];
    const url = (imgs.find((i) => i.label === "xlarge") || imgs.find((i) => i.label === "large") || imgs[0])?.url;
    return url?.startsWith("spotify:image:") ? `https://i.scdn.co/image/${url.slice(14)}` : url || null;
  };

  const loadImage = (src) =>
    new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous"; // without it the canvas is tainted and can't be exported
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("cover didn't load"));
      img.src = src;
    });

  // Most common vivid color (same weighting as dynamic-accent.js), or null for a grey cover.
  function dominant(data) {
    const buckets = new Map();
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      const max = Math.max(r, g, b), min = Math.min(r, g, b), sat = max - min;
      if (sat < 40 || max < 40 || min > 225) continue;
      const w = sat * sat;
      const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
      const s = buckets.get(key) || { w: 0, r: 0, g: 0, b: 0 };
      s.w += w;
      s.r += r * w;
      s.g += g * w;
      s.b += b * w;
      buckets.set(key, s);
    }
    const top = [...buckets.values()].sort((a, b) => b.w - a.w)[0];
    return top ? [top.r / top.w, top.g / top.w, top.b / top.w].map(Math.round) : null;
  }

  function accentOf(img) {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const ctx = c.getContext("2d");
    ctx.drawImage(img, 0, 0, 64, 64);
    return dominant(ctx.getImageData(0, 0, 64, 64).data) || [83, 83, 83];
  }

  // Cut text to fit `max` px, ending in an ellipsis.
  function fit(ctx, text, max) {
    if (ctx.measureText(text).width <= max) return text;
    // Whole graphemes, so an emoji or accented letter is never cut in half.
    const chars = Array.from(new Intl.Segmenter().segment(text), (x) => x.segment);
    while (chars.length && ctx.measureText(chars.join("") + "…").width > max) chars.pop();
    return chars.join("").trimEnd() + "…";
  }

  // A canvas has no dir="auto": take the direction of the first letter, or the ellipsis lands on the wrong side of an RTL title.
  function line(ctx, text, y) {
    const first = text.match(/\p{L}/u)?.[0] ?? "";
    ctx.direction = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u.test(first) ? "rtl" : "ltr";
    ctx.fillText(fit(ctx, text, SIZE - 160), SIZE / 2, y);
  }

  async function draw(item) {
    const img = await loadImage(coverUrl(item));
    const [r, g, b] = accentOf(img);
    const dark = (t) => `rgb(${[r, g, b].map((v) => Math.round(v * t)).join(",")})`;
    const c = document.createElement("canvas");
    c.width = c.height = SIZE;
    const ctx = c.getContext("2d");
    // Darkened accent keeps white text above 4.5:1 everywhere on the card.
    const bg = ctx.createLinearGradient(0, 0, 0, SIZE);
    bg.addColorStop(0, dark(0.55));
    bg.addColorStop(1, dark(0.12));
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, SIZE, SIZE);

    const art = 680, x = (SIZE - art) / 2, y = 110;
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,.5)";
    ctx.shadowBlur = 60;
    ctx.shadowOffsetY = 20;
    ctx.drawImage(img, x, y, art, art);
    ctx.restore();

    const font = getComputedStyle(document.body).fontFamily || "sans-serif";
    ctx.textAlign = "center";
    ctx.fillStyle = "#fff";
    ctx.font = `700 56px ${font}`;
    line(ctx, item.name || "", 880);
    ctx.fillStyle = "rgba(255,255,255,.8)";
    ctx.font = `400 38px ${font}`;
    line(ctx, (item.artists || []).map((a) => a.name).join(", "), 940);
    return c;
  }

  const toBlob = (c) => new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("export failed"))), "image/png"));

  function download(blob, name) {
    const a = Object.assign(document.createElement("a"), {
      href: URL.createObjectURL(blob),
      download: `${name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_") || "track"}.png`,
    });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  solstice.commands.register({
    id: "share-card.make",
    title: "Share card: make image",
    keywords: "share picture png cover image copy",
    async run() {
      const item = solstice.player.state()?.item;
      if (!item?.name) return toast("nothing playing");
      if (!coverUrl(item)) return toast("this track has no cover art");
      let canvas, blob;
      try {
        canvas = await draw(item);
        blob = await toBlob(canvas);
      } catch (e) {
        console.warn("[share-card]", e, item);
        return toast(`couldn't draw the card: ${e?.message ?? e}`);
      }
      const artists = (item.artists || []).map((a) => a.name).join(", ");
      const fileName = `${item.name} - ${artists}`;
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", `Share card: ${item.name} by ${artists}`);
      canvas.style.cssText = "display:block;width:100%;height:auto;border-radius:8px";
      solstice.ui.dialog({
        title: "Share card",
        body: canvas,
        width: "min(520px,90vw)",
        buttons: [
          {
            label: "Copy image",
            onClick: async (close) => {
              try {
                await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
                toast("image copied");
              } catch (e) {
                console.warn("[share-card] clipboard blocked", e);
                download(blob, fileName);
                toast("couldn't copy, downloaded the PNG instead");
              }
              close();
            },
          },
          { label: "Download PNG", primary: true, onClick: (close) => (download(blob, fileName), close()) },
          { label: "Close" },
        ],
      });
    },
  });
})();
