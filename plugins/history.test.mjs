// node plugins/history.test.mjs: runs history.js against a fake solstice with a fake clock.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

let now = 1_000_000;
const intervals = [];
const listeners = {};
const mem = new Map();
const cmds = {};
let onChange;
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
    player: { onChange: (fn) => (onChange = fn) },
    storage: (ns) => ({
      get: (k, d) => (gets++, mem.has(`${ns}.${k}`) ? JSON.parse(mem.get(`${ns}.${k}`)) : d),
      set: (k, v) => mem.set(`${ns}.${k}`, JSON.stringify(v)),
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
cmds["history.clear"].run();
dialog.buttons[1].onClick(() => {});
assert.equal(plays().length, 0);
at(0, { item: track(200), isPaused: false });
at(31_000, { item: null, isPaused: true });
tick();
assert.deepEqual(plays().map((x) => x.uri), ["spotify:track:200"], "only the new play after a clear");
assert.equal(gets, 1, "storage parsed once, at startup");

console.log("history.test: ok");
