// Sleep Timer+: pause after N minutes (fading the volume out over the last minute, or as set on its page), after N songs, or when
// the current album ends; volume goes back to where it was. Palette: "Sleep Timer+: stop in N minutes",
// "Sleep Timer+: stop after N songs", "Sleep Timer+: stop at end of album", "Sleep Timer+: cancel".
(async () => {
  await solstice.ready;
  const store = solstice.storage("sleep-timer-plus");
  const toast = (t) => solstice.ui.toast(`Sleep Timer+: ${t}`);
  const setVol = (v) => solstice.playback.setVolume(Math.min(1, Math.max(0, v)));
  const fadeOk = (n) => Number.isInteger(n) && n >= 0 && n <= 120; // volume-per-track waits at most 150 s for a fade to end
  const fadeSec = () => {
    const n = store.get("fadeSec", 60);
    return fadeOk(n) ? n : 60;
  };
  let mode = null; // {kind:"time", end, fade} | {kind:"songs", left} | {kind:"album", album, heard}; the last two also keep {last, played}
  let timer = null;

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
    const m = mode;
    if (m?.kind !== "time") return;
    const left = mode.end - Date.now();
    if (left <= 0) return stop("paused, good night");
    if (left > m.fade || mode.noFade) return;
    let orig = store.get("restoreVolume", null);
    if (orig == null) {
      orig = Number(await solstice.playback.getVolume());
      if (mode !== m) return; // cancelled or restarted while we waited
      if (!(orig >= 0 && orig <= 1)) {
        console.warn("[sleep-timer-plus] getVolume returned", orig);
        mode.noFade = true;
        return toast("couldn't read the volume (Spotify changed?), pausing without a fade");
      }
      store.set("restoreVolume", orig);
    }
    await setVol((orig * left) / m.fade);
  }

  // Songs and album modes. Polls the position because onChange never reports a track that repeats itself.
  async function step() {
    const m = mode;
    const s = solstice.player.state();
    const uri = s?.item?.uri;
    if (!m || !uri || s.item.type === "ad") return;
    const now = Date.now();
    const pos = s.positionAsOfTimestamp + (s.isPaused ? 0 : (now - s.timestamp) * (s.speed || 1));
    const last = m.last; // unset on the first look, which just records the current track
    m.last = { uri, pos, now, isPaused: s.isPaused, dur: s.item.duration?.milliseconds ?? s.item.duration };
    if (!last) {
      m.played = pos;
      return m.heard?.add(uri);
    }
    const elapsed = last.isPaused ? 0 : now - last.now;
    m.played += elapsed;
    const playedOut = last.pos + elapsed >= last.dur - 15000; // 15 s covers Spotify's longest crossfade
    const looped = uri === last.uri && playedOut && pos < last.pos && pos <= elapsed + 2000;
    if (uri === last.uri && !looped) return;
    const skipped = m.played < Math.min(5000, last.dur / 2); // by Auto-skip, say: not a song you heard
    m.played = 0;
    if (m.kind === "songs") {
      if (!skipped && --m.left <= 0) return stop("paused after your songs");
      return;
    }
    // With repeat on the album never ends by itself: coming round to a track already heard counts as the end.
    if (s.item.album?.uri !== m.album || (playedOut && m.heard.has(uri))) return stop("album over, paused");
    m.heard.add(uri);
  }

  // An alarm going off ends last night's timer, or it would pause the alarm's music.
  window.addEventListener("solstice:alarm", (e) => {
    e.detail.volume = store.get("restoreVolume", null);
    if (mode) stop(null, false).catch((err) => console.warn("[sleep-timer-plus]", err));
  });

  function startTimer(next, fn, ms) {
    clearInterval(timer);
    mode = next;
    timer = setInterval(() => fn().catch((e) => console.warn("[sleep-timer-plus]", e)), ms);
  }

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
        // Fixed at the start: changing it mid-fade, or fading longer than the timer runs, would make the volume jump.
        const fade = Math.min(fadeSec(), n * 60) * 1000;
        startTimer({ kind: "time", end: Date.now() + n * 60000, fade }, tick, 1000);
        toast(`pausing in ${n} min`);
      }),
  });

  solstice.commands.register({
    id: "sleep-timer-plus.songs",
    title: "Sleep Timer+: stop after N songs",
    keywords: "sleep tracks",
    run: () =>
      ask("Stop after how many songs? (this one counts)", "Songs", 3, (n) => {
        startTimer({ kind: "songs", left: n }, step, 500);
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
      startTimer({ kind: "album", album, heard: new Set() }, step, 500);
      toast("pausing when this album ends");
    },
  });

  solstice.commands.register({
    id: "sleep-timer-plus.cancel",
    title: "Sleep Timer+: cancel",
    run: () => (mode ? stop("cancelled", false) : toast("no timer running")),
  });

  solstice.settings?.register?.({
    file: "sleep-timer-plus.js",
    fields: [
      {
        type: "number",
        label: "Fade out over",
        help: "Only for the timer in minutes. 0 means no fade. Applies from the next timer you start.",
        min: 0,
        max: 120,
        step: 1,
        unit: "seconds",
        get: fadeSec,
        set(n) {
          if (!fadeOk(n)) throw new Error("Enter a whole number from 0 to 120.");
          store.set("fadeSec", n);
        },
      },
    ],
  });
})();
