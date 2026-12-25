// node plugins/decade-radio.test.mjs: search term, short-page fallback, and full storage not blocking the queue.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

let cmd, dialog;
const queued = [];
const terms = [];
const toasts = [];
const math = Object.create(Math, { random: { value: () => 0.99 } }); // always the last page, offset 150
vm.runInNewContext(readFileSync(new URL("./decade-radio.js", import.meta.url), "utf8"), {
  console: { warn() {} },
  Math: math,
  document: { createElement: () => ({ style: {}, append() { this.children = [...arguments]; } }) },
  solstice: {
    ready: Promise.resolve(),
    storage: () => ({
      get: () => ({ from: 1999, to: 1990, genre: ' "r&b" ', n: 30 }),
      set() {
        throw new Error("QuotaExceededError");
      },
    }),
    commands: { register: (c) => (cmd = c) },
    ui: { toast: (t) => toasts.push(t), dialog: (o) => (dialog = o) },
    player: { queue: async (...u) => queued.push(...u) },
    graphql: async (_n, { searchTerm, offset, limit }) => {
      terms.push([searchTerm, offset]);
      const items = Array.from({ length: Math.max(0, Math.min(limit, 40 - offset)) }, (_, i) => ({ item: { data: { uri: `spotify:track:${i}` } } }));
      return { data: { searchV2: { tracksV2: { items } } } };
    },
  },
});
await new Promise((r) => setImmediate(r));
cmd.run();
await dialog.buttons[1].onClick(() => {});
assert.deepEqual(terms, [150, 0].map((o) => ['year:1990-1999 genre:"r&b"', o]));
assert.equal(new Set(queued).size, 30);
assert.match(toasts.at(-1), /queued 30 tracks from 1990–1999/);
console.log("decade-radio tests passed");
