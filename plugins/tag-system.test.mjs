// node plugins/tag-system.test.mjs: tags a track with awkward names and over damaged stored data.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const cmds = {};
let raw = JSON.stringify({ gym: { "spotify:track:1": "One · A" }, broken: null, list: [] });
let typed;
const el = () => ({ style: {}, append() {}, focus() {}, addEventListener() {} });
const ctx = {
  console,
  document: {
    createElement: () => {
      const e = el();
      Object.defineProperty(e, "value", { get: () => typed, set() {} });
      return e;
    },
  },
  solstice: {
    ready: Promise.resolve(),
    storage: () => ({ get: () => JSON.parse(raw), set: (_, v) => (raw = JSON.stringify(v)) }),
    commands: { register: (c) => (cmds[c.id] = c) },
    player: { state: () => ({ item: { uri: "spotify:track:2", name: "Two", artists: [{ name: "B" }] } }) },
    ui: { toast() {}, dialog: (d) => (d.buttons[1].onClick(() => {}), { el: el() }) },
  },
};
vm.runInNewContext(readFileSync(new URL("./tag-system.js", import.meta.url), "utf8"), ctx);
await new Promise((r) => setImmediate(r));

typed = "#gym #constructor #__proto__";
await cmds["tag-system.tag"].run();
const tags = JSON.parse(raw);
assert.deepEqual(Object.keys(tags).sort(), ["__proto__", "constructor", "gym"]);
for (const t of Object.keys(tags)) assert.equal(tags[t]["spotify:track:2"], "Two · B", t);
assert.equal(tags.gym["spotify:track:1"], "One · A", "earlier tags kept");
assert.equal(vm.runInContext('({})["spotify:track:2"]', ctx), undefined, "Object.prototype untouched");

typed = "";
await cmds["tag-system.tag"].run();
assert.deepEqual(JSON.parse(raw), { gym: { "spotify:track:1": "One · A" } });

console.log("tag-system.test: ok");
