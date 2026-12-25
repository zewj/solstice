// node plugins/resume-position.test.mjs: when to ask, and never seeking a track that took over meanwhile.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const warnings = [];
let onChange;
let sample;
let state;
let dialog;
let positions = { "spotify:episode:a": 1_200_000 };
const seeks = [];
const marks = {};
vm.runInNewContext(readFileSync(new URL("./resume-position.js", import.meta.url), "utf8"), {
  console: { warn: (...a) => warnings.push(a) },
  setInterval: (fn) => ((sample = fn), 1),
  clearInterval: () => (sample = null),
  solstice: {
    ready: Promise.resolve(),
    storage: (ns) => ({ get: () => structuredClone(ns === "skip-intros" ? marks : positions), set: (k, v) => (positions = v) }),
    player: { onChange: (fn) => (onChange = fn), state: () => state, seek: (ms) => seeks.push(ms) },
    ui: { dialog: (d) => ((dialog = d), { el: { addEventListener() {} }, close() {} }) },
  },
});
await new Promise((r) => setImmediate(r));
const at = (id, ms) => ({ item: { uri: `spotify:episode:${id}`, duration: { milliseconds: 3_600_000 } }, positionAsOfTimestamp: ms, isPaused: true });
const play = (s) => onChange((state = s));
const resume = () => dialog.buttons[1].onClick(() => {});

play(at("a", 0));
state = at("b", 0); // skipped; the 500 ms poll has not reported it yet
resume();
assert.deepEqual(seeks, []);
state = at("a", 0);
resume();
assert.deepEqual(seeks, [1_200_000]);

// Reopened at the saved spot: no question, saving goes on.
play(at("b", 0));
dialog = null;
play(at("a", 1_203_000));
assert.equal(dialog, null);
state = at("a", 1_300_000);
sample();
assert.equal(positions["spotify:episode:a"], 1_300_000);

// Nothing playing: saved spots stay, no warning every 5 s.
state = null;
sample();
assert.equal(positions["spotify:episode:a"], 1_300_000);

// In the last 30 s the track counts as finished.
state = at("a", 3_580_000);
sample();
assert.equal("spotify:episode:a" in positions, false);

// Just before an outro marked in skip-intros counts as finished too; well past it does not.
marks["spotify:episode:a"] = { outro: 660_000 };
for (const [ms, saved] of [[600_000, 600_000], [655_000, undefined], [660_400, undefined], [700_000, 700_000]]) {
  state = at("a", ms);
  sample();
  assert.equal(positions["spotify:episode:a"], saved);
}
assert.deepEqual(warnings, []);

console.log("resume-position: ok");
