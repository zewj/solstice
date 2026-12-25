// node plugins/fullscreen-now-playing.test.mjs: goes fullscreen on an element Chromium accepts, and cleans up on every way out.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const timers = new Set();
let command;
let opened = null; // the dialog on the page
let focused = null;
const refused = [];

function el(tag) {
  const parts = {};
  const on = {};
  return {
    tag, style: {}, children: [], open: false,
    setAttribute() {},
    appendChild(c) { this.children.push(c); },
    querySelector: (s) => (parts[s] ??= el("div")),
    addEventListener: (t, f) => (on[t] = f),
    fire: (t) => on[t]?.(),
    focus() { focused = this; },
    showModal() { this.open = true; },
    close() { this.open = false; on.close?.(); },
    remove() { opened = null; },
    async requestFullscreen() {
      if (tag === "dialog") { // what Chromium answers
        refused.push(tag);
        throw new TypeError("Dialog elements are invalid");
      }
      document.fullscreenElement = this;
    },
  };
}
const opener = el("button");
const document = {
  fullscreenElement: null,
  activeElement: opener,
  getElementById: () => opened,
  createElement: el,
  body: { appendChild: (d) => (opened = d) },
  exitFullscreen: async () => { document.fullscreenElement = null; },
};
vm.runInNewContext(readFileSync(new URL("./fullscreen-now-playing.js", import.meta.url), "utf8"), {
  console, document, Date,
  setInterval: (fn) => { timers.add(fn); return fn; },
  clearInterval: (fn) => timers.delete(fn),
  solstice: {
    ready: Promise.resolve(),
    commands: { register: (c) => (command = c) },
    ui: { button: (_l, _p, onClick) => Object.assign(el("button"), { onClick }) },
    player: { state: () => null },
  },
});
await new Promise((r) => setImmediate(r));

const assertClosed = () => {
  assert.equal(opened, null);
  assert.equal(document.fullscreenElement, null);
  assert.equal(timers.size, 0);
  assert.equal(focused, opener);
};

command.run();
const d = opened;
const np = d.querySelector(".np");
assert.deepEqual(refused, []);
assert.equal(document.fullscreenElement, np);
const button = np.children[0]; // inside the fullscreen element, or it would be covered
assert.equal(focused, button);
d.fire("fullscreenchange"); // entering must not close it
assert.equal(opened, d);
command.run(); // a second run does not stack another
assert.equal(opened, d);
assert.equal(timers.size, 1);
button.onClick();
assertClosed();

// Esc: the browser leaves fullscreen first, and the overlay follows.
command.run();
document.fullscreenElement = null;
opened.fire("fullscreenchange");
assertClosed();

console.log("fullscreen-now-playing: ok");
