// node plugins/smart-playlists.test.mjs: rebuilds rules against a fake library and playlist.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

process.env.TZ = "America/New_York";
const cmds = {};
const toasts = [];
let rules;
let liked;
let list;
let answer;
let asked;
let uid = 0;
const row = (uri) => ({ uri, uid: `u${uid++}` });
const page = (all) => ({ offset, limit }) => ({ items: all().slice(offset, offset + limit), totalLength: all().length });
const ctx = {
  console,
  Date,
  solstice: {
    ready: Promise.resolve(),
    storage: () => ({ get: () => rules, set: (_, v) => (rules = v) }),
    commands: { register: (c) => (cmds[c.id] = c) },
    library: { getTracks: page(() => liked) },
    playlists: {
      getContents: (_, o) => page(() => list)(o),
      add: (_, uris) => list.push(...uris.map(row)),
      remove: (_, rows) => (list = list.filter((t) => !rows.some((r) => r.uid === t.uid))),
    },
    ui: { toast: (t) => toasts.push(t), confirm: async (...a) => (asked.push(a), answer) },
  },
};
vm.runInNewContext(readFileSync(new URL("./smart-playlists.js", import.meta.url), "utf8"), ctx);
await new Promise((r) => setImmediate(r));

const track = (uri, extra = {}) => ({ uri, name: uri, artists: [{ name: "A" }], duration: { milliseconds: 200_000 }, ...extra });
const rebuild = async (rule, start = [], ok = true) => {
  rules = [{ id: "1", name: "R", artistMode: "any", artist: "", after: "", minMin: "", maxMin: "", explicit: "any", target: "spotify:playlist:p", ...rule }];
  list = start.map(row);
  answer = ok;
  asked = [];
  await cmds["smart-playlists.rebuild-all"].run();
  return list.map((t) => t.uri);
};

liked = [track("a"), track("b")];
assert.deepEqual(await rebuild({}, ["a"]), ["a", "b"]);
assert.equal(asked.length, 0, "only adding: no question");
assert.deepEqual(await rebuild({}, ["a", "a"]), ["a", "b"]);
assert.equal(asked.length, 0, "dropping a repeat: no question");

assert.deepEqual(await rebuild({}, ["a", "mine"], false), ["a", "mine"], "declined: untouched");
assert.match(asked[0][1], /^1 of its 2 tracks/);
assert.deepEqual(await rebuild({}, ["a", "mine"], true), ["a", "b"]);

liked = [];
assert.deepEqual(await rebuild({}, ["a", "b"], false), ["a", "b"], "an empty Liked Songs read can't silently empty the playlist");

// The picked date starts at local midnight (04:00 UTC in New York in May).
liked = [track("before", { addedAt: "2024-05-01T03:00:00Z" }), track("on", { addedAt: "2024-05-01T05:00:00Z" }), track("undated")];
assert.deepEqual(await rebuild({ after: "2024-05-01" }), ["on"]);

liked = [track("short"), track("long", { duration: { milliseconds: 400_000 } }), track("unknown", { duration: undefined })];
assert.deepEqual(await rebuild({ maxMin: "4" }), ["short"]);
assert.deepEqual(await rebuild({ minMin: "4" }), ["long"]);

console.log("smart-playlists.test: ok");
