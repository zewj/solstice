// node plugins/play-counts-settings.test.mjs: the badge switch on the Solstice page.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const cmds = {};
const stored = { "play-counts": { badge: true }, history: { plays: [{ uri: "t:1", artistUris: ["a:1"], albumUri: "al:1" }] } }; // saved by an earlier version
let section, shown, full = false, refreshed = 0;
const ctx = {
  console,
  window: { addEventListener() {} },
  document: {
    createElement: () => ({ style: {} }),
    getElementById: () => shown && { remove: () => (shown = null) },
    querySelector: () => ({ append: (b) => (shown = b) }),
  },
  solstice: {
    ready: Promise.resolve(),
    storage: (ns) => ({
      get: (k, d) => stored[ns]?.[k] ?? d,
      set(k, v) {
        if (full) throw new Error("storage is full");
        stored[ns][k] = v;
      },
    }),
    commands: { register: (c) => (cmds[c.id] = c) },
    settings: { register: (s) => ((section = s), { refresh: () => refreshed++ }) },
    player: { onChange() {}, state: () => ({ item: { uri: "t:1", artists: [{ uri: "a:1" }], album: { uri: "al:1" } } }) },
    ui: { toast() {} },
  },
};
vm.runInNewContext(readFileSync(new URL("./play-counts.js", import.meta.url), "utf8"), ctx);
await new Promise((r) => setImmediate(r));

const [field] = section.fields;
assert.equal(section.file, "play-counts.js");
assert.ok(section.hideCommands.every((id) => cmds[id]), "hidden commands stay registered");
assert.equal(field.get(), true, "earlier stored value is read");

field.set(false);
assert.equal(field.get(), false);
assert.equal(stored["play-counts"].badge, false, "same key and format");
field.set(true);
await new Promise((r) => setImmediate(r)); // the first badge reads the history
assert.equal(shown.textContent, "1 play");
field.set(false);
assert.equal(shown, null, "badge goes at once");

cmds["play-counts.badge"].run();
assert.equal(field.get(), true);
assert.ok(shown);
assert.equal(refreshed, 1, "the command updates the page");

full = true;
assert.throws(() => field.set(false), /full/);
assert.equal(field.get(), true);
assert.ok(shown);
console.log("play-counts-settings.test: ok");
