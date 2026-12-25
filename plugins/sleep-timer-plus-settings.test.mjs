// node plugins/sleep-timer-plus-settings.test.mjs: the fade length on the Solstice page, with a fake clock.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const src = readFileSync(new URL("./sleep-timer-plus.js", import.meta.url), "utf8");
const settled = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };

async function boot(stored = {}) {
  const app = { now: 1_000_000, volume: 0.8, pauses: 0, mem: { ...stored }, cmds: {} };
  let tick, input, dialog;
  vm.runInNewContext(src, {
    console,
    window: new EventTarget(),
    Date: { now: () => app.now },
    setInterval: (fn) => ((tick = fn), 1),
    clearInterval: () => (tick = null),
    document: { createElement: () => (input = { style: {}, setAttribute() {}, select() {}, focus() {} }) },
    solstice: {
      ready: Promise.resolve(),
      playback: { getVolume: async () => app.volume, setVolume: async (v) => void (app.volume = v) },
      player: { state: () => null, pause: async () => void app.pauses++ },
      storage: () => ({ get: (k, d) => app.mem[k] ?? d, set: (k, v) => (app.mem[k] = v), remove: (k) => delete app.mem[k] }),
      commands: { register: (c) => (app.cmds[c.id.split(".")[1]] = c.run) },
      ui: { toast() {}, dialog: (d) => ((dialog = d), { el: { close() {} } }) },
      settings: { register: (s) => ((app.section = s), { refresh() {} }) },
    },
  });
  await settled();
  app.field = app.section.fields[0];
  app.start = async (min) => {
    app.cmds.minutes();
    input.value = min;
    dialog.buttons[1].onClick(() => {});
    await settled();
  };
  app.at = async (ms) => ((app.now += ms), tick?.(), await settled());
  return app;
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

// Untouched: 60 s, as before. An unusable stored value reads as the default.
let app = await boot();
assert.equal(app.section.file, "sleep-timer-plus.js");
assert.equal(app.field.get(), 60);
assert.equal((await boot({ fadeSec: "x" })).field.get(), 60);
assert.equal((await boot({ fadeSec: 20 })).field.get(), 20);

for (const bad of [-1, 121, 1.5, NaN]) assert.throws(() => app.field.set(bad), /whole number from 0 to 120/);
assert.deepEqual(app.mem, {});

// A new length counts for the next timer; changing it mid-fade leaves the running one alone.
app.field.set(20);
assert.equal(app.field.get(), 20);
await app.start(1);
await app.at(39_000);
assert.equal(app.volume, 0.8);
await app.at(11_000);
near(app.volume, 0.4);
app.field.set(100);
await app.at(5_000);
near(app.volume, 0.2);
await app.at(5_000);
assert.equal(app.pauses, 1);
assert.equal(app.volume, 0.8);

// A fade longer than the timer starts at full volume instead of jumping down.
app.field.set(120);
await app.start(1);
await app.at(1_000);
near(app.volume, (0.8 * 59) / 60);
await app.at(59_000);
assert.equal(app.volume, 0.8);

// 0: no fade, just the pause.
app.field.set(0);
await app.start(1);
await app.at(59_999);
assert.equal(app.volume, 0.8);
await app.at(1);
assert.equal(app.pauses, 3);
assert.equal(app.volume, 0.8);

console.log("sleep-timer-plus-settings: ok");
