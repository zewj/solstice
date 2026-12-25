// node plugins/bulk-actions.test.mjs: removing by position, partial adds, and turning off with a pass pending.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const P = "spotify:playlist:p";
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
let mutated, command, dialog, failAt = Infinity, on = true, bar = null;
let list = Array.from({ length: 150 }, (_, i) => ({ uri: `spotify:track:${i % 75}`, uid: `u${i}` }));
const toasts = [], removed = [], added = [];

const el = (tag) => ({
  tag, style: {}, kids: [], on: {},
  append(...k) { this.kids.push(...k); },
  replaceChildren(...k) { this.kids = k; },
  setAttribute() {},
  addEventListener(t, f) { this.on[t] = f; },
  remove() { if (bar === this) bar = null; if (this.row) this.row.box = null; },
});
const rows = list.map((t, index) => ({
  style: {}, box: null,
  __reactFiber$x: { memoizedProps: { uri: t.uri, index, contextUri: P, canRemovePlaylistItems: true } },
  querySelector(q) { return q.includes("sol-bulk") ? this.box : null; },
  append(b) { this.box = b; b.row = this; },
}));
const context = {
  console: { ...console, warn() {} }, setTimeout,
  window: {},
  getComputedStyle: () => ({ position: "relative" }),
  MutationObserver: class { constructor(f) { mutated = f; } observe() {} disconnect() {} },
  document: {
    createElement: el,
    body: { append: (b) => (bar = b) },
    querySelector: () => ({}),
    querySelectorAll: (q) => (q === ".sol-bulk" ? rows.flatMap((r) => r.box ?? []) : rows),
  },
  solstice: {
    ready: Promise.resolve(),
    storage: () => ({ get: () => on, set: (_, v) => (on = v) }),
    platform: { getHistory: () => ({ location: { pathname: "/playlist/p" } }) },
    commands: { register: (c) => (command = c) },
    ui: {
      toast: (t) => toasts.push(t),
      button: (label, _, click) => ({ label, click }),
      confirm: async () => true,
      dialog: (d) => (dialog = d),
    },
    playlists: {
      getContents: async (_, { offset }) => ({ items: [list[offset]] }),
      add: async (_, uris) => {
        if (added.length >= failAt) throw new Error("offline");
        added.push(uris);
      },
    },
    service: () => ({
      getContents: async () => ({ items: [{ type: "playlist", uri: P, name: "Mine", isOwnedBySelf: true }] }),
      remove: async (_, r) => removed.push(r.map((x) => x.uid)),
    }),
  },
};
vm.runInNewContext(readFileSync(new URL("./bulk-actions.js", import.meta.url), "utf8"), context);
await tick();
const pick = (i) => ((rows[i].box.checked = true), rows[i].box.on.change());
const click = (label) => bar.kids.find((b) => b.label === label).click();

// Row 80 is the second copy of track 5: only that copy goes.
pick(80);
click("Remove");
await tick();
assert.deepEqual([...removed[0]], ["u80"]);
assert.equal(bar, null);

// The playlist shifted after ticking: nothing is removed.
pick(80);
const before = list;
list = list.slice(1);
click("Remove");
await tick();
assert.equal(removed.length, 1);
assert.match(toasts.pop(), /playlist changed/);
list = before;
click("Clear");

// The second chunk fails: say how many went in.
rows.forEach((_, i) => pick(i));
failAt = 1;
click("Add to playlist");
await tick();
const select = dialog.body.kids[0];
select.value = P;
dialog.buttons.find((b) => b.label === "Add").onClick(() => {});
await tick();
assert.equal(added[0].length, 100);
assert.match(toasts.pop(), /only the first 100 of 150 were added/);

// Turned off with a pass pending: the checkboxes stay gone.
mutated();
command.run();
await tick(80);
assert.ok(rows.every((r) => !r.box));
console.log("bulk-actions tests passed");
