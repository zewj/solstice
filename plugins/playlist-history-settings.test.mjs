// node plugins/playlist-history-settings.test.mjs: the watched list on the Solstice page, and the startup snapshots' use of the store.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const uri = (n) => `spotify:playlist:${n}`;
const songs = {};
const mem = new Map();
const timers = [];
let section, dialog;
let agree = true;
let snapsReads = 0;
let duringRead = null;

class El {
  constructor(tag) {
    Object.assign(this, { tag, style: {}, kids: [], attrs: {}, textContent: "" });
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
  querySelectorAll(tag) {
    return all(this).filter((e) => e.tag === tag);
  }
  focus() {
    document.activeElement = this;
  }
}
const all = (el) => [el, ...(el.kids ?? []).flatMap(all)];
const document = { createElement: (t) => new El(t), activeElement: null };
const put = (k, v) => mem.set(k, JSON.stringify(v));
const snaps = () => JSON.parse(mem.get("snaps"));

vm.runInNewContext(readFileSync(new URL("./playlist-history.js", import.meta.url), "utf8"), {
  console: { ...console, warn() {} },
  document,
  setTimeout: (fn) => timers.push(fn),
  solstice: {
    ready: Promise.resolve(),
    storage: () => ({
      get: (k, d) => {
        if (k === "snaps") snapsReads++;
        return mem.has(k) ? JSON.parse(mem.get(k)) : d;
      },
      set: put,
    }),
    settings: { register: (s) => ((section = s), { refresh() {} }) },
    commands: { register() {} },
    playlists: {
      getContents: async (u) => {
        await duringRead?.(u);
        const items = songs[u].map((n) => ({ uri: n, name: n, artists: [] }));
        return { items, totalLength: items.length };
      },
    },
    ui: {
      toast() {},
      confirm: async () => agree,
      button: (label, _primary, onclick) => Object.assign(new El("button"), { textContent: label, onclick }),
      dialog: (d) => (dialog = d),
    },
  },
});
await new Promise((r) => setImmediate(r));

// Data as earlier versions stored it.
const seed = (n) => {
  const s = {};
  for (let i = 0; i < n; i++) {
    songs[uri(i)] = ["a", "b"];
    s[uri(i)] = { name: `P${i}`, list: [{ ts: 1, uris: ["a"] }, { ts: 2, uris: ["a", "b"] }] };
  }
  put("snaps", s);
  put("names", { a: "A", b: "B" });
};
const box = new El("div");
const buttons = (label) => box.querySelectorAll("button").filter((b) => b.textContent === label);
const items = () => box.querySelectorAll("li").length;

seed(2);
const cleanup = section.render(box);
assert.equal(section.file, "playlist-history.js");
assert.deepEqual([...section.hideCommands], ["playlist-history.changes", "playlist-history.unwatch"]);
assert.equal(items(), 2);
assert.equal(document.activeElement, null, "showing the list takes no focus");

await buttons("Show changes")[0].onclick();
assert.equal(dialog.title, "P0: changes");
assert.deepEqual(all(dialog.body).filter((e) => e.tag === "li").map((e) => e.textContent), ["+ B"]);

// Stop watching asks first, then deletes and keeps focus in the list.
agree = false;
await buttons("Stop watching")[0].onclick();
assert.equal(items(), 2);
agree = true;
buttons("Stop watching")[0].focus();
await buttons("Stop watching")[0].onclick();
assert.deepEqual(Object.keys(snaps()), [uri(1)]);
assert.equal(items(), 1);
assert.ok(box.querySelectorAll("button").includes(document.activeElement));
await buttons("Stop watching")[0].onclick();
assert.equal(items(), 0);
assert.equal(document.activeElement.tag, "p");

// Startup: nothing changed means one read of the store, however many playlists are watched.
const startup = timers[0];
seed(20);
snapsReads = 0;
await startup();
assert.equal(snapsReads, 1);

// Startup: a snapshot and an unwatch made during the loop both survive, and the open list follows.
seed(3);
songs[uri(0)] = ["a", "b", "c"];
songs[uri(1)] = ["a"];
duringRead = (u) => {
  if (u !== uri(0)) return;
  const now = snaps();
  delete now[uri(1)];
  now[uri(2)].list.push({ ts: 3, uris: ["b"] });
  now[uri(9)] = { name: "New", list: [{ ts: 3, uris: ["a"] }] };
  put("snaps", now);
};
await startup();
duringRead = null;
assert.deepEqual(Object.keys(snaps()).sort(), [uri(0), uri(2), uri(9)]);
assert.deepEqual(snaps()[uri(0)].list.at(-1).uris, ["a", "b", "c"]);
assert.deepEqual(snaps()[uri(2)].list.at(-1).uris, ["b"]);
assert.equal(items(), 3);

// Left the page: no more redraws into it.
cleanup();
songs[uri(0)] = ["a"];
box.replaceChildren();
await startup();
assert.equal(items(), 0);
console.log("playlist-history settings ok");
