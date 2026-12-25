// node plugins/sidebar-customizer-settings.test.mjs: the settings on the Solstice page, against a fake DOM.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const head = [];
let focused;
class El {
  constructor(tag) {
    Object.assign(this, { tag, kids: [], style: {}, attrs: {} });
  }
  append(...k) {
    this.kids.push(...k);
  }
  replaceChildren(...k) {
    this.kids = k;
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
  }
  focus() {
    focused = this.attrs["aria-label"];
  }
  remove() {
    head.splice(head.indexOf(this), 1);
  }
  all(tag) {
    return this.kids.flatMap((k) => (k instanceof El ? [...(k.tag === tag ? [k] : []), ...k.all(tag)] : []));
  }
}
const onScreen = ["Playlists", "Artists", "Albums"].map((l) => ({ getAttribute: () => l }));

// What an earlier version stored.
let stored = JSON.stringify({ on: true, chips: [{ label: "Artists", hidden: true }, { label: "Playlists", hidden: false }], hiddenNav: ["browse-button"] });
let full = false;
const saved = () => JSON.parse(stored);
const cmds = {};
const toasts = [];
let section;
let refreshed = 0;
let dialog;
vm.runInNewContext(readFileSync(new URL("./sidebar-customizer.js", import.meta.url), "utf8"), {
  console,
  queueMicrotask,
  document: {
    createElement: (t) => new El(t),
    getElementById: (id) => head.find((e) => e.id === id) ?? null,
    querySelectorAll: () => onScreen,
    head: { append: (e) => head.push(e) },
  },
  solstice: {
    ready: Promise.resolve(),
    storage: () => ({
      get: () => JSON.parse(stored),
      set: (_, v) => {
        if (full) throw new Error("storage is full");
        stored = JSON.stringify(v);
      },
    }),
    commands: { register: (c) => (cmds[c.id] = c) },
    settings: { register: (s) => ((section = s), { refresh: () => refreshed++ }) },
    ui: {
      toast: (t) => toasts.push(t),
      dialog: (d) => (dialog = d),
      button: (text, _, onclick) => Object.assign(new El("button"), { textContent: text, onclick }),
    },
  },
});
await new Promise((r) => setImmediate(r));

const css = () => head.map((e) => e.textContent).join("\n");
const box = (root, text) => root.all("label").find((l) => l.kids[1] === text).kids[0];
const tick = (root, text, checked) => {
  const b = box(root, text);
  b.checked = checked;
  b.onchange();
};
const names = (root) => root.all("li").map((li) => li.all("label")[0].kids[1]);
const press = (root, aria) => root.all("button").find((b) => b.attrs["aria-label"] === aria).onclick();

assert.equal(section.file, "sidebar-customizer.js");
assert.ok(section.hideCommands.every((id) => cmds[id]), "hidden commands exist, so they stay in the palette");
const [on] = section.fields;
const page = new El("div");
const leave = section.render(page);

// Old stored values are read, chips never seen before come last.
assert.equal(on.get(), true);
assert.deepEqual(names(page), ["Artists", "Playlists", "Albums"]);
assert.deepEqual([box(page, "Artists").checked, box(page, "Browse").checked, box(page, "Home").checked], [false, false, true]);
assert.equal(focused, undefined, "opening the page moves no focus");

// Every edit is stored and applied at once.
tick(page, "Artists", true);
tick(page, "Home", false);
assert.deepEqual(saved().chips[0], { label: "Artists", hidden: false });
assert.deepEqual(saved().hiddenNav, ["home-button", "browse-button"]);
assert.match(css(), /home-button"\]\{display:none/);
press(page, "Move Albums up");
await null;
assert.deepEqual(saved().chips.map((c) => c.label), ["Artists", "Albums", "Playlists"]);
assert.deepEqual(names(page), ["Artists", "Albums", "Playlists"]);
assert.match(css(), /"Albums"\]\)\{order:1/);
assert.equal(focused, "Move Albums up", "keyboard focus stays on the moved filter");

// The switch, from the page and from the palette. A later edit keeps it.
on.set(false);
assert.deepEqual([on.get(), css(), cmds["sidebar-customizer.toggle"].title], [false, "", "Sidebar customizer: turn on"]);
const before = refreshed;
cmds["sidebar-customizer.toggle"].run();
assert.ok(on.get() && css() && refreshed > before);
cmds["sidebar-customizer.toggle"].run();
tick(page, "Home", true);
assert.deepEqual([on.get(), css()], [false, ""]);

// The dialog still saves only on Save, and an open page then shows the new values.
cmds["sidebar-customizer.settings"].run();
tick(dialog.body, "Artists", false);
assert.equal(saved().chips[0].hidden, false, "unsaved draft");
box(dialog.body, "Turned on").checked = true;
dialog.buttons[1].onClick(() => {});
assert.deepEqual([saved().on, saved().chips[0].hidden, box(page, "Artists").checked], [true, true, false]);

// A value that can't be stored: the switch rejects, the list goes back.
full = true;
assert.throws(() => on.set(false), /storage is full/);
tick(page, "Artists", true);
assert.equal(box(page, "Artists").checked, false);
assert.match(toasts.at(-1), /not saved: storage is full/);
full = false;

// After leaving, the old page is no longer redrawn.
leave();
const kids = page.kids;
dialog.buttons[1].onClick(() => {});
assert.equal(page.kids, kids);

console.log("sidebar-customizer-settings.test: ok");
