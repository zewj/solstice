// node plugins/lyrics-sync-tool.test.mjs: stamping, LRC export, line edits, and unsaved work kept after closing.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const mem = new Map();
const cmds = {};
const keys = {};
const plain = (v) => JSON.parse(JSON.stringify(v));

class El {
  constructor(tag) {
    Object.assign(this, { tag, children: [], on: {}, value: "" });
  }
  setAttribute() {}
  append(...c) {
    this.children.push(...c);
  }
  appendChild(c) {
    this.children.push(c);
  }
  replaceChildren(...c) {
    this.children = c;
  }
  addEventListener(t, f) {
    (this.on[t] ??= []).push(f);
  }
  fire(t) {
    this.on[t]?.forEach((f) => f());
  }
  focus() {
    document.activeElement = this;
  }
  click() {}
  matches() {
    return this.tag === "button" || this.tag === "textarea";
  }
  find(p) {
    if (p(this)) return this;
    for (const c of this.children) {
      const hit = c.find(p);
      if (hit) return hit;
    }
  }
  contains(x) {
    return !!this.find((e) => e === x);
  }
}
const document = { createElement: (t) => new El(t), activeElement: null };
let dlg;
let blob;
let state;
const button = (label, _primary, onclick) => Object.assign(new El("button"), { label, onclick });
const ctx = {
  console,
  document,
  setTimeout() {},
  Blob: class {
    constructor(parts) {
      blob = parts.join("");
    }
  },
  URL: { createObjectURL: () => "blob:x" },
  window: { addEventListener: (t, f) => (keys[t] = f), removeEventListener: (t) => delete keys[t] },
  solstice: {
    ready: Promise.resolve(),
    storage: () => ({ get: (k, d) => mem.get(k) ?? d, set: (k, v) => mem.set(k, plain(v)), remove: (k) => mem.delete(k) }),
    player: { state: () => state },
    commands: { register: (c) => (cmds[c.id] = c.run) },
    ui: {
      toast() {},
      button,
      confirm: async () => true,
      dialog({ body, buttons }) {
        const el = new El("dialog");
        el.append(body);
        const close = () => el.fire("close");
        for (const b of buttons) el.append(button(b.label, b.primary, () => (b.onClick ? b.onClick(close) : close())));
        dlg = el;
        return { el, close };
      },
    },
  },
};
vm.runInNewContext(readFileSync(new URL("./lyrics-sync-tool.js", import.meta.url), "utf8"), ctx);
await new Promise((r) => setImmediate(r));

const uri = "spotify:track:a";
const at = (ms, u = uri) => (state = { isPaused: true, positionAsOfTimestamp: ms, item: { uri: u, name: "A", artists: [{ name: "B" }], album: { name: "C" } } });
const press = (label) => dlg.find((e) => e.label === label).onclick();
const box = () => dlg.find((e) => e.tag === "textarea");
const type = (v) => {
  box().value = v;
  box().fire("input");
};
const stampAt = (ms) => {
  at(ms);
  press("Stamp line");
};
const lrc = () => {
  press("Export .lrc");
  return blob.split("\n").slice(3, -1);
};

at(0);
cmds["lyrics-sync-tool.open"]();
type("one\n\n two \nthree\nfour");
stampAt(1234);
stampAt(59996);
stampAt(125000);
press("Export .lrc");
assert.equal(blob, "[ti:A]\n[ar:B]\n[al:C]\n[00:01.23]one\n[01:00.00]two\n[02:05.00]three\n", "rounding carries into the minute");
stampAt(5);
assert.equal(lrc().length, 3, "a time before the previous line is refused");
at(200000, "spotify:track:other");
press("Stamp line");
assert.equal(lrc().length, 3, "another track can't be stamped onto these lines");

type("one!\ntwo\nthree\nfour");
assert.deepEqual(lrc(), ["[00:01.23]one!", "[01:00.00]two", "[02:05.00]three"], "fixing a typo keeps every time");
type("one!\nthree\nfour");
assert.deepEqual(lrc(), ["[00:01.23]one!", "[02:05.00]three"], "a deleted line takes only its own time");
type("one!\nnew\nthree\nfour");
assert.deepEqual(lrc(), ["[00:01.23]one!"], "an inserted line has no time yet, nor do those after it");

press("Close");
assert.equal(mem.size, 0, "closing saves nothing");
at(0);
cmds["lyrics-sync-tool.open"]();
assert.equal(box().value, "one!\nnew\nthree\nfour", "unsaved words are back");
assert.deepEqual(lrc(), ["[00:01.23]one!"], "and so are the times");

const stampButton = document.activeElement;
assert.equal(stampButton.label, "Stamp line", "Space stamps right after opening");
let prevented = 0;
const key = (type, target) => keys[type]({ type, key: " ", target, preventDefault: () => prevented++, stopPropagation() {} });
at(3000);
key("keydown", stampButton);
key("keyup", stampButton);
assert.equal(prevented, 2, "the button's own click is suppressed");
assert.equal(lrc().length, 2, "Space on Stamp stamps once, on key down");
key("keydown", box());
assert.equal(prevented, 2, "Space in the text box still types");

press("Save for this track");
await new Promise((r) => setImmediate(r));
assert.deepEqual(mem.get(`custom:${uri}`), { synced: [{ ms: 1234, text: "one!" }, { ms: 3000, text: "new" }], plain: "one!\nnew\nthree\nfour" });
at(0);
cmds["lyrics-sync-tool.open"]();
stampAt(10);
assert.equal(lrc().length, 1, "after saving there is no draft left");
console.log("lyrics-sync-tool tests passed");
