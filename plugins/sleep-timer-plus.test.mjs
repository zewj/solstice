// node plugins/sleep-timer-plus.test.mjs: runs sleep-timer-plus.js against a fake solstice with a fake clock.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const src = readFileSync(new URL("./sleep-timer-plus.js", import.meta.url), "utf8");
const settle = () => new Promise((r) => setImmediate(r));
const DUR = 200_000;

async function boot(mem = new Map()) {
  const app = { mem, now: 1_000_000, pauses: 0, volume: 0.8, cmds: {}, timers: new Map(), state: null };
  let id = 0;
  let input;
  let dialog;
  vm.runInNewContext(src, {
    console,
    Date: { now: () => app.now },
    setInterval: (fn, ms) => (app.timers.set(++id, { fn, ms, due: app.now + ms }), id),
    clearInterval: (i) => app.timers.delete(i),
    document: { createElement: () => (input = { style: {}, setAttribute() {}, select() {}, focus() {} }) },
    solstice: {
      ready: Promise.resolve(),
      playback: { getVolume: async () => app.volume, setVolume: async (v) => void (app.volume = v) },
      player: { state: () => app.state, pause: async () => void app.pauses++, onChange() {} },
      storage: () => ({
        get: (k, d) => (mem.has(k) ? JSON.parse(mem.get(k)) : d),
        set: (k, v) => mem.set(k, JSON.stringify(v)),
        remove: (k) => mem.delete(k),
      }),
      commands: { register: (c) => (app.cmds[c.id.split(".")[1]] = c.run) },
      ui: { toast() {}, dialog: (d) => ((dialog = d), { el: { close() {} } }) },
    },
  });
  await settle();
  app.run = async (ms) => {
    const end = app.now + ms;
    while (app.now < end) {
      app.now = Math.min(end, ...[...app.timers.values()].map((t) => t.due));
      for (const t of [...app.timers.values()]) if (t.due <= app.now) (t.due += t.ms), t.fn();
      await settle();
    }
  };
  app.start = async (cmd, n) => {
    app.cmds[cmd]();
    if (n) (input.value = n), dialog.buttons[1].onClick(() => {});
    await settle();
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
await settle();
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

console.log("sleep-timer-plus: ok");
