// node plugins/smart-shuffle.test.mjs: artist spacing, and nothing lost or doubled when the queue is rewritten.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

let queued = [];
let cmd;
let uid = 0;
const toasts = [];
const track = (id, artist) => ({ uri: `spotify:track:${id}`, uid: `u${uid++}`, artists: [{ uri: artist }] });
const artists = {};
vm.runInNewContext(readFileSync(new URL("./smart-shuffle.js", import.meta.url), "utf8"), {
  console,
  setTimeout: (fn) => setImmediate(fn),
  solstice: {
    ready: Promise.resolve(),
    storage: () => ({ get: (k, d) => d, set() {} }),
    player: {
      onChange() {},
      state: () => null,
      api: {
        getQueue: async () => ({ queued: [...queued] }),
        removeFromQueue: async (gone) => void (queued = queued.filter((q) => !gone.some((g) => g.uid === q.uid))),
        addToQueue: async (add) => void queued.push(...add.map(({ uri }) => track(uri.slice(14), artists[uri]))),
      },
    },
    commands: { register: (c) => (cmd = c) },
    ui: { toast: (t) => toasts.push(t) },
  },
});
await new Promise((r) => setImmediate(r));

const fill = (spec) => {
  queued = [...spec].map((a, i) => track(i, a));
  for (const q of queued) artists[q.uri] = q.artists[0].uri;
};
const uris = () => queued.map((q) => q.uri).sort();

// Whenever an order without neighbours by one artist exists, it is found.
for (const spec of ["AAABB", "AAAABBC", "AABBCC", "AAB"]) {
  for (let n = 0; n < 200; n++) {
    fill(spec);
    const before = uris();
    await cmd.run();
    assert.deepEqual(uris(), before);
    const order = queued.map((q) => q.artists[0].uri).join("");
    assert.doesNotMatch(order, /(.)\1/, `${spec} -> ${order}`);
  }
}

// Run twice at once: nothing doubled.
fill("AABBCC");
const before = uris();
await Promise.all([cmd.run(), cmd.run()]);
assert.deepEqual(uris(), before);
assert.equal(toasts.at(-2), "Smart Shuffle: still shuffling");

console.log("smart-shuffle: ok");
