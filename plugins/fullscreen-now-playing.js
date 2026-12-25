// Fullscreen now playing: large cover, title, artist and progress, filling the screen Spotify is on.
//   Palette: "Fullscreen now playing: open"   (Esc or the Close button closes it)
// Drag Spotify to a second monitor first; the overlay goes fullscreen on whichever screen the window is on.
(async () => {
  await solstice.ready;

  const artUrl = (item) => {
    const imgs = item?.images?.length ? item.images : item?.album?.images || [];
    const pick = [...imgs].sort((a, b) => (b.width || 0) - (a.width || 0))[0];
    const url = pick?.url;
    return url?.startsWith("spotify:image:") ? `https://i.scdn.co/image/${url.slice(14)}` : url || "";
  };
  const durationMs = (item) => item?.duration?.milliseconds ?? (typeof item?.duration === "number" ? item.duration : 0);
  const fmt = (ms) => {
    const s = Math.max(0, Math.floor(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };

  function position(state) {
    const base = state?.positionAsOfTimestamp ?? 0;
    if (state?.isPaused || !state?.timestamp) return base;
    return base + (Date.now() - state.timestamp) * (state.speed || 1);
  }

  function open() {
    if (document.getElementById("solstice-fullscreen-np")) return;
    const d = document.createElement("dialog");
    d.id = "solstice-fullscreen-np";
    d.setAttribute("aria-label", "Now playing");
    d.style.cssText =
      "width:100vw;height:100vh;max-width:none;max-height:none;margin:0;padding:0;border:0;" +
      "background:var(--background-base,#121212);color:var(--text-base,#fff);font-family:inherit";
    d.innerHTML = `
<style>
  #solstice-fullscreen-np::backdrop { background: #000; }
  #solstice-fullscreen-np .np { height: 100%; box-sizing: border-box; padding: 6vh 6vw; display: flex; align-items: center; gap: 5vw; background: var(--background-base, #121212); }
  #solstice-fullscreen-np img { width: min(70vh, 45vw); aspect-ratio: 1; object-fit: cover; border-radius: 8px; flex: none; background: var(--background-highlight, #2a2a2a); }
  #solstice-fullscreen-np .meta { min-width: 0; flex: 1; }
  #solstice-fullscreen-np h2 { margin: 0 0 1vh; font-size: clamp(28px, 5vw, 72px); line-height: 1.1; overflow-wrap: anywhere; }
  #solstice-fullscreen-np .artist { margin: 0 0 4vh; font-size: clamp(18px, 2.4vw, 36px); color: var(--text-subdued, #b3b3b3); }
  #solstice-fullscreen-np .bar { height: 6px; border-radius: 3px; background: var(--essential-subdued, #7c7c7c); overflow: hidden; }
  #solstice-fullscreen-np .fill { height: 100%; width: 0; background: var(--text-base, #fff); }
  #solstice-fullscreen-np .times { display: flex; justify-content: space-between; margin-top: 8px; font-variant-numeric: tabular-nums; color: var(--text-subdued, #b3b3b3); }
  #solstice-fullscreen-np .close { position: absolute; top: 16px; right: 16px; }
  #solstice-fullscreen-np :focus-visible { outline: 2px solid var(--text-base, #fff); outline-offset: 3px; }
</style>
<div class="np">
  <img alt="" width="640" height="640">
  <div class="meta">
    <h2></h2>
    <p class="artist"></p>
    <div class="bar" role="progressbar" aria-label="Track progress" aria-valuemin="0"><div class="fill"></div></div>
    <div class="times"><span class="pos"></span><span class="dur"></span></div>
  </div>
</div>`;
    const $ = (s) => d.querySelector(s);
    const close = solstice.ui.button("Close", false, () => d.close());
    close.className = "close";
    const np = $(".np"); // Chromium refuses to make a <dialog> itself fullscreen, so this child goes instead
    np.appendChild(close);

    let lastUri = null;
    const render = () => {
      try {
        const s = solstice.player.state();
        const item = s?.item;
        if (item?.uri !== lastUri) {
          lastUri = item?.uri;
          const artists = (item?.artists || []).map((a) => a.name).join(", ");
          $("h2").textContent = item?.name || "Nothing playing";
          $(".artist").textContent = artists;
          $("img").src = artUrl(item);
          $("img").alt = item ? `Cover of ${item.album?.name || item.name}` : "";
        }
        const dur = durationMs(item);
        const pos = Math.min(position(s), dur || Infinity);
        $(".fill").style.width = dur ? `${(pos / dur) * 100}%` : "0";
        $(".bar").setAttribute("aria-valuemax", String(Math.round(dur / 1000)));
        $(".bar").setAttribute("aria-valuenow", String(Math.round(pos / 1000)));
        $(".bar").setAttribute("aria-valuetext", `${fmt(pos)} of ${fmt(dur)}`);
        $(".pos").textContent = fmt(pos);
        $(".dur").textContent = fmt(dur);
      } catch (e) {
        console.error("[fullscreen-now-playing]", e);
      }
    };

    const opener = document.activeElement;
    const timer = setInterval(render, 500);
    d.addEventListener("close", () => {
      clearInterval(timer);
      if (document.fullscreenElement === np) document.exitFullscreen().catch(() => {});
      d.remove();
      opener?.focus?.();
    });
    // Leaving fullscreen with Esc eats the keypress, so close the overlay too.
    d.addEventListener("fullscreenchange", () => {
      if (document.fullscreenElement !== np && d.open) d.close();
    });
    document.body.appendChild(d);
    d.showModal();
    render();
    close.focus();
    np.requestFullscreen?.().catch(() => {}); // still a full-window overlay if fullscreen is refused
  }

  solstice.commands.register({
    id: "fullscreen-now-playing.open",
    title: "Fullscreen now playing: open",
    keywords: "full screen cover art display monitor",
    run: open,
  });
})();
