// Dynamic accent: Spotify's accent color follows the current album art, lightened until text passes 4.5:1.
//   Palette: "Dynamic accent: turn on" / "Dynamic accent: turn off"
// Writes the same variables as seasonal-themes.js; turn one of them off, or the one that loaded last wins.
(async () => {
  await solstice.ready;

  const store = solstice.storage("dynamic-accent");
  const STYLE_ID = "solstice-dynamic-accent";
  let on = store.get("on", false); // opt-in: changes how Spotify looks
  let warned = false;
  let lastUrl = null;

  const artUrl = (item) => {
    const imgs = item?.images?.length ? item.images : item?.album?.images || [];
    // Smallest image is plenty for a color average and loads fastest.
    const pick = [...imgs].sort((a, b) => (a.width || 0) - (b.width || 0))[0];
    const url = pick?.url;
    return url?.startsWith("spotify:image:") ? `https://i.scdn.co/image/${url.slice(14)}` : url || null;
  };

  const lum = ([r, g, b]) => {
    const f = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const contrast = (a, b) => {
    const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
    return (x + 0.05) / (y + 0.05);
  };
  const mix = (c, to, t) => c.map((v, i) => Math.round(v + (to[i] - v) * t));
  const hex = (c) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");

  function background() {
    const el = document.querySelector(".encore-dark-theme") || document.body;
    const m = getComputedStyle(el).getPropertyValue("--background-base").trim().match(/^#([0-9a-f]{6})$/i);
    return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : [18, 18, 18];
  }

  // Most common vivid color: 512 buckets, weighted by saturation squared; near-greys, near-black and near-white
  // are skipped, so skin tones and backgrounds don't win (checked live: the old weighting picked #82816d for a pink cover).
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
    if (!top) return null; // a grey cover: keep the current accent
    return [top.r / top.w, top.g / top.w, top.b / top.w].map(Math.round);
  }

  const toHsl = ([r, g, b]) => {
    [r, g, b] = [r / 255, g / 255, b / 255];
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
    if (!d) return [0, 0, l];
    const s = d / (1 - Math.abs(2 * l - 1));
    const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [(h * 60 + 360) % 360, s, l];
  };
  const fromHsl = ([h, s, l]) => {
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
    const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return [r, g, b].map((v) => Math.round((v + m) * 255));
  };

  // Raise lightness (keeping hue, saturation at least 0.6) until the accent reads as text on the background
  // and black icons read on it. Mixing with white instead washed colors out to grey.
  function readable(c, bg) {
    const [h, s0, l0] = toHsl(c);
    const s = Math.max(s0, 0.6);
    for (let l = l0; l <= 0.95; l += 0.02) {
      const x = fromHsl([h, s, l]);
      if (contrast(x, bg) >= 4.5 && contrast(x, [0, 0, 0]) >= 4.5) return x;
    }
    return null; // a light theme background: nothing passes both, keep the current accent
  }

  function apply(c) {
    const a = hex(c);
    const hi = hex(mix(c, [255, 255, 255], 0.15));
    const press = hex(mix(c, [0, 0, 0], 0.12));
    let style = document.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement("style");
      style.id = STYLE_ID;
      document.body.appendChild(style);
    }
    style.textContent = `
.encore-dark-theme, .encore-dark-theme .encore-base-set {
  --essential-bright-accent: ${a}; --text-bright-accent: ${a};
}
.encore-dark-theme .encore-bright-accent-set {
  --background-base: ${a}; --background-highlight: ${hi}; --background-press: ${press};
  --background-elevated-base: ${hi}; --background-elevated-highlight: ${hi}; --background-elevated-press: ${press};
  --background-tinted-base: ${a}; --background-tinted-highlight: ${hi}; --background-tinted-press: ${press};
}`;
  }

  function update(state) {
    try {
      if (!on) return;
      const url = artUrl(state?.item);
      if (!url || url === lastUrl) return;
      lastUrl = url;
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        try {
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 24;
          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          ctx.drawImage(img, 0, 0, 24, 24);
          const data = ctx.getImageData(0, 0, 24, 24).data; // throws if the image tainted the canvas
          const c = dominant(data);
          const accent = c && readable(c, background());
          if (on && url === lastUrl && accent) apply(accent);
        } catch {
          if (!warned) solstice.ui.toast("Dynamic accent: can't read this album art, keeping the current accent");
          warned = true;
        }
      };
      img.onerror = () => {
        if (url === lastUrl) lastUrl = null; // offline or a CDN hiccup: the next play/pause or track change tries again
      };
      img.src = url;
    } catch (e) {
      console.error("[dynamic-accent]", e);
    }
  }

  function setOn(next) {
    if (typeof next !== "boolean") throw new Error("Choose on or off.");
    store.set("on", next);
    on = next;
    lastUrl = null;
    if (on) update(solstice.player.state());
    else document.getElementById(STYLE_ID)?.remove();
    register();
  }

  function register() {
    solstice.commands.register({
      id: "dynamic-accent.toggle",
      title: on ? "Dynamic accent: turn off" : "Dynamic accent: turn on",
      keywords: "color colour album art theme",
      run: () => {
        setOn(!on);
        settings?.refresh();
        solstice.ui.toast(on ? "Dynamic accent on" : "Dynamic accent off");
      },
    });
  }

  register();
  const settings = solstice.settings?.register?.({
    file: "dynamic-accent.js",
    fields: [
      {
        type: "toggle",
        label: "Match the album art",
        help: "Seasonal themes changes the same colors, so use only one of them.",
        get: () => on,
        set: setOn,
      },
    ],
    hideCommands: ["dynamic-accent.toggle"],
  });
  solstice.player.onChange(update);
})();
