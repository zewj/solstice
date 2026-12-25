// node plugins/new-release-tracker-settings.test.mjs: the "Days to look back" setting and the feed dialog share one value.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const mem = new Map([["days", "45"]]); // stored by an older version
let section;
let refreshed = 0;
let dlg;
const commands = {};
const el = () => {
  const e = { style: {}, children: [], append(...c) { e.children.push(...c); }, replaceChildren(...c) { e.children = c; }, setAttribute() {}, addEventListener() {} };
  return e;
};
const ctx = {
  console: { ...console, warn() {} },
  document: { createElement: el },
  solstice: {
    ready: Promise.resolve(),
    storage: () => ({ get: (k, d) => (mem.has(k) ? JSON.parse(mem.get(k)) : d), set: (k, v) => mem.set(k, JSON.stringify(v)) }),
    settings: { register: (s) => ((section = s), { refresh: () => refreshed++ }) },
    commands: { register: (c) => (commands[c.id] = c) },
    ui: { toast() {}, button: el, dialog: (o) => ((dlg = o), { el: el(), close() {} }) },
    library: { getContentsPrimaryFilterId: () => "f", getContents: async () => ({ items: [], totalLength: 0 }) },
  },
};
vm.runInNewContext(readFileSync(new URL("./new-release-tracker.js", import.meta.url), "utf8"), ctx);
const tick = () => new Promise((r) => setTimeout(r, 10));
await tick();

const [days] = section.fields;
const open = async () => {
  commands["new-release-tracker.show"].run();
  await tick();
  return dlg.body.children[0].children[1]; // the dialog's number input
};
assert.equal(section.file, "new-release-tracker.js");
assert.equal(days.get(), 45);

days.set(7);
assert.equal(days.get(), 7);
assert.equal((await open()).value, 7, "the feed opens with the new range");

for (const bad of [0, 366, 2.5, NaN]) assert.throws(() => days.set(bad), /whole number of days from 1 to 365/);
assert.equal(days.get(), 7);

const input = await open();
input.value = "90";
refreshed = 0;
dlg.buttons.find((b) => b.primary).onClick();
await tick();
assert.equal(days.get(), 90, "the dialog changes the same value");
assert.equal(refreshed, 1);

mem.clear();
assert.equal(days.get(), 30);
console.log("new-release-tracker settings ok");
