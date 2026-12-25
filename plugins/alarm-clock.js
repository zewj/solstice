// Alarm clock: wakes you with a playlist at a set time every day, volume rising over 60 seconds.
//   "Alarm clock: set"   "Alarm clock: turn off"   "Alarm clock: snooze 9 min"   "Alarm clock: stop"
// Only rings while Spotify is open: a closed or sleeping PC can't wake you.
(async () => {
  await solstice.ready;

  const store = solstice.storage("alarm-clock");
  const RAMP_MS = 60000;
  const SNOOZE_MS = 9 * 60000;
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
    const cfg = store.get("config", null);
    if (!cfg) return;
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
    // Volume follows the clock, not tick count: a hidden window throttles timers.
    const started = Date.now();
    ramp = { target, timer: setInterval(() => (Date.now() - started >= RAMP_MS ? endRamp() : setVolume((target * (Date.now() - started)) / RAMP_MS)), 1000) };
    const mine = ramp;
    await setVolume(0);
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
        { label: "Snooze 9 min", primary: true, onClick: guard((close) => (close(), snooze())) },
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
    store.set("snoozeUntil", Date.now() + SNOOZE_MS);
    solstice.ui.toast("Snoozed for 9 minutes");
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
      const cfg = store.get("config", null);
      if (!cfg) return;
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
      const cfg = store.get("config", { time: "07:30", uri: "" });
      const time = field("solstice-alarm-time", "Time", { type: "time", value: cfg.time, required: true });
      const pl = field("solstice-alarm-pl", "Playlist", { type: "text", value: cfg.uri, placeholder: "Playlist link or spotify: URI" });
      const error = document.createElement("p");
      error.setAttribute("role", "alert");
      error.style.cssText = "margin:0;color:var(--text-negative,#f3727f)";
      const use = solstice.ui.button(
        "Use what's playing",
        false,
        guard(() => {
          const uri = solstice.player.state()?.context?.uri;
          if (uri) pl.input.value = uri;
          else error.textContent = "Nothing is playing from a playlist right now.";
        }),
      );
      use.style.marginTop = "6px";
      pl.wrap.append(use);
      const note = Object.assign(document.createElement("p"), {
        textContent: "Rings every day. Spotify has to be open and the PC awake.",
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
              const uri = toUri(pl.input.value);
              if (!/^\d\d:\d\d$/.test(time.input.value)) return (error.textContent = "Pick a time.");
              if (!uri) return (error.textContent = "The playlist needs a Spotify link or spotify: URI.");
              store.set("config", { time: time.input.value, uri });
              // A time already past counts as done, so the first ring is the next one.
              store.set("lastRang", lastDue(time.input.value).toDateString());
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
      store.remove("config");
      store.remove("snoozeUntil");
      solstice.ui.toast("Alarm off");
    },
  });
  solstice.commands.register({ id: "alarm-clock.snooze", title: "Alarm clock: snooze 9 min", run: snooze });
  solstice.commands.register({ id: "alarm-clock.stop", title: "Alarm clock: stop", run: stop });
})();
