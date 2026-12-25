// node plugins/queue-saver-settings.test.mjs: the saved queues on the plugin's page and in the dialog.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

let focused = null;
class El {
  children = [];
  style = {};
  constructor(tag) { this.tag = tag; }
  append(...kids) { this.children.push(...kids); }
  replaceChildren(...kids) { this.children = kids; }
  setAttribute() {}
  querySelector(tag) { return this.children.find((c) => c.tag === tag); }
  focus() { focused = this; }
  select() {}
}
const uri = (n) => `spotify:track:${n}`;
// Stored by an earlier version.
const data = { queues: { old: { at: 1, uris: [uri(1)] }, mid: { at: 2, uris: [uri(2), uri(3)] }, new: { at: 3, uris: [uri(4)] } } };
const commands = {};
const toasts = [];
const queued = [];
let section, dialog, answer = true;
const solstice = {
  ready: Promise.resolve(),
  storage: () => ({ get: (k, d) => (k in data ? structuredClone(data[k]) : d), set: (k, v) => (data[k] = structuredClone(v)) }),
  commands: { register: (c) => (commands[c.id] = c) },
  settings: { register: (s) => ((section = s), { refresh() {} }) },
  player: { state: () => ({ item: { uri: uri(8) } }), queue: async (...u) => queued.push(u), api: { getQueue: async () => ({ queued: [{ uri: uri(9) }] }) } },
  ui: {
    toast: (t) => toasts.push(t),
    confirm: async () => answer,
    button: (textContent, _, onclick) => Object.assign(new El("button"), { textContent, onclick }),
    dialog: (d) => ((dialog = { ...d, closed: false }), { el: { close() {} }, close: () => (dialog.closed = true) }),
  },
};
vm.runInNewContext(readFileSync(new URL("./queue-saver.js", import.meta.url), "utf8"), {
  solstice, console, document: { createElement: (t) => new El(t) },
});
const tick = () => new Promise((r) => setImmediate(r));
await tick();

const box = new El("div");
const cleanup = section.render(box);
const [list, empty] = box.children;
const names = (l) => l.children.map((row) => row.children[0].textContent);
const press = async (l, i, which) => (l.children[i].children[which].onclick(), await tick());
const RESTORE = 1, DELETE = 2;
assert.deepEqual(names(list), ["new · 1 tracks", "mid · 2 tracks", "old · 1 tracks"]);
assert.equal(empty.hidden, true);
assert.equal(focused, null, "opening the page takes no focus");

await press(list, 1, RESTORE);
assert.deepEqual(queued, [[uri(2), uri(3)]]);
assert.equal(list.children.length, 3, "restore keeps the list");

answer = false;
await press(list, 0, DELETE);
assert.equal(Object.keys(data.queues).length, 3, "cancelled delete changes nothing");
answer = true;
await press(list, 1, DELETE);
assert.deepEqual(Object.keys(data.queues), ["old", "new"]);
assert.equal(focused, list.children[1].children[RESTORE], "focus goes to the row that took its place");

// Deleting in the dialog updates the page, and the last row's delete focuses the row before it.
commands["queue-saver.list"].run();
await press(dialog.body, 1, DELETE);
assert.deepEqual(names(list), ["new · 1 tracks"]);
assert.equal(focused, dialog.body.children[0].children[RESTORE]);
assert.equal(dialog.closed, false);
await press(dialog.body, 0, RESTORE);
assert.equal(dialog.closed, true, "restore closes the dialog");

await press(list, 0, DELETE);
assert.deepEqual(data.queues, {});
assert.equal(empty.hidden, false);
assert.equal(focused, empty);
commands["queue-saver.list"].run();
assert.equal(toasts.at(-1), "Queue Saver: nothing saved yet");

const saveAs = async (name) => {
  commands["queue-saver.save"].run();
  dialog.body.value = name;
  dialog.buttons[1].onClick(() => {});
  await tick();
};
await saveAs("");
assert.deepEqual(data.queues, {}, "an empty name isn't saved");
await saveAs("party");
assert.deepEqual(data.queues.party.uris, [uri(8), uri(9)]);
assert.deepEqual(names(list), ["party · 2 tracks"], "the page shows a new save");
assert.equal(empty.hidden, true);

cleanup();
await saveAs("later");
assert.equal(list.children.length, 1, "a closed page is no longer redrawn");
assert.deepEqual([...section.hideCommands], ["queue-saver.list"]);
console.log("queue-saver settings tests passed");
