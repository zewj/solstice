// node plugins/tag-system-settings.test.mjs: the tag list on the Solstice page.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

class El {
  children = [];
  style = {};
  attrs = {};
  append(...c) {
    this.children.push(...c);
  }
  replaceChildren(...c) {
    this.children = c;
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
  }
  addEventListener() {}
  querySelector() {
    return this.children.filter((c) => c.click).at(-1) ?? null;
  }
  focus() {
    focused = this;
  }
}
const cmds = {};
const toasts = [];
const queued = [];
const T = (n) => `spotify:track:${n}`;
let raw = JSON.stringify({ gym: { [T(1)]: "One", [T(2)]: "Two" }, broken: null, list: [], constructor: { [T(1)]: "One" } });
let section, focused, dialog, answer, typed, full = false;
let meanwhile = () => {};
const ctx = {
  console: { ...console, warn() {} },
  document: { createElement: () => new El() },
  solstice: {
    ready: Promise.resolve(),
    storage: () => ({
      get: () => JSON.parse(raw),
      set(_, v) {
        if (full) throw new Error("full");
        raw = JSON.stringify(v);
      },
    }),
    commands: { register: (c) => (cmds[c.id] = c) },
    settings: { register: (s) => ((section = s), { refresh() {} }) },
    player: { state: () => ({ item: { uri: T(3), name: "Three" } }), queue: async (...u) => void queued.push(...u) },
    ui: {
      toast: (t) => toasts.push(t),
      button: (text, _, click) => Object.assign(new El(), { textContent: text, click }),
      confirm: async () => (meanwhile(), answer),
      dialog(d) {
        dialog = d;
        if (typed != null) {
          d.body.children[0].children[1].value = typed;
          d.buttons[1].onClick(() => {});
        }
        return { el: new El() };
      },
    },
  },
};
vm.runInNewContext(readFileSync(new URL("./tag-system.js", import.meta.url), "utf8"), ctx);
await new Promise((r) => setImmediate(r));

assert.equal(section.file, "tag-system.js");
assert.ok(section.hideCommands.every((id) => cmds[id]), "hidden commands stay registered");
const box = new El();
const cleanup = section.render(box);
const rows = () => box.children[0].children;
const names = () => rows().map((r) => r.children[0]?.textContent ?? r.textContent);
const click = (row, text) => rows()[row].children.find((c) => c.textContent === text).click();
assert.deepEqual(names(), ["#constructor (1)", "#gym (2)"], "damaged entries are skipped");
assert.equal(rows()[1].children[3].attrs["aria-label"], "Delete #gym");
assert.equal(focused, undefined, "drawing takes no focus");

await click(1, "Show");
assert.equal(dialog.title, "#gym");
await click(1, "Queue");
assert.deepEqual(queued, [T(1), T(2)]);

typed = "#new";
await cmds["tag-system.tag"].run();
assert.deepEqual(names(), ["#constructor (1)", "#gym (2)", "#new (1)"], "tagging updates the open page");

answer = false;
await click(1, "Delete");
assert.equal(rows().length, 3, "cancel keeps the tag");

answer = true;
full = true;
await click(1, "Delete");
assert.ok(JSON.parse(raw).gym, "a failed save keeps the tag");
assert.match(toasts.at(-1), /couldn't save/);
full = false;

meanwhile = () => (raw = JSON.stringify({ ...JSON.parse(raw), late: { [T(4)]: "Four" } }));
await click(1, "Delete");
meanwhile = () => {};
assert.deepEqual(names(), ["#constructor (1)", "#late (1)", "#new (1)"], "tags added during the question survive");
assert.equal(focused, rows()[1].children[3], "focus moves to the next row");

while (rows()[0].children.length) await click(0, "Delete");
assert.match(names()[0], /^No tags yet/);
assert.equal(focused, box.children[0]);

cleanup();
await cmds["tag-system.tag"].run();
assert.match(names()[0], /^No tags yet/, "no redraw after leaving the page");
console.log("tag-system-settings.test: ok");
