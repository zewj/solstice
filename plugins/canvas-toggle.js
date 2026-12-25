// Canvas toggle: hide Spotify's looping Canvas video, or show the blurred album art in its place.
//   Palette: "Canvas toggle: show Canvas" / "Canvas toggle: hide Canvas" / "Canvas toggle: replace Canvas with blurred art"
// shortcut: hides the video with CSS, so it may keep decoding; pause it from JS if CPU use matters.
(async () => {
  await solstice.ready;

  // Spotify's DOM, not a stable API: check these live after each Spotify update.
  const SEL = {
    canvas: '[data-testid*="canvas"]',
    video: '[data-testid*="canvas"] video',
  };

  const store = solstice.storage("canvas-toggle");
  const STYLE_ID = "solstice-canvas-toggle";
  const MODES = { show: "show Canvas", hide: "hide Canvas", art: "replace Canvas with blurred art" };
  let mode = store.get("mode", "show"); // opt-in: Spotify unchanged until chosen

  const artUrl = (item) => {
    const imgs = item?.images?.length ? item.images : item?.album?.images || [];
    const pick = [...imgs].sort((a, b) => (b.width || 0) - (a.width || 0))[0];
    const url = pick?.url;
    return url?.startsWith("spotify:image:") ? `https://i.scdn.co/image/${url.slice(14)}` : url || "";
  };

  function apply(state) {
    try {
      document.getElementById(STYLE_ID)?.remove();
      if (mode === "show") return;
      const style = document.createElement("style");
      style.id = STYLE_ID;
      style.textContent = `${SEL.video} { visibility: hidden !important; }`;
      const url = artUrl(state?.item);
      if (mode === "art" && url) {
        style.textContent += `
${SEL.canvas} { position: relative; overflow: hidden; }
${SEL.canvas}::before {
  content: ""; position: absolute; inset: -40px; z-index: 0; pointer-events: none;
  background: center / cover url(${JSON.stringify(url)}); filter: blur(32px) brightness(0.6);
}`;
      }
      document.body.appendChild(style);
    } catch (e) {
      console.error("[canvas-toggle]", e);
    }
  }

  function setMode(next) {
    if (!Object.hasOwn(MODES, next)) throw new Error("Pick one of the listed options.");
    store.set("mode", next);
    mode = next;
    apply(solstice.player.state());
    register();
  }

  function register() {
    for (const [id, label] of Object.entries(MODES)) {
      solstice.commands.register({
        id: `canvas-toggle.${id}`,
        title: `Canvas toggle: ${label}${id === mode ? " (current)" : ""}`,
        keywords: "video loop now playing",
        run: () => {
          setMode(id);
          settings?.refresh();
          solstice.ui.toast(`Canvas: ${label}`);
        },
      });
    }
  }

  register();
  const settings = solstice.settings?.register?.({
    file: "canvas-toggle.js",
    fields: [
      {
        type: "select",
        label: "Canvas video",
        options: [
          { value: "show", label: "Show" },
          { value: "hide", label: "Hide" },
          { value: "art", label: "Replace with blurred cover" },
        ],
        get: () => mode,
        set: setMode,
      },
    ],
    hideCommands: Object.keys(MODES).map((id) => `canvas-toggle.${id}`),
  });
  solstice.player.onChange(apply);
})();
