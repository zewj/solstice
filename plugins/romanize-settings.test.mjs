// node plugins/romanize-settings.test.mjs: the "Show romanized lines" switch on the plugin's page.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const data = { on: true }; // stored by an earlier version
let events = 0;
let refreshed = 0;
let section;
const commands = {};
const toasts = [];
const window = { dispatchEvent: (e) => (assert.equal(e.type, "solstice:romanize"), events++) };
const solstice = {
  ready: Promise.resolve(),
  storage: () => ({ get: (k, d) => (k in data ? data[k] : d), set: (k, v) => (data[k] = v) }),
  commands: { register: (c) => (commands[c.id] = c) },
  settings: { register: (s) => ((section = s), { refresh: () => refreshed++ }) },
  player: { state: () => null },
  ui: { toast: (t) => toasts.push(t) },
};
const document = { getElementById: () => null };
vm.runInNewContext(readFileSync(new URL("./romanize.js", import.meta.url), "utf8"), { window, document, solstice, console, Event });
await new Promise((r) => setImmediate(r));

const [field] = section.fields;
assert.equal(section.file, "romanize.js");
assert.equal(field.get(), true);
field.set(false);
assert.equal(field.get(), false);
assert.equal(data.on, false);
assert.equal(window.solsticeRomanize.on(), false);
assert.equal(events, 1, "open lyrics views are told");
field.set(true);
assert.deepEqual(toasts, [], "the switch opens nothing and shows no toast");

commands["romanize.toggle"].run();
assert.equal(field.get(), false);
assert.equal(events, 3);
assert.equal(refreshed, 1, "the page follows the command");
delete data.on;
assert.equal(field.get(), false, "off by default");
assert.deepEqual([...section.hideCommands], ["romanize.toggle"]);
console.log("romanize settings tests passed");
