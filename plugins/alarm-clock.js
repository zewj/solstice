// Alarm clock: wakes you with a playlist at a set time every day, volume rising over 60 seconds.
//   "Alarm clock: set"   "Alarm clock: turn off"   "Alarm clock: snooze 9 min"   "Alarm clock: stop"
// The snooze and the volume rise can be changed on the plugin's page.
// Only rings while Spotify is open: a closed or sleeping PC can't wake you.
(async () => {
  await solstice.ready;

  const store = solstice.storage("alarm-clock");
  const NOTE = "Rings every day. Spotify has to be open and the PC awake.";
  const rampSec = () => store.get("rampSec", 60);
  const snoozeMin = () => store.get("snoozeMin", 9);
  const LATE_MS = 5 * 60000; // ring only this soon after the set time, so opening Spotify hours late stays quiet
  let ramp = null; // { timer, target } while volume is rising
  let ringing = false; // until Stop or Snooze, so those commands never pause music you started yourself
  let alarmDialog = null;

  // Never throw out of a callback: report instead.
  const guard = (fn) => (...args) => {
    try {
      return Promise.resolve(fn(...args)).catch((e) => solstice.ui.toast(`Alarm clock: ${e?.message ?? e}`));
    } catch (e) {
      solstice.ui.toast(`Alarm clock: ${e?.message ?? e}`);
    }
  };
  const setVolume = (v) => Promise.resolve().then(() => solstice.playback.setVolume(v)).catch(() => {});
  // The ramp's target is kept in storage so a reload mid-ramp doesn't leave the volume near 0.
  const leftTarget = store.get("rampTarget", null);
  if (leftTarget != null) store.remove("rampTarget"), setVolume(leftTarget);

  function toUri(text) {
    const s = String(text || "").trim();
    if (/^spotify:[a-z]+:[A-Za-z0-9]+$/.test(s)) return s;
    const m = /open\.spotify\.com\/(?:intl-[\w-]+\/)?(playlist|album|artist|show)\/([A-Za-z0-9]+)/.exec(s);
    return m ? `spotify:${m[1]}:${m[2]}` : null;
  }

  // Stored as { time, uri }, plus on: false while the alarm is off. Nothing stored: never set.
  function config() {
    const c = store.get("config", null);
    return { time: c?.time ?? "07:30", uri: c?.uri ?? "", on: !!c && c.on !== false };
  }

  /** The one place that changes the alarm: `change` is any of { time, uri, on }. Throws when a value isn't valid. */
  function save(change) {
    const was = config();
    const next = { ...was, ...change };
    if (!/^\d\d:\d\d$/.test(next.time)) throw new Error("Pick a time.");
    if (change.uri != null && !(next.uri = toUri(change.uri))) throw new Error("The playlist needs a Spotify link or spotify: URI.");
    if (next.on && !next.uri) throw new Error("Choose a playlist first.");
    const { on, ...rest } = next;
    store.set("config", on ? rest : { ...rest, on });
    if (!on) store.remove("snoozeUntil");
    // A time already past counts as done, so the first ring is the next one.
    else if (!was.on || next.time !== was.time) store.set("lastRang", lastDue(next.time).toDateString());
    page?.refresh();
  }

  function playingUri() {
    const uri = solstice.player.state()?.context?.uri;
    if (!uri) throw new Error("Nothing is playing from a playlist right now.");
    return uri;
  }

  function field(id, labelText, props) {
    const wrap = document.createElement("div");
    wrap.style.cssText = "margin-bottom:12px";
    const label = Object.assign(document.createElement("label"), { htmlFor: id, textContent: labelText });
    label.style.cssText = "display:block;margin-bottom:6px";
    const input = Object.assign(document.createElement("input"), { id, ...props });
    input.style.cssText =
      "width:100%;box-sizing:border-box;padding:8px 10px;border-radius:6px;border:1px solid var(--essential-subdued,#7c7c7c);" +
      "background:var(--background-base,#121212);color:inherit;font:14px system-ui,sans-serif;color-scheme:dark";
    wrap.append(label, input);
    return { wrap, input };
  }

  function endRamp() {
    if (!ramp) return;
    clearInterval(ramp.timer);
    setVolume(ramp.target);
    store.remove("rampTarget");
    ramp = null;
  }

  async function ring() {
    const cfg = config();
    if (!cfg.on) return;
    endRamp(); // an earlier ring may never have been stopped (Esc, media key): start over cleanly
    alarmDialog?.close();
    // Sleep Timer+ cancels its timer on this, and fills in the volume from before its fade if it was fading.
    const detail = { volume: null };
    window.dispatchEvent(new CustomEvent("solstice:alarm", { detail }));
    const now = detail.volume ?? (await solstice.playback.getVolume());
    // shortcut: assumes volume is 0..1; 0.5 is only used when the volume was at 0.
    const target = now > 0 ? now : 0.5;
    ringing = true;
    store.set("rampTarget", target);
    const rampMs = rampSec() * 1000;
    // Volume follows the clock, not tick count: a hidden window throttles timers.
    const started = Date.now();
    ramp = { target, timer: setInterval(() => (Date.now() - started >= rampMs ? endRamp() : setVolume((target * (Date.now() - started)) / rampMs)), 1000) };
    const mine = ramp;
    await setVolume(rampMs ? 0 : target);
    if (ramp !== mine) return; // stopped while we waited
    // Not awaited: if play() hangs, the ramp still brings the volume back.
    Promise.resolve()
      .then(() => solstice.player.play(cfg.uri))
      .catch((e) => {
        endRamp();
        ringing = false;
        alarmDialog?.close();
        solstice.ui.toast(`Alarm clock couldn't play: ${e?.message ?? e}`);
      });
    alarmDialog = solstice.ui.dialog({
      title: `Alarm ${cfg.time}`,
      body: "Good morning.",
      buttons: [
        { label: "Stop", onClick: guard((close) => (close(), stop())) },
        { label: `Snooze ${snoozeMin()} min`, primary: true, onClick: guard((close) => (close(), snooze())) },
      ],
    });
  }

  function stop() {
    if (!ringing) {
      const snoozed = store.get("snoozeUntil", 0);
      store.remove("snoozeUntil");
      return solstice.ui.toast(snoozed ? "Snooze cancelled" : "No alarm is ringing");
    }
    ringing = false;
    endRamp();
    store.remove("snoozeUntil");
    return solstice.player.pause();
  }

  function snooze() {
    if (!ringing) return solstice.ui.toast("No alarm is ringing");
    ringing = false;
    endRamp();
    const min = snoozeMin();
    store.set("snoozeUntil", Date.now() + min * 60000);
    solstice.ui.toast(`Snoozed for ${min} minute${min === 1 ? "" : "s"}`);
    return solstice.player.pause();
  }

  // The latest moment the alarm was due: today, or yesterday, so a 23:59 alarm checked just after midnight still rings.
  const lastDue = (time) => {
    const [h, m] = time.split(":").map(Number);
    const at = new Date();
    at.setHours(h, m, 0, 0);
    if (at.getTime() > Date.now()) {
      at.setDate(at.getDate() - 1);
      at.setHours(h, m, 0, 0); // again: a clock change may have shifted today's
    }
    return at;
  };

  // Wall-clock check every 15 s.
  setInterval(
    guard(() => {
      const cfg = config();
      if (!cfg.on) return;
      const now = Date.now();
      const snoozeUntil = store.get("snoozeUntil", 0);
      if (snoozeUntil && now >= snoozeUntil) {
        store.remove("snoozeUntil");
        if (now - snoozeUntil < LATE_MS) return ring();
        return;
      }
      const at = lastDue(cfg.time);
      if (now - at.getTime() < LATE_MS && store.get("lastRang", "") !== at.toDateString()) {
        store.set("lastRang", at.toDateString());
        return ring();
      }
    }),
    15000,
  );

  solstice.commands.register({
    id: "alarm-clock.set",
    title: "Alarm clock: set",
    keywords: "wake time",
    run: () => {
      const cfg = config();
      const time = field("solstice-alarm-time", "Time", { type: "time", value: cfg.time, required: true });
      const pl = field("solstice-alarm-pl", "Playlist", { type: "text", value: cfg.uri, placeholder: "Playlist link or spotify: URI" });
      const error = document.createElement("p");
      error.setAttribute("role", "alert");
      error.style.cssText = "margin:0;color:var(--text-negative,#f3727f)";
      const use = solstice.ui.button(
        "Use what's playing",
        false,
        guard(() => {
          try {
            pl.input.value = playingUri();
            error.textContent = "";
          } catch (e) {
            error.textContent = e.message;
          }
        }),
      );
      use.style.marginTop = "6px";
      pl.wrap.append(use);
      const note = Object.assign(document.createElement("p"), {
        textContent: NOTE,
      });
      note.style.cssText = "margin:0 0 8px;color:var(--text-subdued,#b3b3b3);font-size:13px";
      const body = document.createElement("div");
      body.append(time.wrap, pl.wrap, note, error);
      solstice.ui.dialog({
        title: "Alarm clock",
        body,
        buttons: [
          { label: "Cancel" },
          {
            label: "Set alarm",
            primary: true,
            onClick: guard((close) => {
              try {
                save({ time: time.input.value, uri: pl.input.value, on: true });
              } catch (e) {
                return (error.textContent = e.message);
              }
              close();
              solstice.ui.toast(`Alarm set for ${time.input.value}. It only rings while Spotify is open.`, 6000);
            }),
          },
        ],
      });
    },
  });
  solstice.commands.register({
    id: "alarm-clock.off",
    title: "Alarm clock: turn off",
    run: () => {
      save({ on: false });
      solstice.ui.toast("Alarm off");
    },
  });
  const registerSnooze = () =>
    solstice.commands.register({ id: "alarm-clock.snooze", title: `Alarm clock: snooze ${snoozeMin()} min`, run: snooze });
  registerSnooze();
  solstice.commands.register({ id: "alarm-clock.stop", title: "Alarm clock: stop", run: stop });

  const whole = (n, min, max) => {
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`Enter a whole number from ${min} to ${max}.`);
    return n;
  };
  const page = solstice.settings?.register?.({
    file: "alarm-clock.js",
    hideCommands: ["alarm-clock.set", "alarm-clock.off"],
    fields: [
      { type: "toggle", label: "Alarm on", help: NOTE, get: () => config().on, set: (on) => save({ on }) },
      { type: "time", label: "Time", get: () => config().time, set: (time) => save({ time }) },
      {
        type: "text",
        label: "Playlist",
        placeholder: "Playlist link or spotify: URI",
        get: () => config().uri,
        set: (uri) => save({ uri }),
      },
      {
        type: "button",
        label: "Playlist from the player",
        button: "Use what's playing",
        run: () => (save({ uri: playingUri() }), "Playlist changed."),
      },
      {
        type: "number",
        label: "Snooze",
        min: 1,
        max: 60,
        step: 1,
        unit: "minutes",
        get: snoozeMin,
        set: (n) => (store.set("snoozeMin", whole(n, 1, 60)), registerSnooze()),
      },
      {
        type: "number",
        label: "Volume rise",
        help: "How long the volume takes to reach its normal level. 0 starts at that level.",
        min: 0,
        max: 120, // volume-per-track.js stops waiting for a rise after 150 s
        step: 1,
        unit: "seconds",
        get: rampSec,
        set: (n) => store.set("rampSec", whole(n, 0, 120)),
      },
    ],
  });
})();
