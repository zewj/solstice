// node plugins/playlist-merger.test.mjs: order, paging, uri dedupe, half-failed adds and empty sources for the merger;
// every track in exactly one group and half-failed runs for the splitter.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const quiet = { ...console, warn() {} };
const tick = () => new Promise((r) => setTimeout(r, 5));

// Fake DOM: just enough for form() and checkBody().
const element = (tag) => {
  const e = {
    tag, style: {}, children: [], options: [], listeners: {}, value: "", checked: false,
    append: (...c) => e.children.push(...c),
    add: (o) => e.options.push(o),
    addEventListener: (t, f) => (e.listeners[t] = f),
    focus() {},
    get selectedOptions() { return e.options.filter((o) => o.selected); },
  };
  return e;
};
const find = (e, tag) => (e?.children ?? []).flatMap((c) => (typeof c === "string" ? [] : [...(c.tag === tag ? [c] : []), ...find(c, tag)]));

async function load(file, playlists, { failAdd = () => false } = {}) {
  const t = { made: new Map(), toasts: [], dialogs: [], adds: 0 };
  let cmd;
  vm.runInNewContext(readFileSync(new URL(file, import.meta.url), "utf8"), {
    console: quiet,
    document: { createElement: element },
    Option: class { constructor(text, value, _d, selected) { Object.assign(this, { text, value, selected }); } },
    solstice: {
      ready: Promise.resolve(),
      storage: () => ({ get: (k, d) => d, set() {} }),
      graphql: async (name, { uri }) => {
        if (uri === "spotify:album:80s") return { data: { albumUnion: { date: { isoString: "1989-12-31T00:00:00Z" } } } };
        throw new Error("lookup failed");
      },
      service: () => ({
        getContents: async () => ({ items: Object.keys(playlists).map((uri) => ({ uri, name: uri.split(":")[2] })) }),
        createPlaylist: async (name) => {
          const uri = `spotify:playlist:new${t.made.size}`;
          t.made.set(uri, { name, uris: [] });
          return uri;
        },
      }),
      playlists: {
        getContents: async (uri, { offset, limit }) => ({ items: playlists[uri].slice(offset, offset + limit), totalLength: playlists[uri].length }),
        add: async (uri, uris, where) => {
          assert.ok(uris.length <= 100);
          if (failAdd(++t.adds, where)) throw new Error("add failed");
          const l = t.made.get(uri).uris;
          where.after === "end" ? l.push(...uris) : l.unshift(...uris);
        },
      },
      commands: { register: (c) => (cmd = c) },
      ui: { toast: (m) => t.toasts.push(m), dialog: (d) => (t.dialogs.push(d), { el: element("dialog"), close() {} }) },
    },
  });
  await tick();
  t.done = cmd.run();
  await tick();
  t.ok = async (i = t.dialogs.length - 1) => {
    t.dialogs[i].buttons.find((b) => b.primary).onClick(() => {});
    await tick();
  };
  return t;
}

const row = (n, extra) => ({ uri: `spotify:track:${n}`, uid: `u${n}`, name: `T${n}`, ...extra });
const range = (a, b) => Array.from({ length: b - a }, (_, i) => row(a + i));
const plain = (x) => JSON.parse(JSON.stringify(x));

async function merge(playlists, opts, skip = true) {
  const t = await load("./playlist-merger.js", playlists, opts);
  const [select] = find(t.dialogs[0].body, "select");
  select.options.forEach((o) => (o.selected = true));
  find(t.dialogs[0].body, "input").find((i) => i.type === "checkbox").checked = skip;
  await t.ok();
  return t;
}
const two = { "spotify:playlist:a": range(0, 150), "spotify:playlist:b": range(100, 260) };
const uris = (a, b) => range(a, b).map((r) => r.uri);

let t = await merge(two);
assert.deepEqual(plain([...t.made.values()]), [{ name: "Merged", uris: uris(0, 260) }], "paged, in order, no duplicates");
assert.match(t.toasts.at(-1), /260 tracks \(50 duplicates skipped\)/);

t = await merge(two, {}, false);
assert.deepEqual(plain(t.made.get("spotify:playlist:new0").uris), [...uris(0, 150), ...uris(100, 260)], "duplicates kept on request");

t = await merge(two, { failAdd: (n, where) => where.after === "end" });
assert.deepEqual(plain(t.made.get("spotify:playlist:new0").uris), uris(0, 260), "start-insert fallback keeps the order");

t = await merge(two, { failAdd: (n) => n === 2 });
assert.equal(t.made.get("spotify:playlist:new0").uris.length, 100);
assert.match(t.toasts.at(-1), /"Merged" is incomplete/, "a half-filled playlist is named");

t = await merge({ "spotify:playlist:a": [], "spotify:playlist:b": [] });
assert.equal(t.made.size, 0, "nothing to merge creates nothing");
assert.match(t.toasts.at(-1), /empty/);

// --- splitter ---
async function split(rows, by, opts) {
  const t = await load("./playlist-splitter.js", { "spotify:playlist:mix": rows }, opts);
  const [list, mode] = find(t.dialogs[0].body, "select");
  list.value = "spotify:playlist:mix";
  mode.value = by;
  await t.ok();
  find(t.dialogs[1].body, "input").forEach((b) => (b.checked = true));
  await t.ok();
  t.groups = Object.fromEntries([...t.made.values()].map((p) => [p.name, plain(p.uris)]));
  return t;
}
const id = (n) => `spotify:track:${n}`;
const dated = [
  row(1, { release: { isoString: "1999-12-31T00:00:00Z" } }),
  row(2, { release: { isoString: "2000-01-01T00:00:00Z" } }),
  row(3, { release: { isoString: "1970-01-01T00:00:00Z" } }), // epoch 0 is a real date
  row(4, { album: { uri: "spotify:album:80s" } }), // date only from getAlbum
  row(5, { album: { uri: "spotify:album:fails" } }),
  row(6),
];
t = await split(dated, "decade");
assert.deepEqual(t.groups, {
  "mix · 1970s": [id(3)], "mix · 1980s": [id(4)], "mix · 1990s": [id(1)], "mix · 2000s": [id(2)], "mix · Unknown year": [id(5), id(6)],
});

const by = (...names) => ({ artists: names.map((name) => ({ name })) });
const credited = [row(1, by("A", "B")), row(2, by("B", "A")), row(3, by("A")), row(4)];
t = await split(credited, "artist");
assert.deepEqual(t.groups, { "mix · A": [id(1), id(3)], "mix · B": [id(2)], "mix · Unknown artist": [id(4)] }, "first artist only, once each");

t = await split(credited, "artist", { failAdd: (n) => n >= 2 });
assert.match(t.toasts.at(-1), /made 2 of 3.*the last one is missing tracks/);

console.log("playlist-merger / playlist-splitter: ok");
