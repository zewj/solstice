// Animated background: blurred, slowly drifting album art behind the main view.
//   Palette: "Animated background: turn on" / "Animated background: turn off"
// With reduced motion on in Windows, the art stays but doesn't move.
(async () => {
  await solstice.ready;

  // Spotify's DOM, not a stable API: check these live after each Spotify update.
  const SEL = { main: ".Root__main-view" };
  // Main-view surfaces keep 82% of their color over the art; white and #b3b3b3 text still pass AA on the worst (white) art.
  const OPACITY = 0.82;

  const store = solstice.storage("animated-background");
  const STYLE_ID = "solstice-animated-background";
  let on = store.get("on", false); // opt-in: changes how Spotify looks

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
    return `rgb(${rgb.join(" ")} / ${OPACITY})`;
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
${SEL.main}, ${SEL.main}${SEL.main} .encore-base-set { --background-base: ${base}; }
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

  function register() {
    solstice.commands.register({
      id: "animated-background.toggle",
      title: on ? "Animated background: turn off" : "Animated background: turn on",
      keywords: "blur album art backdrop",
      run: () => {
        on = !on;
        store.set("on", on);
        apply(solstice.player.state());
        solstice.ui.toast(on ? "Animated background on" : "Animated background off");
        register();
      },
    });
  }

  register();
  solstice.player.onChange(apply);
})();
