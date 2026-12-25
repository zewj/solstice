// node plugins/sleep-timer-plus.test.mjs: runs sleep-timer-plus.js against a fake solstice with a fake clock.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const src = readFileSync(new URL("./sleep-timer-plus.js", import.meta.url), "utf8");
const alarmSrc = readFileSync(new URL("./alarm-clock.js", import.meta.url), "utf8");
const settle = () => new Promise((r) => setImmediate(r));
const settled = async () => { for (let i = 0; i < 5; i++) await settle(); };
const DUR = 200_000;

async function boot(mem = new Map()) {
  const app = { mem, now: 1_020_000, pauses: 0, volume: 0.8, cmds: {}, timers: new Map(), state: null };
  let id = 0;
  let input;
  let dialog;
  const ctx = vm.createContext({
    console,
    window: new EventTarget(),
    CustomEvent,
    Date: class extends Date {
      constructor(...a) {
        super(...(a.length ? a : [app.now]));
      }
      static now() {
        return app.now;
      }
    },
    setInterval: (fn, ms) => (app.timers.set(++id, { fn, ms, due: app.now + ms }), id),
    clearInterval: (i) => app.timers.delete(i),
    document: { createElement: () => (input = { style: {}, setAttribute() {}, select() {}, focus() {} }) },
    solstice: {
      ready: Promise.resolve(),
      // setVolume lands a little later: a read straight after it still returns the old volume.
      playback: { getVolume: async () => app.volume, setVolume: (v) => settle().then(() => void (app.volume = v)) },
      player: { state: () => app.state, pause: async () => void app.pauses++, play: async () => app.track("alarm", { album: "Z" }) },
      storage: (ns) => ({
        get: (k, d) => (mem.has(`${ns}.${k}`) ? JSON.parse(mem.get(`${ns}.${k}`)) : d),
        set: (k, v) => mem.set(`${ns}.${k}`, JSON.stringify(v)),
        remove: (k) => mem.delete(`${ns}.${k}`),
      }),
      commands: { register: (c) => (app.cmds[c.id.split(".")[1]] = c.run) },
      ui: { toast() {}, dialog: (d) => ((dialog = d), { el: { close() {} }, close() {} }) },
    },
  });
  vm.runInContext(src, ctx);
  await settled();
  // The real Alarm clock next to it, due at the minute `ms` from now.
  app.alarmIn = async (ms) => {
    const at = new Date(app.now + ms);
    const time = [at.getHours(), at.getMinutes()].map((n) => String(n).padStart(2, "0")).join(":");
    mem.set("alarm-clock.config", JSON.stringify({ time, uri: "spotify:playlist:z" }));
    vm.runInContext(alarmSrc, ctx);
    await settled();
  };
  app.run = async (ms) => {
    const end = app.now + ms;
    while (app.now < end) {
      app.now = Math.min(end, ...[...app.timers.values()].map((t) => t.due));
      for (const t of [...app.timers.values()]) if (t.due <= app.now) (t.due += t.ms), t.fn();
      await settled();
    }
  };
  app.start = async (cmd, n) => {
    app.cmds[cmd]();
    if (n) (input.value = n), dialog.buttons[1].onClick(() => {});
    await settled();
  };
  // Track `t` starts now at `pos`.
  app.track = (t, { pos = 0, album = "A", ...item } = {}) =>
    (app.state = {
      item: { uri: `spotify:track:${t}`, album: { uri: album }, duration: { milliseconds: DUR }, ...item },
      isPaused: false,
      positionAsOfTimestamp: pos,
      timestamp: app.now,
      speed: 1,
    });
  app.play = async (t, item) => (app.track(t, item), app.run(DUR));
  return app;
}

// Songs: this one counts, ads don't, and a timer set before anything plays counts the first song too.
let app = await boot();
app.track(1);
await app.start("songs", 2);
await app.run(DUR);
app.track("ad", { type: "ad" });
await app.run(20_000);
await app.play(2);
assert.equal(app.pauses, 0);
app.track(3);
await app.run(1000);
assert.equal(app.pauses, 1);
assert.equal(app.timers.size, 0);
app = await boot();
await app.start("songs", 1);
await app.play(1);
assert.equal(app.pauses, 0);

// Songs with repeat-one: each time round counts, seeking back early in the song doesn't.
app = await boot();
app.track(1);
await app.start("songs", 2);
await app.run(100_000);
await app.play(1, { pos: 0 });
assert.equal(app.pauses, 0);
app.track(1);
await app.run(DUR);
assert.equal(app.pauses, 0);
app.track(1);
await app.run(1000);
assert.equal(app.pauses, 1);

// Album: stops at another album, and on repeat when it comes round; going back a track doesn't stop it.
app = await boot();
app.track(1);
await app.start("album");
await app.play(1);
await app.play(2);
assert.equal(app.pauses, 0);
app.track(9, { album: "B" });
await app.run(1000);
assert.equal(app.pauses, 1);
app = await boot();
app.track(1);
await app.start("album");
await app.run(DUR);
app.track(2);
await app.run(50_000);
app.track(1);
await app.run(DUR);
await app.play(3);
assert.equal(app.pauses, 0);
app.track(1);
await app.run(1000);
assert.equal(app.pauses, 1);

// Minutes: cancelling, finishing or reloading mid-fade all bring the volume back.
app = await boot();
await app.start("minutes", 2);
await app.run(90_000);
assert.ok(app.volume < 0.45);
app.cmds.cancel();
await settled();
assert.equal(app.volume, 0.8);
assert.equal(app.pauses, 0);
await app.start("minutes", 1);
await app.run(61_000);
assert.equal(app.pauses, 1);
assert.equal(app.volume, 0.8);
await app.start("minutes", 1);
await app.run(50_000);
assert.ok(app.volume < 0.2);
app = await boot(app.mem);
assert.equal(app.volume, 0.8);
assert.ok(!app.mem.has("sleep-timer-plus.restoreVolume"));

// Auto-skipped tracks don't count as songs, short ones that play out do, and so does a song nearly over at the start.
app = await boot();
app.track(1, { pos: DUR - 2000 });
await app.start("songs", 3);
await app.run(2000);
for (const t of [2, 3]) app.track(t), await app.run(1500);
app.track(4, { duration: { milliseconds: 4000 } });
await app.run(4000);
await app.play(5);
assert.equal(app.pauses, 0);
app.track(6);
await app.run(1000);
assert.equal(app.pauses, 1);

// An alarm ends an old timer instead of being paused by it.
for (const [cmd, n] of [["album"], ["songs", 1]]) {
  app = await boot();
  app.track(1);
  await app.start(cmd, n);
  await app.run(10_000);
  app.state.isPaused = true;
  await app.alarmIn(110_000);
  await app.run(200_000);
  assert.equal(app.state.item.uri, "spotify:track:alarm");
  assert.equal(app.pauses, 0);
}
// Mid-fade too: the alarm rises to the volume from before the fade.
app = await boot();
await app.alarmIn(120_000);
await app.run(30_000);
await app.start("minutes", 2);
await app.run(89_500);
assert.ok(app.volume < 0.8);
await app.run(20_000);
assert.equal(app.mem.get("alarm-clock.rampTarget"), "0.8");
assert.ok(!app.mem.has("sleep-timer-plus.restoreVolume"));
await app.run(120_000);
assert.equal(app.volume, 0.8);
assert.equal(app.pauses, 0);
assert.ok(!app.mem.has("alarm-clock.rampTarget"));

console.log("sleep-timer-plus: ok");
