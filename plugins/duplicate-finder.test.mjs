// node plugins/duplicate-finder.test.mjs: what counts as a duplicate, and what removing really removes.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const P = "spotify:playlist:p";
const tick = () => new Promise((r) => setTimeout(r, 5));
const el = (tag) => ({
  tag, style: {}, kids: [], value: "",
  append(...k) { this.kids.push(...k); },
  add(o) { this.kids.push(o); },
  focus() {}, addEventListener() {},
});
const boxesIn = (n) => (n?.kids ?? []).flatMap((k) => (k.type === "checkbox" ? [k] : boxesIn(k)));
const textsIn = (n) => (n?.kids ?? []).flatMap((k) => (typeof k === "string" ? [k] : textsIn(k)));

async function setup(tracks, where = P) {
  const s = { tracks, removed: [], toasts: [], dialogs: [], failAt: Infinity };
  const page = async ({ offset, limit }) => ({ items: s.tracks.slice(offset, offset + limit), totalLength: s.tracks.length });
  const remove = async (rows) => {
    if (s.removed.length >= s.failAt) throw new Error("offline");
    s.removed.push(rows);
  };
  let command;
  vm.runInNewContext(readFileSync(new URL("./duplicate-finder.js", import.meta.url), "utf8"), {
    console: { ...console, warn() {} },
    document: { createElement: el },
    Option: function (text, value) { Object.assign(this, { text, value }); },
    solstice: {
      ready: Promise.resolve(),
      storage: () => ({}),
      commands: { register: (c) => (command = c) },
      ui: { toast: (t) => s.toasts.push(t), dialog: (d) => (s.dialogs.push(d), { el: el("dialog") }) },
      service: () => ({ getContents: async () => ({ items: [{ uri: P, name: "Mine", isOwnedBySelf: true }] }) }),
      playlists: { getContents: (_, o) => page(o), remove: (uri, rows) => remove(rows.map((r) => r.uid)) },
      library: { getTracks: page, remove: ({ uris }) => remove(uris) },
    },
  });
  await tick();
  command.run();
  await tick();
  const ask = s.dialogs.shift();
  ask.body.kids[0].kids[1].value = where;
  ask.buttons.find((b) => b.label === "OK").onClick(() => {});
  await tick();
  s.review = s.dialogs.shift();
  s.boxes = boxesIn(s.review?.body);
  s.texts = textsIn(s.review?.body);
  s.confirm = async () => (s.review.buttons.find((b) => b.label === "Remove ticked").onClick(() => {}), await tick());
  return s;
}
let n = 0;
const T = (id, name, artist = "A") => ({ uri: `spotify:track:${id}`, uid: `u${n++}`, name, artists: artist ? [{ name: artist }] : [] });

// Exact copies start ticked and go by uid; another version is listed but unticked.
let s = await setup([T("1", "Song"), T("2", "Song - Live"), T("2", "Song - Live"), T("1", "Song")]);
assert.deepEqual(s.boxes.map((b) => b.checked), [false, true, true]);
assert.match(s.texts[1], /^#3 .*same track as #2/);
assert.equal(s.review.buttons.find((b) => b.primary).label, "Cancel");
await s.confirm();
assert.deepEqual([...s.removed[0]], [s.tracks[2].uid, s.tracks[3].uid]);
assert.match(s.toasts.pop(), /removed 2 duplicates/);

// Not duplicates: other artist, other movement, no name, no artist, titles without letters.
s = await setup([
  T("1", "Hello"), T("2", "Hello", "B"),
  T("3", "Sonata - I. Adagio - Live"), T("4", "Sonata - II. Allegro - Live"),
  T("5", ""), T("6", ""), T("7", "Episode 1", ""), T("8", "Episode 1", ""),
  T("9", "?"), T("10", "..."), T("11", "Song"), T("12", "Song (X Remix)"),
]);
assert.equal(s.review, undefined);
assert.match(s.toasts.pop(), /no duplicates/);
s = await setup([T("1", "Song"), T("2", "Song - Live - Remastered 2011")]);
assert.equal(s.boxes.length, 1);

// The copy that was going to stay is gone: nothing is removed.
s = await setup([T("1", "Song"), T("1", "Song")]);
s.tracks = s.tracks.slice(1);
await s.confirm();
assert.equal(s.removed.length, 0);
assert.match(s.toasts.pop(), /list changed, nothing removed/);

// A failure after the first chunk says how many are gone.
s = await setup(Array.from({ length: 251 }, () => T("1", "Song")));
s.failAt = 1;
await s.confirm();
assert.equal(s.removed[0].length, 100);
assert.match(s.toasts.pop(), /removed 100 of 250/);

// Liked Songs go by uri.
s = await setup([T("1", "Song"), T("2", "Song - Remastered")], "liked");
s.boxes[0].checked = true;
await s.confirm();
assert.deepEqual([...s.removed[0]], ["spotify:track:2"]);
console.log("duplicate-finder tests passed");
