// node plugins/profile-switcher.test.mjs: deletes profiles against a fake solstice.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const cmds = {};
let all = { gym: ["a.js"], work: ["b.js"] };
let dialog;
let answer;
const ctx = {
  console,
  solstice: {
    ready: Promise.resolve(),
    storage: () => ({ get: () => all, set: (_, v) => (all = JSON.parse(JSON.stringify(v))) }),
    commands: { register: (c) => (cmds[c.id] = c) },
    ui: { toast() {}, confirm: async () => answer, dialog: (d) => ((dialog = d), { el: { lastChild: { style: {} } } }) },
  },
};
vm.runInNewContext(readFileSync(new URL("./profile-switcher.js", import.meta.url), "utf8"), ctx);
await new Promise((r) => setImmediate(r));

const del = async (name, ok) => {
  answer = ok;
  cmds["profiles.delete"].run();
  dialog.buttons.find((b) => b.label === name).onClick(() => {});
  await new Promise((r) => setImmediate(r));
};
await del("gym", false);
assert.deepEqual(Object.keys(all), ["gym", "work"], "declined: kept");
await del("gym", true);
assert.deepEqual(all, { work: ["b.js"] });

console.log("profile-switcher.test: ok");
