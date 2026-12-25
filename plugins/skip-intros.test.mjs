// node plugins/skip-intros.test.mjs: outro skipping, alone and together with the real loop-section.js.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

let now = 1_000_000;
let nexts = 0;
let timers = [];
const cmds = {};
const state = { item: { uri: "spotify:track:a", name: "A", duration: { milliseconds: 180_000 } }, isPaused: false, positionAsOfTimestamp: 0, timestamp: now };
const seek = (ms) => Object.assign(state, { positionAsOfTimestamp: ms, timestamp: now });
const ctx = vm.createContext({
  console,
  Date: { now: () => now },
  setInterval: (fn, ms) => (timers.push({ fn, ms }), timers.at(-1)),
  clearInterval: (t) => (timers = timers.filter((x) => x !== t)),
  solstice: {
    ready: Promise.resolve(),
    player: { state: () => state, seek, next: () => nexts++ },
    storage: () => ({ get: () => ({ "spotify:track:a": { outro: 100_000 } }), set() {} }),
    commands: { register: (c) => (cmds[c.id] = c) },
    ui: { toast: () => {} },
  },
});
const load = async (name) => {
  vm.runInContext(readFileSync(new URL(`./${name}.js`, import.meta.url), "utf8"), ctx);
  await new Promise((r) => setTimeout(r));
};
const play = (ms) => {
  for (const end = now + ms; now < end; ) {
    now += 250;
    for (const t of timers) if (now % t.ms === 0) t.fn();
  }
};

// Without loop-section: playing over the outro mark skips, once.
await load("skip-intros");
seek(95_000);
play(10_000);
assert.equal(nexts, 1);

// A loop across the mark keeps looping.
nexts = 0;
state.item = { ...state.item, uri: "spotify:track:b" };
play(1000);
state.item = { ...state.item, uri: "spotify:track:a" };
await load("loop-section");
seek(90_000);
cmds["loop-section.a"].run();
seek(111_000);
cmds["loop-section.b"].run();
play(60_000);
assert.equal(nexts, 0);

// Loop off: the mark works again.
cmds["loop-section.clear"].run();
seek(95_000);
play(10_000);
assert.equal(nexts, 1);
console.log("ok");
