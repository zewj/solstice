// node plugins/history-stats.test.mjs: runs the history readers and the credits browser against a fake solstice and DOM.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const make = (tag) => ({
  tag, kids: [], textContent: "", style: {}, on: {},
  append(...k) { this.kids.push(...k); },
  appendChild(k) { this.kids.push(k); },
  replaceChildren(...k) { this.kids = k; },
  setAttribute() {}, focus() {}, remove() {}, showModal() {}, close() {},
  querySelector: () => null,
  addEventListener(t, fn) { this.on[t] = fn; },
});
const text = (n) => (typeof n === "string" ? n : [n.textContent, ...n.kids.map(text)].filter(Boolean).join("|"));
const find = (n, tag, out = []) => (n.tag === tag && out.push(n), n.kids?.forEach((k) => find(k, tag, out)), out);

let plays = [];
let dialog;
let item;
let credits;
const cmds = {};
const toasts = [];
const page = make("body");
const ctx = {
  console,
  document: { createElement: make, body: page, activeElement: null },
  solstice: {
    ready: Promise.resolve(),
    player: { state: () => ({ item }) },
    graphql: async () => ({ data: { trackUnion: { creditsTrait: { contributors: { items: credits } } } } }),
    storage: () => ({ get: () => plays }),
    commands: { register: (c) => (cmds[c.id] = c) },
    ui: {
      toast: (t) => toasts.push(t),
      dialog: (d) => ((dialog = d), { close() {} }),
      button: (label, _p, run) => Object.assign(make("button"), { textContent: label, run }),
    },
  },
};
for (const f of ["wrapped", "stats-dashboard", "discovery-score", "artist-deep-stats", "credits-browser"])
  vm.runInNewContext(readFileSync(new URL(`./${f}.js`, import.meta.url), "utf8"), ctx);
await new Promise((r) => setImmediate(r));

const t0 = Date.now() - 3_600_000;
const play = (uri, artists, artistUris, ms, i, extra) => ({ uri, name: uri, artists, artistUris, album: "Al", albumUri: "al", ts: t0 + i * 1000, ms, ...extra });
const wrappedAll = async () => {
  page.kids = [];
  await cmds["wrapped.show"].run();
  dialog.body.kids.at(-1).run(); // All time
  const [stage, nav] = page.kids[0].kids;
  const pages = [text(stage)];
  const count = +nav.kids[1].textContent.split(" of ")[1];
  for (let i = 1; i < count; i++) (nav.kids[2].run(), pages.push(text(stage)));
  return pages;
};

// Empty history: a message, no crash.
await cmds["wrapped.show"].run();
assert.match(toasts.pop(), /no history yet/);
await cmds["stats.dashboard"].run();
assert.match(text(dialog.body), /No history yet/);
await cmds["discovery.show"].run();
assert.match(text(dialog.body), /No history yet/);

// Totals agree, same-named artists stay apart, a two-artist play counts for both, ties on plays go to more minutes.
plays = [
  play("t1", ["Same"], ["a1"], 60_000, 0),
  play("t2", ["Same", "B"], ["a2", "b"], 180_000, 1),
  play("t3", ["B"], ["b"], 60_000, 2),
];
await cmds["stats.dashboard"].run();
assert.match(text(dialog.body), /3 plays, 5 min\./);
const [tracks, artists] = find(dialog.body, "ol").map((ol) => ol.kids.map((li) => li.kids[1].textContent));
assert.deepEqual([...tracks], ["t2 · Same, B", "t1 · Same", "t3 · B"]);
assert.deepEqual([...artists], ["B", "Same", "Same"]);
let slides = await wrappedAll();
assert.match(slides[0], /\|5\|minutes listened, across 3 plays/);
assert.match(slides[1], /B\| · 4 min\|Same\| · 3 min\|Same\| · 1 min/);
item = { uri: "t2", artists: [{ name: "Same", uri: "a2" }] };
await cmds["artist-stats.show"].run();
assert.match(text(dialog.body), /Plays\|1\|Minutes listened\|3\|/);

// Artists without a URI are told apart by name when deciding what's new.
plays = [play("l1", ["X"], [null], 60_000, 0), play("l2", ["Y"], [null], 60_000, 1), play("l3", ["Y"], [""], 60_000, 2)];
await cmds["discovery.show"].run();
assert.match(text(dialog.body), /artist new to you\|67%\|.*2 of 3 plays/);

// Plays without artists: no blank artist slide, no dangling separators.
plays = [play("e1", [], [], 60_000, 0), play("e1", [], [], 60_000, 1)];
slides = await wrappedAll();
assert.ok(!slides.some((s) => s.includes("top artists")));
assert.match(slides[1], /top tracks\|e1\| · 2 min$/);
assert.match(slides.at(-1), /On repeat\|e1\|2 times on/);

// Credits: roles merge per person, and a missing role leaves no separator.
item = { uri: "spotify:track:1", name: "S" };
credits = [
  { name: "M", role: "Composer", roleGroup: { name: "Writers" } },
  { name: "M", role: "Lyricist", roleGroup: { name: "Writers" }, uri: "spotify:artist:m" },
  { name: "N" },
];
await cmds["credits-browser.show"].run();
assert.equal(text(dialog.body), "Writers|M| · Composer, Lyricist|Other|N");
credits = [];
await cmds["credits-browser.show"].run();
assert.match(text(dialog.body), /no credits/);

console.log("history-stats: ok");
