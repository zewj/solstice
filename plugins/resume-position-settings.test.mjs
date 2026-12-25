// node plugins/resume-position-settings.test.mjs: the length limit and the forget button on the Solstice page.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const src = readFileSync(new URL("./resume-position.js", import.meta.url), "utf8");

async function boot(stored = {}) {
  const app = { mem: { ...stored }, asked: 0, sure: false };
  vm.runInNewContext(src, {
    console,
    setInterval: () => 1,
    clearInterval() {},
    solstice: {
      ready: Promise.resolve(),
      storage: (ns) => ({
        get: (k, d) => (ns === "resume-position" ? structuredClone(app.mem[k]) : undefined) ?? d,
        set: (k, v) => (app.mem[k] = v),
        remove: (k) => delete app.mem[k],
      }),
      player: { onChange: (fn) => (app.play = fn), state: () => null, seek() {} },
      ui: { dialog: () => (app.asked++, { el: { addEventListener() {} }, close() {} }), confirm: async () => app.sure },
      settings: { register: (s) => ((app.section = s), { refresh() {} }) },
    },
  });
  await new Promise((r) => setImmediate(r));
  [app.long, app.forget] = app.section.fields;
  return app;
}
const track = (id, min) => ({ item: { uri: `spotify:track:${id}`, duration: { milliseconds: min * 60_000 } }, positionAsOfTimestamp: 0, isPaused: true });
const positions = { "spotify:track:a": 120_000, "spotify:track:b": 120_000 };

const app = await boot({ positions });
assert.equal(app.section.file, "resume-position.js");
assert.equal(app.long.get(), 10);
assert.equal((await boot({ longMin: "x" })).long.get(), 10);
assert.equal((await boot({ longMin: 45 })).long.get(), 45);

for (const bad of [0, 121, 2.5, NaN]) assert.throws(() => app.long.set(bad), /whole number from 1 to 120/);
assert.equal("longMin" in app.mem, false);

// The limit counts from the next track on.
app.play(track("a", 8));
assert.equal(app.asked, 0);
app.long.set(5);
assert.equal(app.long.get(), 5);
app.play(track("b", 8));
assert.equal(app.asked, 1);

// Forgetting asks first and keeps the limit.
assert.equal(await app.forget.run(), "");
assert.deepEqual(app.mem.positions, positions);
app.sure = true;
assert.equal(await app.forget.run(), "Forgotten.");
assert.deepEqual(app.mem, { longMin: 5 });
app.play(track("a", 8));
assert.equal(app.asked, 1);

console.log("resume-position-settings: ok");
