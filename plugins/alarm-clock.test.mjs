// node plugins/alarm-clock.test.mjs: runs alarm-clock.js against a fake solstice with a fake clock.
process.env.TZ = "America/New_York"; // has clock changes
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
const element = (tag) => ({ tag, style: {}, append() {}, setAttribute() {} });

/** A freshly started Spotify; `mem` is localStorage and outlives it. */
async function boot(mem = new Map()) {
  const app = { mem, plays: 0, pauses: 0, volume: 0.8, cmds: {}, toasts: [], timers: new Map() };
  let id = 0;
  vm.runInNewContext(src, {
    Date: FakeDate,
    setInterval: (fn) => (app.timers.set(++id, fn), id),
    clearInterval: (i) => app.timers.delete(i),
    window: new EventTarget(),
    CustomEvent,
    document: { createElement: (t) => (t === "input" ? (app.inputs = [...(app.inputs ?? []), element(t)]).at(-1) : element(t)) },
    solstice: {
      ready: Promise.resolve(),
      playback: { getVolume: async () => app.volume, setVolume: async (v) => void (app.volume = v) },
      player: { play: async () => void app.plays++, pause: async () => void app.pauses++, state: () => null },
      storage: () => ({
        get: (k, d) => (mem.has(k) ? JSON.parse(mem.get(k)) : d),
        set: (k, v) => mem.set(k, JSON.stringify(v)),
        remove: (k) => mem.delete(k),
      }),
      commands: { register: (c) => (app.cmds[c.id] = c) },
      ui: { toast: (t) => app.toasts.push(t), button: () => element("button"), dialog: (d) => ((app.dialog = d), { close() {} }) },
    },
  });
  await settle();
  app.at = async (iso) => {
    now = new Date(iso).getTime();
    for (const fn of [...app.timers.values()]) fn();
    await settle();
  };
  app.set = async (time) => {
    app.inputs = [];
    app.cmds["alarm-clock.set"].run();
    app.inputs[0].value = time;
    app.inputs[1].value = "spotify:playlist:abc";
    app.dialog.buttons[1].onClick(() => {});
    await settle();
  };
  return app;
}

// Rings once a day, also after a restart inside the late window.
now = new Date("2026-06-01T07:00:00").getTime();
let app = await boot();
await app.set("07:30");
await app.at("2026-06-01T07:29:59");
assert.equal(app.plays, 0);
app = await boot(app.mem); // Spotify restarted before the alarm
await app.at("2026-06-01T07:31:00");
assert.equal(app.plays, 1);
assert.equal(app.volume, 0);
app = await boot(app.mem); // and again mid-ramp
assert.equal(app.volume, 0.8);
await app.at("2026-06-01T07:32:00");
assert.equal(app.plays, 0);
await app.at("2026-06-02T09:00:00"); // PC woke too late
assert.equal(app.plays, 0);
await app.at("2026-06-03T07:30:05");
assert.equal(app.plays, 1);

// Stop mid-ramp restores the volume; after a snooze, Stop cancels the snooze.
await app.at("2026-06-03T07:30:35");
assert.equal(app.volume, 0.4);
app.cmds["alarm-clock.snooze"].run();
await settle();
assert.equal(app.volume, 0.8);
app.cmds["alarm-clock.stop"].run();
assert.equal(app.toasts.at(-1), "Snooze cancelled");
await app.at("2026-06-03T07:40:00");
assert.equal(app.plays, 1);

// Every way out clears rampTarget (volume-per-track.js stands down while it exists), Stop during the first volume change too.
now = new Date("2026-06-04T07:30:10").getTime();
for (const fn of [...app.timers.values()]) fn();
while (!app.mem.has("rampTarget")) await Promise.resolve();
app.cmds["alarm-clock.stop"].run();
await settle();
assert.equal(app.plays, 1);
assert.equal(app.volume, 0.8);
assert.ok(!app.mem.has("rampTarget"));
await app.at("2026-06-05T07:30:10");
assert.ok(app.mem.has("rampTarget"));
await app.at("2026-06-05T07:31:20"); // ramp finished
assert.equal(app.volume, 0.8);
assert.ok(!app.mem.has("rampTarget"));

// 23:59, first checked after midnight: rings once. Setting it just after midnight does not ring at once.
now = new Date("2026-06-01T20:00:00").getTime();
app = await boot();
await app.set("23:59");
await app.at("2026-06-02T00:00:30");
assert.equal(app.plays, 1);
await app.at("2026-06-02T00:01:00");
assert.equal(app.plays, 1);
await app.at("2026-06-02T23:59:10");
assert.equal(app.plays, 2);
now = new Date("2026-06-01T00:01:00").getTime();
app = await boot();
await app.set("23:59");
await app.at("2026-06-01T00:01:15");
assert.equal(app.plays, 0);
await app.at("2026-06-01T23:59:10");
assert.equal(app.plays, 1);

// Clock changes: 01:30 happens twice on 1 Nov 2026, 02:30 not at all on 8 Mar 2026. Both ring once.
now = new Date("2026-10-31T12:00:00").getTime();
app = await boot();
await app.set("01:30");
await app.at("2026-11-01T05:30:10Z");
await app.at("2026-11-01T06:30:10Z");
assert.equal(app.plays, 1);
now = new Date("2026-03-07T12:00:00").getTime();
app = await boot();
await app.set("02:30");
await app.at("2026-03-08T07:30:10Z"); // 03:30 EDT
await app.at("2026-03-08T07:31:10Z");
assert.equal(app.plays, 1);

console.log("alarm-clock: ok");
