// node plugins/new-release-tracker.test.mjs: artist filter, date window, dedupe, one failing artist, concurrency cap, the 12 h cache, calendar days and giving up.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const DAY = 864e5;
const iso = (daysAgo) => new Date(Date.now() - daysAgo * DAY).toISOString();
const rel = (uri, daysAgo, precision = "DAY") => ({ releases: { items: [{ uri, name: uri, type: "SINGLE", date: { isoString: iso(daysAgo), precision } }] } });
const discography = {
  "spotify:artist:a": [rel("spotify:album:new", 2), rel("spotify:album:shared", 10), rel("spotify:album:old", 60), rel("spotify:album:year", 3, "YEAR")],
  "spotify:artist:b": [rel("spotify:album:shared", 10), rel("spotify:album:mid", 20)],
  "spotify:artist:c": "fail",
  "spotify:artist:d": [],
  "spotify:artist:e": [],
};

const mem = new Map();
const calls = [];
let followed = ["a", "b", "c", "d", "e"];
let now = null; // set: a fixed clock
let inFlight = 0;
let maxInFlight = 0;
let filterAsked;
const el = () => {
  const e = { style: {}, children: [], textContent: "", value: "", listeners: {}, append(...c) { e.children.push(...c); }, replaceChildren(...c) { e.children = c; }, setAttribute() {}, addEventListener(t, f) { e.listeners[t] = f; } };
  return e;
};
let dlg;
const commands = {};
const ctx = {
  console: { ...console, warn() {} },
  Date: class extends Date {
    constructor(...a) {
      super(...(a.length || now == null ? a : [now]));
    }
    static now() {
      return now ?? Date.now();
    }
  },
  Promise,
  document: { createElement: el },
  solstice: {
    ready: Promise.resolve(),
    storage: (ns) => ({
      get: (k, d) => (mem.has(`${ns}.${k}`) ? JSON.parse(mem.get(`${ns}.${k}`)) : d),
      set: (k, v) => mem.set(`${ns}.${k}`, JSON.stringify(v)),
    }),
    commands: { register: (c) => (commands[c.id] = c) },
    ui: { toast() {}, button: (label) => ({ label, style: {}, setAttribute() {} }), dialog: (o) => ((dlg = o), { el: el(), close() {} }) },
    library: {
      getContentsPrimaryFilterId: (t) => ((filterAsked = t), "artist-filter"),
      getContents: async ({ offset, filters }) => {
        assert.deepEqual([...filters], ["artist-filter"]);
        const items = followed.map((x) => ({ uri: `spotify:artist:${x}`, name: x.toUpperCase() }));
        return { items: offset ? [] : [...items, { uri: "spotify:album:x" }], totalLength: followed.length + 1 };
      },
    },
    graphql: async (name, vars) => {
      assert.equal(name, "queryArtistDiscographyAll");
      assert.deepEqual({ ...vars }, { uri: vars.uri, offset: 0, limit: 20, order: "DATE_DESC" });
      calls.push(vars.uri);
      maxInFlight = Math.max(maxInFlight, ++inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      const d = discography[vars.uri];
      if (d === "fail") throw new Error("boom");
      return { data: { artistUnion: { __typename: "Artist", discography: { all: { items: d } } } } };
    },
  },
};
vm.runInNewContext(readFileSync(new URL("./new-release-tracker.js", import.meta.url), "utf8"), ctx);
await new Promise((r) => setImmediate(r));

const show = async () => {
  commands["new-release-tracker.show"].run();
  await new Promise((r) => setTimeout(r, 100));
  const [, status, list] = dlg.body.children;
  return { status: status.textContent, names: list.children.map((li) => li.children[0].children[0].textContent) };
};

const first = await show();
assert.equal(filterAsked, "artist");
assert.deepEqual(first.names, ["spotify:album:new", "spotify:album:shared", "spotify:album:mid"], "last 30 days, newest first, no duplicates, no year-only dates");
assert.match(first.status, /3 releases from 5 artists/);
assert.match(first.status, /1 couldn't be read/);
assert.ok(maxInFlight <= 3, `at most 3 at once (saw ${maxInFlight})`);
assert.equal(calls.length, 5);

const second = await show();
assert.equal(calls.length, 6, "cached artists aren't asked again; only the failed one is");
assert.deepEqual(second.names, first.names);

// No usable dates anywhere: say the data changed, not "nothing new".
mem.clear();
for (const k of Object.keys(discography)) discography[k] = [rel(`spotify:album:${k}`, 3, "YEAR")];
const undated = await show();
assert.deepEqual(undated.names, []);
assert.match(undated.status, /Couldn't read release dates/);
// Calendar days in the user's zone, whatever the UTC clock says; later-dated releases aren't out yet.
const on = (day) => ({ releases: { items: [{ uri: day, name: day, type: "ALBUM", date: { isoString: `${day}T00:00:00Z`, precision: "DAY" } }] } });
followed = ["a"];
discography["spotify:artist:a"] = ["2026-01-07", "2026-01-06", "2026-01-05", "2026-01-04", "2026-01-03"].map(on);
for (const [tz, at] of [
  ["America/Los_Angeles", "2026-01-06T01:00:00Z"], // evening of the 5th
  ["Pacific/Auckland", "2026-01-04T19:00:00Z"], // morning of the 5th
]) {
  process.env.TZ = tz;
  now = Date.parse(at);
  mem.clear();
  mem.set("new-release-tracker.days", "1");
  assert.deepEqual((await show()).names, ["2026-01-05", "2026-01-04"], `today and yesterday in ${tz}`);
}

// Everything failing: stop asking after a run of failures, but still show what's cached.
followed = ["a", ...Array.from({ length: 200 }, (_, i) => `x${i}`)];
for (const x of followed.slice(1)) discography[`spotify:artist:${x}`] = "fail";
calls.length = 0;
const broken = await show();
assert.ok(calls.length <= 12, `gave up early (asked ${calls.length})`);
assert.deepEqual(broken.names, ["2026-01-05", "2026-01-04"]);
assert.match(broken.status, /200 couldn't be read/);
console.log("new-release-tracker tests passed");
