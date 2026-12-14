// Sleep Timer+: pause after N minutes (fading the volume out over the last minute), after N songs, or when
// the current album ends; volume goes back to where it was. Palette: "Sleep Timer+: stop in N minutes",
// "Sleep Timer+: stop after N songs", "Sleep Timer+: stop at end of album", "Sleep Timer+: cancel".
(async () => {
  await solstice.ready;
  const store = solstice.storage("sleep-timer-plus");
  const toast = (t) => solstice.ui.toast(`Sleep Timer+: ${t}`);
  const setVol = (v) => solstice.playback.setVolume(Math.min(1, Math.max(0, v)));
  const FADE_MS = 60000;
  let mode = null; // {kind:"time", end} | {kind:"songs", left} | {kind:"album", album}
  let timer = null;
  let lastUri; // the first onChange call just records the current track

  // Pause (if asked) and put the pre-fade volume back. The volume is kept in storage so a reload mid-fade restores it too.
  async function stop(msg, pause = true) {
    mode = null;
    clearInterval(timer);
    timer = null;
    try {
      if (pause) await solstice.player.pause();
    } finally {
      const orig = store.get("restoreVolume", null);
      if (orig != null) {
        await setVol(orig);
        store.remove("restoreVolume");
      }
    }
    if (msg) toast(msg);
  }
  stop(null, false).catch((e) => console.warn("[sleep-timer-plus] restore", e));

  async function tick() {
    if (mode?.kind !== "time") return;
    const left = mode.end - Date.now();
    if (left <= 0) return stop("paused, good night");
    if (left > FADE_MS || mode.noFade) return;
    let orig = store.get("restoreVolume", null);
    if (orig == null) {
      orig = Number(await solstice.playback.getVolume());
      if (mode?.kind !== "time") return; // cancelled while we waited
      if (!(orig >= 0 && orig <= 1)) {
        console.warn("[sleep-timer-plus] getVolume returned", orig);
        mode.noFade = true;
        return toast("couldn't read the volume (Spotify changed?), pausing without a fade");
      }
      store.set("restoreVolume", orig);
    }
    await setVol((orig * left) / FADE_MS);
  }

  solstice.player.onChange((s) => {
    const uri = s?.item?.uri;
    if (!uri || uri === lastUri) return;
    lastUri = uri;
    if (mode?.kind === "songs" && --mode.left <= 0) stop("paused after your songs").catch(console.warn);
    else if (mode?.kind === "album" && s.item.album?.uri !== mode.album) stop("album over, paused").catch(console.warn);
  });

  function ask(title, label, value, start) {
    const input = Object.assign(document.createElement("input"), { type: "number", min: 1, value });
    input.setAttribute("aria-label", label);
    input.style.cssText =
      "width:100%;box-sizing:border-box;padding:8px 10px;border-radius:6px;border:1px solid var(--essential-subdued,#7c7c7c);" +
      "background:var(--background-base,#121212);color:var(--text-base,#fff);font:inherit";
    const ok = (close) => {
      const n = Math.floor(Number(input.value));
      if (!(n >= 1)) return input.focus();
      close();
      stop(null, false).then(() => start(n)).catch(console.warn);
    };
    const { el } = solstice.ui.dialog({ title, body: input, buttons: [{ label: "Cancel" }, { label: "Start", primary: true, onClick: ok }] });
    input.onkeydown = (e) => e.key === "Enter" && ok(() => el.close());
    input.select();
  }

  solstice.commands.register({
    id: "sleep-timer-plus.minutes",
    title: "Sleep Timer+: stop in N minutes",
    keywords: "sleep fade",
    run: () =>
      ask("Stop in how many minutes?", "Minutes", 30, (n) => {
        mode = { kind: "time", end: Date.now() + n * 60000 };
        timer = setInterval(() => tick().catch((e) => console.warn("[sleep-timer-plus]", e)), 1000);
        toast(`pausing in ${n} min`);
      }),
  });

  solstice.commands.register({
    id: "sleep-timer-plus.songs",
    title: "Sleep Timer+: stop after N songs",
    keywords: "sleep tracks",
    run: () =>
      ask("Stop after how many songs? (this one counts)", "Songs", 3, (n) => {
        mode = { kind: "songs", left: n };
        toast(`pausing after ${n} song${n > 1 ? "s" : ""}`);
      }),
  });

  solstice.commands.register({
    id: "sleep-timer-plus.album",
    title: "Sleep Timer+: stop at end of album",
    keywords: "sleep",
    async run() {
      const album = solstice.player.state()?.item?.album?.uri;
      if (!album) return toast("nothing with an album is playing");
      await stop(null, false);
      mode = { kind: "album", album };
      toast("pausing when this album ends");
    },
  });

  solstice.commands.register({
    id: "sleep-timer-plus.cancel",
    title: "Sleep Timer+: cancel",
    run: () => (mode ? stop("cancelled", false) : toast("no timer running")),
  });
})();
