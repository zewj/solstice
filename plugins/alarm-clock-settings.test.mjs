// node plugins/alarm-clock-settings.test.mjs: alarm-clock.js's settings on the Solstice page, with a fake clock.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const src = readFileSync(new URL("./alarm-clock.js", import.meta.url), "utf8");
const settle = () => new Promise((r) => setImmediate(r));
let now;
class FakeDate extends Date {
  constructor(...a) {
    super(...(a.length ? a : [now]));
  }
  static now() {
    return now;
  }
}

async function boot(stored = {}) {
  const mem = new Map(Object.entries(stored).map(([k, v]) => [k, JSON.stringify(v)]));
  const app = { plays: [], pauses: 0, volume: 0.8, cmds: {}, toasts: [], timers: new Map(), refreshes: 0, playing: null };
  let id = 0;
  app.stored = (k) => (mem.has(k) ? JSON.parse(mem.get(k)) : undefined);
  vm.runInNewContext(src, {
    Date: FakeDate,
    setInterval: (fn) => (app.timers.set(++id, fn), id),
    clearInterval: (i) => app.timers.delete(i),
    window: new EventTarget(),
    CustomEvent,
    solstice: {
      ready: Promise.resolve(),
      playback: { getVolume: async () => app.volume, setVolume: async (v) => void (app.volume = v) },
      player: { play: async (u) => void app.plays.push(u), pause: async () => void app.pauses++, state: () => app.playing },
      storage: () => ({
        get: (k, d) => (mem.has(k) ? JSON.parse(mem.get(k)) : d),
        set: (k, v) => mem.set(k, JSON.stringify(v)),
        remove: (k) => mem.delete(k),
      }),
      commands: { register: (c) => (app.cmds[c.id] = c) },
      settings: { register: (s) => ((app.section = s), { refresh: () => app.refreshes++ }) },
      ui: { toast: (t) => app.toasts.push(t), dialog: (d) => ((app.dialog = d), { close() {} }) },
    },
  });
  await settle();
  app.field = (label) => app.section.fields.find((f) => f.label === label);
  app.at = async (iso) => {
    now = new Date(iso).getTime();
    for (const fn of [...app.timers.values()]) fn();
    await settle();
  };
  return app;
}
const A = "spotify:playlist:abc";

// Never set: off, today's defaults, and it can't be switched on without a playlist.
now = new Date("2026-06-01T07:00:00").getTime();
let app = await boot();
assert.equal(app.section.file, "alarm-clock.js");
for (const id of app.section.hideCommands) assert.ok(app.cmds[id], id);
const values = () => ["Alarm on", "Time", "Playlist", "Snooze", "Volume rise"].map((l) => app.field(l).get());
assert.deepEqual(values(), [false, "07:30", "", 9, 60]);
assert.throws(() => app.field("Alarm on").set(true), /Choose a playlist first/);
assert.equal(app.stored("config"), undefined);

// Invalid values are refused and leave the stored ones alone.
app.field("Playlist").set("https://open.spotify.com/intl-de/playlist/abc?si=1");
assert.equal(app.field("Playlist").get(), A);
assert.throws(() => app.field("Playlist").set("my playlist"), /needs a Spotify link/);
assert.throws(() => app.field("Playlist").set(""), /needs a Spotify link/);
assert.throws(() => app.field("Time").set(""), /Pick a time/);
assert.throws(() => app.field("Snooze").set(0), /1 to 60/);
assert.throws(() => app.field("Volume rise").set(121), /0 to 120/);
assert.deepEqual(values(), [false, "07:30", A, 9, 60]);

// Off never rings. On rings; a time that has just passed waits for tomorrow, both on switching on and on a new time.
await app.at("2026-06-01T07:30:05");
assert.equal(app.plays.length, 0);
app.field("Alarm on").set(true);
assert.deepEqual(app.stored("config"), { time: "07:30", uri: A }); // the format from before the page
await app.at("2026-06-01T07:30:20");
app.field("Time").set("07:29");
await app.at("2026-06-01T07:30:35");
assert.equal(app.plays.length, 0);
await app.at("2026-06-02T07:29:05");
assert.deepEqual(app.plays, [A]);

// Changing only the playlist while the alarm is due doesn't skip it.
now = new Date("2026-06-03T07:29:02").getTime();
app.playing = { context: { uri: "spotify:album:xyz" } };
app.field("Playlist from the player").run();
await app.at("2026-06-03T07:29:10");
assert.equal(app.plays.at(-1), "spotify:album:xyz");
app.playing = null;
assert.throws(() => app.field("Playlist from the player").run(), /Nothing is playing/);

// Snooze length: command title, dialog button, toast and the ring itself.
app.field("Snooze").set(1);
assert.equal(app.cmds["alarm-clock.snooze"].title, "Alarm clock: snooze 1 min");
app.cmds["alarm-clock.snooze"].run();
assert.equal(app.toasts.at(-1), "Snoozed for 1 minute");
await app.at("2026-06-03T07:30:05");
assert.equal(app.plays.length, 2);
await app.at("2026-06-03T07:30:15");
assert.equal(app.plays.length, 3);
assert.equal(app.dialog.buttons[1].label, "Snooze 1 min");
app.cmds["alarm-clock.snooze"].run();
await settle();

// The off command keeps time and playlist, drops the snooze and refreshes the page.
const before = app.refreshes;
app.cmds["alarm-clock.off"].run();
assert.ok(app.refreshes > before);
assert.deepEqual(app.stored("config"), { time: "07:29", uri: "spotify:album:xyz", on: false });
assert.equal(app.stored("snoozeUntil"), undefined);
await app.at("2026-06-04T07:29:05");
assert.equal(app.plays.length, 3);

// A config stored by an older version is on. Volume rise 30 s, then 0: full volume at once.
now = new Date("2026-06-05T07:00:00").getTime();
app = await boot({ config: { time: "07:30", uri: A } });
assert.deepEqual(values(), [true, "07:30", A, 9, 60]);
app.field("Volume rise").set(30);
await app.at("2026-06-05T07:30:00");
assert.equal(app.volume, 0);
await app.at("2026-06-05T07:30:15");
assert.equal(app.volume, 0.4);
await app.at("2026-06-05T07:30:30");
assert.equal(app.volume, 0.8);
assert.equal(app.stored("rampTarget"), undefined);
app.field("Volume rise").set(0);
await app.at("2026-06-06T07:30:00");
assert.equal(app.plays.length, 2);
assert.equal(app.volume, 0.8);
await app.at("2026-06-06T07:30:01");
assert.equal(app.volume, 0.8);
assert.equal(app.stored("rampTarget"), undefined);

console.log("alarm-clock settings: ok");
