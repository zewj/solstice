// node plugins/history.test.mjs: runs history.js against a fake solstice with a fake clock, without IndexedDB, so it also
// covers the localStorage fallback. history-idb.test.mjs covers the move to a real IndexedDB.
import { readFileSync, readdirSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

let now = 1_000_000;
const intervals = [];
const listeners = {};
const mem = new Map();
const cmds = {};
let onChange;
let live = null; // what player.state() returns; null while a scenario only uses onChange
let gets = 0;
const events = [];
let dialog;
// A play saved by an earlier session: flushes must keep it without re-reading storage.
mem.set("history.plays", JSON.stringify([{ uri: "spotify:track:0", ms: 31_000 }]));

const ctx = {
  console,
  Date: { now: () => now },
  setInterval: (fn) => intervals.push(fn),
  setTimeout: () => {},
  document: { visibilityState: "visible", addEventListener: (t, fn) => (listeners[t] = fn) },
  window: { addEventListener: (t, fn) => (listeners[t] = fn), dispatchEvent: (e) => events.push(e.detail) },
  CustomEvent: class {
    constructor(type, { detail }) {
      this.detail = detail;
    }
  },
  solstice: {
    ready: Promise.resolve(),
    player: { onChange: (fn) => (onChange = fn), state: () => live },
    storage: (ns) => ({
      get: (k, d) => (gets++, mem.has(`${ns}.${k}`) ? JSON.parse(mem.get(`${ns}.${k}`)) : d),
      set: (k, v) => mem.set(`${ns}.${k}`, JSON.stringify(v)),
      remove: (k) => mem.delete(`${ns}.${k}`),
    }),
    commands: { register: (c) => (cmds[c.id] = c) },
    ui: { toast: () => {}, dialog: (d) => (dialog = d) },
  },
};
vm.runInNewContext(readFileSync(new URL("./history.js", import.meta.url), "utf8"), ctx);
await new Promise((r) => setImmediate(r));

const track = (n, extra = {}) => ({
  uri: `spotify:track:${n}`,
  name: `T${n}`,
  artists: [{ name: "A", uri: "spotify:artist:a" }],
  album: { name: "Al", uri: "spotify:album:x" },
  duration: { milliseconds: 200_000 },
  ...extra,
});
const at = (ms, state) => {
  now += ms;
  onChange(state);
};
const plays = () => JSON.parse(mem.get("history.plays") ?? "[]").filter((p) => p.uri !== "spotify:track:0");
const tick = () => intervals.forEach((f) => f());

at(0, { item: track(1), isPaused: false });
at(40_000, { item: track(1), isPaused: true }); // 40 s played
at(600_000, { item: track(1), isPaused: false }); // 10 min paused: not counted
at(20_000, { item: track(2), isPaused: false }); // +20 s -> 60 s total
at(5_000, { item: { uri: "spotify:ad:1", type: "ad" }, isPaused: false }); // track 2: 5 s, too short
at(30_000, { item: track(3, { duration: { milliseconds: 40_000 } }), isPaused: false }); // ad ignored
at(25_000, { item: null, isPaused: true }); // short track: 25 s >= half of 40 s

assert.equal(plays().length, 0, "nothing written before the batch timer");
tick();
assert.equal(JSON.parse(mem.get("history.plays"))[0].uri, "spotify:track:0", "earlier plays kept");
assert.equal(events.at(-1).removed.length, 0);
assert.deepEqual(Array.from(events.at(-1).added, (x) => x.uri), ["spotify:track:1", "spotify:track:3"]);
const p = plays();
assert.equal(p.length, 2);
assert.deepEqual(p[0], {
  uri: "spotify:track:1",
  name: "T1",
  artists: ["A"],
  artistUris: ["spotify:artist:a"],
  album: "Al",
  albumUri: "spotify:album:x",
  ts: 1_000_000,
  ms: 60_000,
});
assert.equal(p[1].uri, "spotify:track:3");
assert.equal(p[1].ms, 25_000);

// Suspend: a play can't outlast its track.
at(0, { item: track(4), isPaused: false });
at(9_000_000, { item: track(5), isPaused: false });
// beforeunload logs the track in progress.
now += 45_000;
listeners.beforeunload();
const q = plays();
assert.equal(q.length, 4);
assert.equal(q[2].ms, 200_000);
assert.equal(q[3].uri, "spotify:track:5");
assert.equal(q[3].ms, 45_000);

// Quota: a failing set trims oldest entries and retries.
const realSet = mem.set.bind(mem);
mem.set = (k, v) => {
  if (v.length > 2000) throw new Error("QuotaExceededError");
  return realSet(k, v);
};
for (let i = 0; i < 20; i++) {
  at(0, { item: track(100 + i), isPaused: false });
  at(31_000, { item: null, isPaused: true });
}
tick();
const r = plays();
assert.ok(r.length > 0 && r.length < 24, `trimmed to ${r.length}`);
assert.equal(r.at(-1).uri, "spotify:track:119", "newest kept");
const ev = events.at(-1);
assert.equal(ev.added.length, 20);
assert.equal(5 + 20 - ev.removed.length, JSON.parse(mem.get("history.plays")).length, "event reports what the quota trim dropped");

// Clear, then a later flush must not bring the cleared plays back.
mem.set = realSet;
await cmds["history.clear"].run();
assert.match(dialog.body, /deletes all \d+ recorded plays/);
await dialog.buttons[1].onClick(() => {});
assert.equal(plays().length, 0);
at(0, { item: track(200), isPaused: false });
at(31_000, { item: null, isPaused: true });
tick();
assert.deepEqual(plays().map((x) => x.uri), ["spotify:track:200"], "only the new play after a clear");

// Repeat-one: Spotify reports the same track with a fresh position, and onChange stays silent.
const st = (n, position, isPaused = false) => (live = { item: track(n), isPaused, positionAsOfTimestamp: position, timestamp: now, speed: 1 });
const poll = (ms, n, position) => {
  now += ms;
  if (position != null) st(n, position);
  tick();
};
const saved = (n) => plays().filter((x) => x.uri === `spotify:track:${n}`);
onChange(st(300, 0));
const began = now;
for (let i = 0; i < 6; i++) poll(30_000); // 180 s in
poll(30_000, 300, 10_000); // wrapped 10 s ago
assert.deepEqual(saved(300).map((x) => [x.ts, x.ms]), [[began, 200_000]], "first time through saved while it repeats");
for (let i = 0; i < 5; i++) poll(30_000); // 160 s in
poll(30_000, 300, 2_000); // wrapped at 188 s: 12 s crossfade
poll(30_000);
assert.equal(saved(300).length, 2, "second time through, with crossfade");
onChange(st(301, 0)); // 32 s of the third
tick();
assert.deepEqual(saved(300).map((x) => x.ms), [200_000, 188_000, 32_000]);
assert.equal(saved(300)[1].ts, began + 200_000, "a repeat starts when the last one ended");

// Seeking back isn't a repeat, wherever it lands.
for (let i = 0; i < 4; i++) poll(30_000); // 120 s in
poll(30_000, 301, 0);
poll(30_000);
poll(30_000, 301, 170_000); // and forward
onChange(st(302, 0, true));
tick();
assert.deepEqual(saved(301).map((x) => x.ms), [200_000], "one play, capped at the track");

// Left paused overnight before it counted: the play belongs to the morning.
now += 9 * 3600_000;
const morning = now;
onChange(st(302, 0));
now += 40_000;
onChange(st(303, 0));
tick();
assert.deepEqual(saved(302).map((x) => [x.ts, x.ms]), [[morning, 40_000]]);

// An unreadable log is set aside before the first flush can overwrite it.
const ls = new Map([["solstice.history.plays", '[{"uri":"spotify:tr']]);
const quiet = { ...console, error: () => {} };
const localStorage = { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, v) };
mem.clear();
vm.runInNewContext(readFileSync(new URL("./history.js", import.meta.url), "utf8"), { ...ctx, console: quiet, localStorage });
await new Promise((r) => setImmediate(r));
assert.equal(ls.get("solstice.history.plays-corrupt"), '[{"uri":"spotify:tr');

// Every reader carries its own copy of loadPlays (history.js may be off): they must stay the same.
const copies = new Map();
for (const f of readdirSync(new URL(".", import.meta.url)).filter((f) => f.endsWith(".js"))) {
  const src = readFileSync(new URL(f, import.meta.url), "utf8").replaceAll("\r\n", "\n");
  assert.ok(!/storage\("history"\)\.get\("plays"/.test(src), `${f} reads only localStorage`);
  const fn = /^  async function loadPlays\(\) \{\n[\s\S]*?^  \}\n/m.exec(src)?.[0];
  if (fn) copies.set(f, fn);
}
assert.equal(copies.size, 13);
for (const [f, fn] of copies) assert.equal(fn, copies.get("history.js"), `loadPlays in ${f} differs from history.js`);

console.log("history.test: ok");
