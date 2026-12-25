// node plugins/queue-shuffle-in-place.test.mjs: no track may be lost or doubled, whatever fails.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

let queued, cmd, playing, readsFail, onRemove, addFails, uid;
const toasts = [];
vm.runInNewContext(readFileSync(new URL("./queue-shuffle-in-place.js", import.meta.url), "utf8"), {
  console: { warn() {} },
  setTimeout: (fn) => setImmediate(fn),
  solstice: {
    ready: Promise.resolve(),
    commands: { register: (c) => (cmd = c) },
    ui: { toast: (t) => toasts.push(t) },
    player: {
      state: () => ({ item: playing }),
      api: {
        getQueue: async () => {
          if (readsFail > 0) {
            readsFail--;
            throw new Error("offline");
          }
          return { queued: [...queued] };
        },
        removeFromQueue: async (x) => {
          onRemove?.();
          const ids = new Set(x.map((i) => i.uid));
          queued = queued.filter((i) => !ids.has(i.uid));
        },
        addToQueue: async (x) => {
          const mode = addFails.shift();
          if (mode === "lost") throw new Error("offline");
          queued.push(...x.map(({ uri }) => ({ uri, uid: `new${uid++}` })));
          if (mode === "landed") throw new Error("timeout");
        },
      },
    },
  },
});
await new Promise((r) => setImmediate(r));
const reset = () => {
  queued = ["a", "b", "b", "c"].map((uri, n) => ({ uri, uid: `u${n}` }));
  playing = { uri: "z", uid: "z" };
  readsFail = uid = 0;
  onRemove = null;
  addFails = [];
};
const uris = () => queued.map((i) => i.uri).sort().join("");

reset();
await cmd.run();
assert.equal(uris(), "abbc");

// Track change: "a" starts playing between the read and the removal.
reset();
onRemove = () => (playing = queued.shift());
await cmd.run();
assert.equal(uris(), "bbc");

// Run twice at once.
reset();
await Promise.all([cmd.run(), cmd.run()]);
assert.equal(uris(), "abbc");

// The add fails without effect, or reports failure after it landed.
for (const mode of ["lost", "landed"]) {
  reset();
  addFails = [mode];
  await cmd.run();
  assert.equal(uris(), "abbc", mode);
}

// Every poll after the removal fails, then reads work again.
reset();
onRemove = () => (readsFail = 25);
await cmd.run();
assert.equal(uris(), "abbc");
console.log("queue-shuffle-in-place ok");
