// Keep playing: starts the music again when Discord pauses it during a call or screen share.
// Discord sends its pause through Spotify's servers, so the page can't stop it, only undo it. A pause made inside Spotify (its
// buttons, Solstice's hotkeys, other plugins) is announced by Spotify's player as a "command" first; Discord's isn't. A media key
// or your phone can look like Discord, so this only acts while Discord is in a call, and a second pause always stays.
(async () => {
  await solstice.ready;
  const store = solstice.storage("keep-playing");
  const OWN_MS = 5000; // a pause this soon after a pause command is that command's
  const SECOND_PAUSE_MS = 10000;
  const MAX_RESUMES = 5; // within WINDOW_MS; Discord itself waits about 30 s between pauses
  const WINDOW_MS = 120000;
  const REST_MS = 300000;

  /** Asks solstice-watch.exe. Throws a text for the page when it can't tell. */
  async function inCall() {
    const bridge = window.solsticeBridge;
    if (!bridge) throw new Error("Not working: this needs Solstice's background watcher. Run `solstice install`, then restart Spotify.");
    const r = await fetch(`http://127.0.0.1:${bridge.port}/call`, {
      headers: { "X-Solstice-Token": bridge.token },
      signal: AbortSignal.timeout(2000),
    }).catch(() => {
      throw new Error("Not working: Solstice's background watcher isn't answering. Switch it on in Windows Settings > Apps > Startup > Solstice and sign in again, or run `solstice install`.");
    });
    if (r.status === 404) throw new Error("Not working: the background watcher is older than this plugin. Run `solstice install` again.");
    if (!r.ok) throw new Error("Not working: Windows didn't say which apps use the microphone.");
    return (await r.json()).discord === true;
  }

  function canResume(s) {
    const uri = s?.item?.uri;
    if (!s?.isPaused || s.hasContext === false || !uri || s.restrictions?.canResume === false) return false;
    if (s.item.type === "ad" || uri.startsWith("spotify:ad:")) return false;
    // The end of the queue is also a pause: at the end of the last track, or back at its start.
    if (s.positionAsOfTimestamp < 1000 || (s.duration && s.positionAsOfTimestamp > s.duration - 1500)) return false;
    return solstice.service("ConnectAPI").getActiveDevice()?.isLocal === true;
  }

  let last = null; // the state before the current one
  let ownPauseAt = -Infinity;
  let commands = 0;
  let resumes = [];
  let restUntil = 0;

  async function undo(uri) {
    const pausedAt = Date.now();
    const before = commands;
    if (!store.get("on", true) || pausedAt < restUntil || pausedAt - (resumes.at(-1) ?? 0) < SECOND_PAUSE_MS) return;
    if (!(await inCall().catch(() => false))) return;
    const s = solstice.player.state();
    if (commands !== before || s?.item?.uri !== uri || !canResume(s)) return; // something else happened meanwhile
    resumes = resumes.filter((t) => pausedAt - t < WINDOW_MS);
    if (resumes.length >= MAX_RESUMES) {
      restUntil = pausedAt + REST_MS;
      solstice.ui.toast("Keep playing: the music keeps being paused, so it stays paused. Trying again in 5 minutes.");
      return;
    }
    resumes.push(Date.now());
    await solstice.player.resume();
  }

  function update(s) {
    const was = last;
    last = s;
    // Spotify's own sleep timer switches itself off and pauses without a command.
    if (was?.sleepTimer?.type && !s?.sleepTimer?.type) ownPauseAt = Date.now();
    if (!s?.isPaused || !was || was.isPaused || was.item?.uri !== s.item?.uri) return;
    const own = Date.now() - ownPauseAt < OWN_MS;
    ownPauseAt = -Infinity;
    if (!own) undo(s.item?.uri).catch((e) => console.warn("[keep-playing]", e));
  }

  let broken = "";
  try {
    const events = solstice.player.api.getEvents();
    events.addListener("command", ({ data }) => {
      commands++;
      if (data.command === "pause") ownPauseAt = Date.now();
      else if (data.command === "play") ownPauseAt = -Infinity; // resume is announced as "play" too
    });
    events.addListener("error", () => (ownPauseAt = Date.now())); // Spotify stopped by itself
    events.addListener("update", ({ data }) => update(data));
    last = solstice.player.state();
  } catch (e) {
    // Without these events your own pauses can't be told from Discord's.
    broken = "Not working: this version of Spotify doesn't tell plugins who paused the music.";
    console.warn("[keep-playing]", e);
  }

  solstice.settings?.register?.({
    file: "keep-playing.js",
    fields: [{
      type: "toggle",
      label: "Undo Discord's pauses",
      help: "While Discord is in a call, a pause that didn't come from this window is undone at once. Media keys, headset buttons and your phone can look like Discord: pause again within 10 seconds and the music stays paused.",
      get: () => store.get("on", true),
      set: (on) => store.set("on", on),
    }],
    render(container) {
      const status = document.createElement("p");
      status.setAttribute("role", "status");
      status.textContent = broken || "Checking for a Discord call…";
      container.append(status);
      if (broken) return;
      inCall().then(
        (on) => (status.textContent = on ? "Discord is in a call right now." : "Discord isn't in a call right now, so no pause is undone."),
        (e) => (status.textContent = e.message),
      );
    },
  });
})();
