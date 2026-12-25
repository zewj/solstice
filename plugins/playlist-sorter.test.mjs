// node plugins/playlist-sorter.test.mjs: in-place sort and undo against a fake playlist.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const P = "spotify:playlist:p";
const mem = new Map();
const cmds = {};
const toasts = [];
let rows = [];
let answers = {};
let onConfirm = () => {};
let failAfter = Infinity;
let moves = 0;

const el = () => ({ style: {}, kids: [], append(...k) { this.kids.push(...k); }, add(o) { this.value ??= o.value; if (o.sel) this.value = o.value; }, addEventListener() {}, focus() {} });
const ctx = {
  console: { warn() {} },
  document: { createElement: el },
  Option: function (text, value, _d, sel) { Object.assign(this, { text, value, sel }); },
  solstice: {
    ready: Promise.resolve(),
    storage: (ns) => ({
      get: (k, d) => (mem.has(`${ns}.${k}`) ? JSON.parse(mem.get(`${ns}.${k}`)) : d),
      set: (k, v) => mem.set(`${ns}.${k}`, JSON.stringify(v)),
      remove: (k) => mem.delete(`${ns}.${k}`),
    }),
    commands: { register: (c) => (cmds[c.id] = c) },
    service: () => ({ getContents: async () => ({ items: [{ uri: P, name: "Mine", isOwnedBySelf: true }] }) }),
    playlists: {
      getContents: async (_uri, { offset, limit }) => ({ items: rows.slice(offset, offset + limit), totalLength: rows.length }),
      move: async (_uri, [row], { before }) => {
        if (moves++ >= failAfter) throw new Error("offline");
        const [r] = rows.splice(rows.findIndex((x) => x.uid === row.uid), 1);
        rows.splice(rows.findIndex((x) => x.uid === before.uid), 0, r);
      },
    },
    ui: {
      toast: (t) => toasts.push(t),
      confirm: async () => (onConfirm(), true),
      dialog: ({ body, buttons }) => {
        for (const { kids: [text, input] } of body.kids) {
          if (!(text in answers)) continue;
          if (input.type === "checkbox") input.checked = answers[text];
          else input.value = answers[text];
        }
        queueMicrotask(() => buttons.at(-1).onClick(() => {}));
        return { el: el() };
      },
    },
  },
};
vm.runInNewContext(readFileSync(new URL("./playlist-sorter.js", import.meta.url), "utf8"), ctx);
await new Promise((r) => setImmediate(r));

const row = (uid, name, extra) => ({ uid, uri: `spotify:track:${name}`, name, artists: [{ name: "A" }], ...extra });
const uids = () => rows.map((r) => r.uid).join("");
const sort = async (by = "title", desc = false) => {
  answers = { "Sort by": by, Result: "move", "Reverse (newest, longest or Z first)": desc };
  moves = 0;
  await cmds["playlist-sorter.sort"].run();
};
const undo = async () => {
  answers = {};
  moves = 0;
  await cmds["playlist-sorter.undo"].run();
};
const reset = () => {
  rows = [row("1", "c"), row("2", "a"), row("3", "b"), row("4", "a"), row("5", "")];
  mem.clear();
  onConfirm = () => {};
  failAfter = Infinity;
};

// Duplicates keep their order, a nameless local file goes last in both directions, undo restores exactly.
reset();
await sort();
assert.equal(uids(), "24315");
await undo();
assert.equal(uids(), "12345");
assert.equal(mem.size, 0);
await sort("title", true);
assert.equal(uids(), "13245");

// Sorting an already sorted playlist keeps the undo to the original order.
reset();
await sort();
await sort();
assert.match(toasts.at(-1), /already sorted/);
await undo();
assert.equal(uids(), "12345");

// A sort that dies halfway, then a retry: undo still goes back to the original.
reset();
failAfter = 2;
await sort();
assert.match(toasts.at(-1), /couldn't finish reordering/);
assert.notEqual(uids(), "12345");
failAfter = Infinity;
await sort();
assert.equal(uids(), "24315");
await undo();
assert.equal(uids(), "12345");

// After a completed sort, a second sort's undo goes back one step.
reset();
await sort();
await sort("title", true);
await undo();
assert.equal(uids(), "24315");

// The playlist changes while the confirm dialog is open: nothing moves, no undo saved.
reset();
onConfirm = () => rows.push(row("6", "0"));
await sort();
assert.equal(uids(), "123456");
assert.equal(moves, 0);
assert.equal(mem.size, 0);
console.log("playlist-sorter ok");
