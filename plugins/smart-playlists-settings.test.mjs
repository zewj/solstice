// node plugins/smart-playlists-settings.test.mjs: the rule list on the plugin's page, against a small fake DOM.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const document = { activeElement: null, createElement: (tag) => new El(tag) };
class El {
  constructor(tag) {
    Object.assign(this, { tag, style: {}, dataset: {}, attrs: {}, children: [], textContent: "" });
  }
  append(...c) { this.children.push(...c); }
  replaceChildren(...c) {
    if (this !== document.activeElement && this.contains(document.activeElement)) document.activeElement = null;
    this.children = c;
  }
  setAttribute(k, v) { this.attrs[k] = v; }
  contains(el) { return el === this || this.children.some((c) => c.contains(el)); }
  focus() { document.activeElement = this; }
  all() { return [this, ...this.children.flatMap((c) => c.all())]; }
}

const tick = () => new Promise((r) => setImmediate(r));
// Stored by an older version; kept as JSON like the real storage, so every read gives new objects.
let stored = JSON.stringify([
  { id: "1", name: "Beat", artistMode: "contains", artist: " beat ", after: "2024-05-01", minMin: "2", maxMin: "4", explicit: "none", target: null },
  { id: "2", name: "All", artistMode: "any", artist: "", after: "", minMin: "", maxMin: "", explicit: "any", target: "spotify:playlist:old" },
]);
const cmds = {};
const toasts = [];
const asked = [];
let answer = true;
let full = false;
let created = 0;
let section;
let gate = Promise.resolve();
const lists = { "spotify:playlist:old": [] };
const page = (all, { offset, limit }) => ({ items: all.slice(offset, offset + limit), totalLength: all.length });
const ctx = {
  console: { ...console, warn() {} },
  Date,
  document,
  solstice: {
    ready: Promise.resolve(),
    storage: () => ({
      get: (_, d) => (stored ? JSON.parse(stored) : d),
      set: (_, v) => {
        if (full) throw new Error("full");
        stored = JSON.stringify(v);
      },
    }),
    settings: { register: (s) => ((section = s), { refresh() {} }) },
    commands: { register: (c) => (cmds[c.id] = c) },
    service: () => ({
      createPlaylist: async () => {
        const uri = `spotify:playlist:new${++created}`;
        lists[uri] = [];
        return uri;
      },
    }),
    library: {
      getTracks: async (o) => {
        await gate;
        return page([{ uri: "a", artists: [{ name: "The Beatles" }], addedAt: "2024-06-01T12:00:00Z", duration: { milliseconds: 180_000 } }, { uri: "b", artists: [] }], o);
      },
    },
    playlists: {
      getContents: async (uri, o) => page(lists[uri], o),
      add: async (uri, uris) => lists[uri].push(...uris.map((u) => ({ uri: u, uid: `${uri}${u}` }))),
      remove: async () => assert.fail("nothing to remove here"),
    },
    ui: {
      toast: (t) => toasts.push(t),
      confirm: async (...a) => (asked.push(a), answer),
      button: (textContent, _, onclick) => Object.assign(new El("button"), { textContent, onclick }),
    },
  },
};
vm.runInNewContext(readFileSync(new URL("./smart-playlists.js", import.meta.url), "utf8"), ctx);
await tick();

const rules = () => JSON.parse(stored);
const box = new El("div");
const texts = () => box.all().map((e) => e.textContent).filter(Boolean);
const btn = (key) => box.all().find((e) => e.dataset.key === key);

assert.equal(section.file, "smart-playlists.js");
for (const id of section.hideCommands) assert.ok(cmds[id], `${id} stays in the palette`);
const cleanup = section.render(box);
assert.equal(document.activeElement, null, "opening the page takes no focus");
assert.deepEqual(texts(), [
  "Beat", "Artist name contains beat, liked after 2024-05-01, longer than 2 min, shorter than 4 min, no explicit", "Rebuild", "Delete",
  "All", "All Liked Songs", "Rebuild", "Delete",
]);
assert.equal(btn("rebuild 1").attrs["aria-label"], "Rebuild Beat");

// Rebuild: marked while it runs, a second one is refused, focus stays on the button.
let open;
gate = new Promise((r) => (open = r));
btn("rebuild 1").focus();
const first = btn("rebuild 1").onclick();
assert.equal(btn("rebuild 1").textContent, "Rebuilding…");
assert.equal(btn("rebuild 2").attrs["aria-disabled"], "true");
assert.equal(document.activeElement, btn("rebuild 1"));
await btn("rebuild 1").onclick();
await cmds["smart-playlists.rebuild-all"].run();
assert.equal(toasts.filter((t) => /still running/.test(t)).length, 2);
open();
await first;
assert.equal(created, 1);
assert.equal(rules()[0].target, "spotify:playlist:new1");
assert.deepEqual(lists["spotify:playlist:new1"].map((t) => t.uri), ["a"]);
assert.equal(btn("rebuild 1").textContent, "Rebuild");
assert.equal(btn("rebuild 2").attrs["aria-disabled"], undefined);
await btn("rebuild 1").onclick();
assert.equal(created, 1, "the second rebuild reuses the playlist");

// A failed rebuild frees the buttons again.
gate = Promise.reject(new Error("offline"));
await btn("rebuild 2").onclick();
gate = Promise.resolve();
assert.match(toasts.at(-1), /couldn't/);
assert.equal(btn("rebuild 2").attrs["aria-disabled"], undefined);

// Delete: declined, storage full, then done.
answer = false;
await btn("delete 1").onclick();
assert.match(asked[0][1], /playlist stays/);
assert.equal(rules().length, 2);
answer = true;
full = true;
await btn("delete 1").onclick();
full = false;
assert.equal(rules().length, 2);
assert.ok(btn("delete 1"));
btn("delete 1").focus();
await btn("delete 1").onclick();
assert.deepEqual(rules().map((r) => r.id), ["2"]);
assert.equal(btn("delete 1"), undefined);
assert.equal(document.activeElement, box, "focus stays in the section");
await btn("delete 2").onclick();
assert.deepEqual(texts(), ["No smart playlists yet."]);

// After leaving the page nothing redraws.
cleanup();
stored = JSON.stringify([{ id: "3", name: "Later", artistMode: "any", artist: "", after: "", minMin: "", maxMin: "", explicit: "any", target: "spotify:playlist:old" }]);
await cmds["smart-playlists.rebuild-all"].run();
assert.deepEqual(texts(), ["No smart playlists yet."]);

console.log("smart-playlists-settings.test: ok");
