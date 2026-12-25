// node plugins/loop-section.test.mjs: runs loop-section.js against a fake player and clock.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

let now = 1_000_000;
let tick = null;
const cmds = {};
const seeks = [];
const state = { item: { uri: "spotify:track:a", duration: { milliseconds: 60_000 } }, isPaused: false, positionAsOfTimestamp: 0, timestamp: now };
const seek = (ms) => Object.assign(state, { positionAsOfTimestamp: ms, timestamp: now });

const ctx = vm.createContext({
  console,
  Date: { now: () => now },
  setInterval: (fn) => ((tick = fn), 1),
  clearInterval: () => (tick = null),
  solstice: {
    ready: Promise.resolve(),
    player: { state: () => state, seek: (ms) => (seeks.push(ms), seek(ms)) },
    commands: { register: (c) => (cmds[c.id] = c) },
    ui: { toast: () => {} },
  },
});
vm.runInContext(readFileSync(new URL("./loop-section.js", import.meta.url), "utf8"), ctx);
await new Promise((r) => setTimeout(r));
const play = (ms) => {
  for (let t = 0; t < ms; t += 250) (now += 250), tick?.();
};
const mark = (which, at) => (seek(at), cmds[`loop-section.${which}`].run());

// Loops as soon as B is set, and again when playback reaches B.
mark("a", 10_000);
assert.equal(ctx.solsticeLoopUri(), null);
mark("b", 15_000);
assert.equal(ctx.solsticeLoopUri(), "spotify:track:a");
play(250);
assert.deepEqual(seeks, [10_000]);
play(5250);
assert.deepEqual(seeks, [10_000, 10_000]);

// Scrubbing past B is left alone; back before B, the loop works again.
seek(30_000);
play(3000);
assert.equal(seeks.length, 2);
assert.equal(ctx.solsticeLoopUri(), null);
seek(14_000);
play(1500);
assert.equal(seeks.length, 3);

// From past B, B can be moved later.
seek(30_000);
play(500);
cmds["loop-section.b"].run();
play(250);
assert.equal(seeks.length, 4);

// A delayed check (background timer) is not a scrub.
now += 25_000;
tick();
assert.equal(seeks.length, 5);

// B right at the track end still loops before the track is over.
cmds["loop-section.clear"].run();
mark("a", 50_000);
mark("b", 59_990);
play(250);
seeks.length = 0;
play(9750);
assert.deepEqual(seeks, [50_000]);

// Another track clears the loop.
state.item = { ...state.item, uri: "spotify:track:b" };
play(250);
assert.equal(tick, null);
assert.equal(ctx.solsticeLoopUri(), null);
console.log("ok");
