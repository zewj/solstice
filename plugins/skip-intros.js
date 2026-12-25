// Skip Intros: mark where a track's intro ends and its outro starts; it then starts past the intro and skips at the outro.
// You set the marks by hand: Solstice can't hear the audio, so no silence detection. Palette: "Skip Intros: intro ends here",
// "... outro starts here", "... clear this track". Does nothing for tracks without marks.
(async () => {
  await solstice.ready;
  const NAME = "Skip Intros";
  const store = solstice.storage("skip-intros");
  const toast = (t) => solstice.ui.toast(`${NAME}: ${t}`);
  const fmt = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
  // timestamp is wall-clock ms (checked live), so the live position is the stored one plus time since.
  const pos = (s) => (s.isPaused ? s.positionAsOfTimestamp : s.positionAsOfTimestamp + (Date.now() - s.timestamp) * (s.speed || 1));
  // Parsed once; this plugin is the only writer, and every set below updates it.
  let all = store.get("marks", {});
  const marks = (uri) => all[uri];

  let cur = null;
  let lastAt = 0;
  let introDone = false; // already jumped (or chose not to jump) past this play's intro
  let outroDone = false; // already skipped at this play's outro

  function tick() {
    const s = solstice.player.state();
    const uri = s?.item?.uri;
    if (typeof s?.positionAsOfTimestamp !== "number") return;
    const at = pos(s);
    let prev = lastAt;
    lastAt = at;
    // A new track, or the same one starting over from its end (repeat), is a new play. A manual rewind to 0:00 is not.
    const dur = s.item?.duration?.milliseconds ?? (typeof s.item?.duration === "number" ? s.item.duration : 0);
    if (uri !== cur || (at < 1500 && dur && prev >= dur - 3000)) {
      cur = uri;
      prev = at;
      introDone = outroDone = false;
    }
    const m = uri && marks(uri);
    if (!m || s.isPaused) return;
    if (m.intro && !introDone) {
      introDone = true;
      // Only right after the track starts; a seek back into the intro later is your choice.
      if (at < Math.min(m.intro, 5000)) solstice.player.seek(m.intro);
    }
    // Only when normal playback crosses the mark (one tick-sized step), so scrubbing into or past the outro doesn't skip.
    if (m.outro && !outroDone && prev < m.outro && at >= m.outro && at - prev < 2000 && globalThis.solsticeLoopUri?.() !== uri) {
      outroDone = true;
      solstice.player.next();
    }
  }
  // shortcut: 500 ms poll while anything is marked; fine for skip timing, switch to player events if they get mapped.
  setInterval(() => {
    try {
      if (Object.keys(all).length) tick();
    } catch (e) {
      console.warn(`[${NAME}]`, e);
    }
  }, 500);

  function mark(which) {
    const s = solstice.player.state();
    const uri = s?.item?.uri;
    if (!uri || typeof s.positionAsOfTimestamp !== "number") return toast("nothing playing");
    const at = Math.round(pos(s));
    const next = store.get("marks", {});
    const m = { ...next[uri], [which]: at };
    if (m.intro && m.outro && m.intro >= m.outro) return toast("the intro has to end before the outro starts");
    next[uri] = m;
    store.set("marks", next);
    all = next;
    // Marking the intro mid-track must not jump; marking the outro behind us must not skip right away.
    cur = uri;
    lastAt = at;
    introDone = outroDone = true;
    toast(`${which === "intro" ? "intro ends" : "outro starts"} at ${fmt(at)} for "${s.item.name}"`);
  }

  solstice.commands.register({ id: "skip-intros.intro", title: "Skip Intros: intro ends here", keywords: "skip start mark", run: () => mark("intro") });
  solstice.commands.register({ id: "skip-intros.outro", title: "Skip Intros: outro starts here", keywords: "skip end mark", run: () => mark("outro") });
  solstice.commands.register({
    id: "skip-intros.clear",
    title: "Skip Intros: clear this track",
    run() {
      const uri = solstice.player.state()?.item?.uri;
      const next = store.get("marks", {});
      if (!uri || !next[uri]) return toast("no marks on this track");
      delete next[uri];
      store.set("marks", next);
      all = next;
      toast("marks cleared");
    },
  });
})();
