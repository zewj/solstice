// node plugins/vim-keys.test.mjs: which keys are taken, where, and how "g g" is timed, with stub rows.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

let now = 1_000_000;
let marked = null;
let overlay = null; // what the open-dialog lookup finds
let plays = 0;
let keydown;
const document = {
  activeElement: null,
  head: { appendChild() {} },
  createElement: () => ({}),
  addEventListener: (t, fn) => (keydown = fn),
  querySelector: (s) => (s === "main" ? { querySelectorAll: () => rows } : s === "[data-solstice-vim]" ? marked : s.startsWith("dialog[open]") ? overlay : null),
};
const node = (extra) => ({ tagName: "DIV", closest: () => null, ...extra });
const row = (i) => {
  const r = node({
    i,
    offsetParent: {},
    contains: (n) => n === r || n?.parent === r,
    querySelector: (s) => (s.startsWith("button") ? { click: () => plays++ } : null),
    setAttribute: () => (marked = r),
    removeAttribute: () => (marked = null),
    hasAttribute: () => true,
    focus: () => (document.activeElement = r),
    scrollIntoView() {},
  });
  return r;
};
const rows = [0, 1, 2, 3].map(row);
const ctx = {
  console,
  document,
  Date: { now: () => now },
  setTimeout() {},
  solstice: { ready: Promise.resolve(), storage: () => ({ get: () => true, set() {} }), commands: { register() {} }, ui: { toast() {} } },
};
vm.runInNewContext(readFileSync(new URL("./vim-keys.js", import.meta.url), "utf8"), ctx);
await new Promise((r) => setImmediate(r));

function press(key, extra = {}) {
  let taken = false;
  keydown({ key, code: "", target: node(), preventDefault: () => (taken = true), stopPropagation() {}, ...extra });
  return taken;
}
const at = () => marked?.i;

press("j");
press("j");
assert.equal(at(), 1);
press("G");
assert.equal(at(), 3);
press("g");
now += 700;
press("g");
assert.equal(at(), 3, "too slow for g g");
now += 100;
press("g");
assert.equal(at(), 0, "g g");
press("j");
press("j");
press("g");
press("j");
press("g");
assert.equal(at(), 3, "g j g is not g g");
press("л", { code: "KeyK" });
assert.equal(at(), 2, "Cyrillic layout, key position K");
press("П", { code: "KeyG", shiftKey: true });
assert.equal(at(), 3, "Cyrillic layout, Shift+G");
assert.equal(press("t", { code: "KeyK" }), false, "Dvorak: the letter wins over the position");

for (const mod of ["ctrlKey", "altKey", "metaKey"]) assert.equal(press("k", { [mod]: true }), false, mod);
assert.equal(press("k", { target: node({ tagName: "INPUT" }) }), false, "text field");
press("G");
assert.equal(press("k", { target: node({ tagName: "INPUT", type: "checkbox" }) }), true, "a ticked Bulk actions box");
assert.equal(at(), 2);
press("j");
assert.equal(press("k", { target: node({ isContentEditable: true }) }), false, "contenteditable");
assert.equal(press("k", { target: node({ closest: () => ({}) }) }), false, "inside a menu");
overlay = {};
assert.equal(press("k"), false, "dialog open");
overlay = null;

assert.equal(press("Enter"), true);
assert.equal(plays, 1);
assert.equal(press("Enter", { repeat: true }), false);
document.activeElement = node({ parent: rows[3], closest: () => ({}) });
assert.equal(press("Enter"), false, "Enter on a button inside the row is left alone");
assert.equal(plays, 1);
console.log("vim-keys ok");
