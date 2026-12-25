// Animated background: blurred, slowly drifting album art behind the main view.
//   Palette: "Animated background: turn on" / "Animated background: turn off"
// With reduced motion on in Windows, the art stays but doesn't move.
(async () => {
  await solstice.ready;

  // Spotify's DOM, not a stable API: check these live after each Spotify update.
  const SEL = { main: ".Root__main-view" };
  // How much of their color main-view surfaces keep over the art. At the default, white and #b3b3b3 text still pass AA on
  // the worst (white) art; lower values don't guarantee that.
  const OPACITY = { min: 0.7, max: 0.95, default: 0.82 };

  const store = solstice.storage("animated-background");
  const STYLE_ID = "solstice-animated-background";
  let on = store.get("on", false); // opt-in: changes how Spotify looks
  const validOpacity = (n) => typeof n === "number" && n >= OPACITY.min && n <= OPACITY.max;
  let opacity = store.get("opacity", OPACITY.default);
  if (!validOpacity(opacity)) opacity = OPACITY.default;

  const artUrl = (item) => {
    const imgs = item?.images?.length ? item.images : item?.album?.images || [];
    const pick = [...imgs].sort((a, b) => (b.width || 0) - (a.width || 0))[0];
    const url = pick?.url;
    return url?.startsWith("spotify:image:") ? `https://i.scdn.co/image/${url.slice(14)}` : url || "";
  };

  function baseColor() {
    const el = document.querySelector(".encore-dark-theme") || document.body;
    const m = getComputedStyle(el).getPropertyValue("--background-base").trim().match(/^#([0-9a-f]{6})$/i);
    const rgb = m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : [18, 18, 18];
    return rgb.join(" ");
  }

  function apply(state) {
    try {
      const old = document.getElementById(STYLE_ID);
      const url = on && artUrl(state?.item);
      if (!url) return old?.remove();
      // Read before our style exists, or we'd read back our own translucent value.
      const base = old?.dataset.base || baseColor();
      const style = old || document.createElement("style");
      style.id = STYLE_ID;
      style.dataset.base = base;
      style.textContent = `
${SEL.main} { position: relative; isolation: isolate; overflow: hidden; }
${SEL.main}, ${SEL.main}${SEL.main} .encore-base-set { --background-base: rgb(${base} / ${opacity}); }
${SEL.main}::before {
  content: ""; position: absolute; inset: -15%; z-index: -1; pointer-events: none;
  background: center / cover url(${JSON.stringify(url)}); filter: blur(60px) saturate(1.2);
}
@keyframes solstice-bg-drift {
  from { transform: scale(1.05) translate(-3%, -2%) rotate(0deg); }
  to { transform: scale(1.2) translate(3%, 2%) rotate(6deg); }
}
@media (prefers-reduced-motion: no-preference) {
  ${SEL.main}::before { animation: solstice-bg-drift 40s ease-in-out infinite alternate; }
}`;
      if (!old) document.body.appendChild(style);
    } catch (e) {
      console.error("[animated-background]", e);
    }
  }

  function setOn(value) {
    store.set("on", value);
    on = value;
    apply(solstice.player.state());
    register();
  }

  function register() {
    solstice.commands.register({
      id: "animated-background.toggle",
      title: on ? "Animated background: turn off" : "Animated background: turn on",
      keywords: "blur album art backdrop",
      run: () => {
        setOn(!on);
        page?.refresh?.();
        solstice.ui.toast(on ? "Animated background on" : "Animated background off");
      },
    });
  }

  register();
  const page = solstice.settings?.register?.({
    file: "animated-background.js",
    fields: [
      { type: "toggle", label: "Show album art behind the main view", get: () => on, set: setOn },
      {
        type: "range",
        label: "Cover tint",
        help: "Lower shows more of the art, but text gets harder to read.",
        min: OPACITY.min,
        max: OPACITY.max,
        step: 0.01,
        get: () => opacity,
        set(value) {
          if (!validOpacity(value)) throw new Error(`Choose a value from ${OPACITY.min} to ${OPACITY.max}.`);
          store.set("opacity", value);
          opacity = value;
          apply(solstice.player.state());
        },
      },
    ],
    hideCommands: ["animated-background.toggle"],
  });
  solstice.player.onChange(apply);
})();
