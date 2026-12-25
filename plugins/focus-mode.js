// Focus mode: Pomodoro that plays one playlist while you work and another on breaks.
//   "Focus mode: set up"   "Focus mode: start"   "Focus mode: stop"   "Focus mode: status"
// Defaults: 25 min focus, 5 min break. A running session survives a Spotify reload.
(async () => {
  await solstice.ready;

  const store = solstice.storage("focus-mode");
  const cfg = () => store.get("config", { focus: "", break: "", focusMin: 25, breakMin: 5 });
  // Never throw out of a callback: report instead.
  const guard = (fn) => (...args) => {
    try {
      return fn(...args);
    } catch (e) {
      solstice.ui.toast(`Focus mode: ${e?.message ?? e}`);
    }
  };
  let session = store.get("session", null); // { phase: "focus" | "break", endsAt }
  if (session && Date.now() > session.endsAt) {
    session = null; // the phase ended while Spotify was closed: don't resume (and auto-play) a stale session
    store.remove("session");
  }

  // Accepts spotify:… URIs and open.spotify.com links.
  function toUri(text) {
    const s = String(text || "").trim();
    if (/^spotify:[a-z]+:[A-Za-z0-9]+$/.test(s)) return s;
    const m = /open\.spotify\.com\/(?:intl-[\w-]+\/)?(playlist|album|artist|show)\/([A-Za-z0-9]+)/.exec(s);
    return m ? `spotify:${m[1]}:${m[2]}` : null;
  }

  const playlist = (name) => (text) => {
    const uri = toUri(text);
    if (!uri) throw new Error(`${name} needs a Spotify link or spotify: URI.`);
    return uri;
  };
  const minutes = (name, max) => (value) => {
    const n = Math.round(Number(value));
    if (!(n >= 1 && n <= max)) throw new Error(`${name} must be a whole number from 1 to ${max}.`);
    return n;
  };
  const parse = {
    focus: playlist("Focus playlist"),
    break: playlist("Break playlist"),
    focusMin: minutes("Focus minutes", 240),
    breakMin: minutes("Break minutes", 120),
  };
  /** Checks and stores some or all of the settings; stores nothing if one is invalid. */
  function save(changes) {
    const next = { ...cfg() };
    for (const [key, value] of Object.entries(changes)) next[key] = parse[key](value);
    store.set("config", next);
  }
  function playingUri() {
    const uri = solstice.player.state()?.context?.uri;
    if (!uri) throw new Error("Nothing is playing from a playlist right now.");
    return uri;
  }

  function field(id, labelText, value, extra) {
    const wrap = document.createElement("div");
    wrap.style.cssText = "margin-bottom:12px";
    const label = Object.assign(document.createElement("label"), { htmlFor: id, textContent: labelText });
    label.style.cssText = "display:block;margin-bottom:6px";
    const input = Object.assign(document.createElement("input"), { id, value, ...extra });
    input.style.cssText =
      "width:100%;box-sizing:border-box;padding:8px 10px;border-radius:6px;border:1px solid var(--essential-subdued,#7c7c7c);" +
      "background:var(--background-base,#121212);color:inherit;font:14px system-ui,sans-serif";
    wrap.append(label, input);
    return { wrap, input };
  }

  function playlistField(id, labelText, value, error) {
    const f = field(id, labelText, value, { type: "text", placeholder: "Playlist link or spotify: URI" });
    const use = solstice.ui.button(
      "Use what's playing",
      false,
      () => {
        try {
          f.input.value = playingUri();
        } catch (e) {
          error.textContent = e.message;
        }
      },
    );
    use.style.marginTop = "6px";
    f.wrap.append(use);
    return f;
  }

  function setup(thenStart) {
    const c = cfg();
    const error = document.createElement("p");
    error.setAttribute("role", "alert");
    const focus = playlistField("solstice-focus-pl", "Focus playlist", c.focus, error);
    const brk = playlistField("solstice-break-pl", "Break playlist", c.break, error);
    const fMin = field("solstice-focus-min", "Focus minutes", c.focusMin, { type: "number", min: 1, max: 240 });
    const bMin = field("solstice-break-min", "Break minutes", c.breakMin, { type: "number", min: 1, max: 120 });
    error.style.cssText = "margin:0;color:var(--text-negative,#f3727f)";
    const body = document.createElement("div");
    body.append(focus.wrap, brk.wrap, fMin.wrap, bMin.wrap, error);
    solstice.ui.dialog({
      title: "Focus mode",
      body,
      buttons: [
        { label: "Cancel" },
        {
          label: thenStart ? "Save and start" : "Save",
          primary: true,
          onClick: guard((close) => {
            try {
              save({ focus: focus.input.value, break: brk.input.value, focusMin: fMin.input.value, breakMin: bMin.input.value });
            } catch (e) {
              return (error.textContent = e.message);
            }
            page?.refresh();
            close();
            if (thenStart) start();
          }),
        },
      ],
    });
  }

  function enter(phase, force) {
    const c = cfg();
    session = { phase, endsAt: Date.now() + (phase === "focus" ? c.focusMin : c.breakMin) * 60000 };
    store.set("session", session);
    // Phase switches don't override a pause; start() always plays.
    if (!force && solstice.player.state()?.isPaused) return;
    Promise.resolve()
      .then(() => solstice.player.play(phase === "focus" ? c.focus : c.break))
      .catch((e) =>
      solstice.ui.toast(`Focus mode couldn't start the ${phase} playlist: ${e?.message ?? e}`),
    );
  }

  function start() {
    const c = cfg();
    if (!c.focus || !c.break) return setup(true);
    enter("focus", true);
    solstice.ui.toast(`Focus for ${c.focusMin} min`);
  }

  // Wall-clock check: background windows throttle timers, so never count ticks.
  setInterval(() => {
    try {
      if (!session || Date.now() < session.endsAt) return;
      const phase = session.phase === "focus" ? "break" : "focus";
      enter(phase);
      const c = cfg();
      solstice.ui.toast(phase === "focus" ? `Break over: focus for ${c.focusMin} min` : `Time for a ${c.breakMin} min break`, 6000);
    } catch (e) {
      console.error("[focus-mode]", e);
    }
  }, 5000);

  solstice.commands.register({ id: "focus-mode.setup", title: "Focus mode: set up", keywords: "pomodoro", run: () => setup(false) });
  solstice.commands.register({ id: "focus-mode.start", title: "Focus mode: start", keywords: "pomodoro", run: start });
  solstice.commands.register({
    id: "focus-mode.stop",
    title: "Focus mode: stop",
    keywords: "pomodoro",
    run: () => {
      session = null;
      store.remove("session");
      solstice.ui.toast("Focus mode stopped");
    },
  });
  solstice.commands.register({
    id: "focus-mode.status",
    title: "Focus mode: status",
    keywords: "pomodoro",
    run: () => {
      if (!session) return solstice.ui.toast("Focus mode is off");
      const min = Math.max(0, Math.ceil((session.endsAt - Date.now()) / 60000));
      solstice.ui.toast(`${session.phase === "focus" ? "Focus" : "Break"}: ${min} min left`);
    },
  });

  const setting = (key) => ({ get: () => cfg()[key], set: (value) => save({ [key]: value }) });
  const placeholder = "Playlist link or spotify: URI";
  const fromPlayer = (key, label) => ({ type: "button", label, button: "Use what's playing", run: () => (save({ [key]: playingUri() }), "Saved.") });
  const help = "A change applies from the next phase.";
  const page = solstice.settings?.register?.({
    file: "focus-mode.js",
    fields: [
      { type: "text", label: "Focus playlist", placeholder, ...setting("focus") },
      fromPlayer("focus", "Focus playlist from the player"),
      { type: "text", label: "Break playlist", placeholder, ...setting("break") },
      fromPlayer("break", "Break playlist from the player"),
      { type: "number", label: "Focus minutes", min: 1, max: 240, step: 1, help, ...setting("focusMin") },
      { type: "number", label: "Break minutes", min: 1, max: 120, step: 1, help, ...setting("breakMin") },
    ],
    hideCommands: ["focus-mode.setup"],
  });
})();
