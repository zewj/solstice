// node plugins/lyrics.test.mjs: LRC parsing, cache + custom timing in lyrics.js, and romanize.js conversions.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const mem = new Map();
const fetched = [];
let reply = null; // per-test fetch answer; null = the default exact match
const window = { addEventListener() {}, dispatchEvent() {} };
const ctx = {
  console,
  URLSearchParams,
  window,
  fetch: async (url) => {
    fetched.push(url);
    if (reply) return reply(url);
    return { ok: true, status: 200, json: async () => ({ syncedLyrics: "[00:01.50]one\n[00:03.123][00:09.00]two\n[ar:x]", plainLyrics: "one\ntwo" }) };
  },
  solstice: {
    ready: Promise.resolve(),
    storage: (ns) => ({
      get: (k, d) => (mem.has(`${ns}.${k}`) ? JSON.parse(mem.get(`${ns}.${k}`)) : d),
      set: (k, v) => mem.set(`${ns}.${k}`, JSON.stringify(v)),
      remove: (k) => mem.delete(`${ns}.${k}`),
    }),
    commands: { register() {} },
    ui: { toast() {} },
  },
};
for (const f of ["lyrics.js", "romanize.js"]) vm.runInNewContext(readFileSync(new URL(`./${f}`, import.meta.url), "utf8"), ctx);
await new Promise((r) => setImmediate(r));

const { get, parseLrc } = window.solsticeLyrics;
assert.deepEqual(JSON.parse(JSON.stringify(parseLrc("[00:03.123][00:09.00]two\n[00:01.50]one\n[ti:t]\n[01:00.00]"))), [
  { ms: 1500, text: "one" },
  { ms: 3123, text: "two" },
  { ms: 9000, text: "two" },
  { ms: 60000, text: "" },
]);

const item = { uri: "spotify:track:a", name: "A", artists: [{ name: "B" }], album: { name: "C" }, duration: { milliseconds: 200400 } };
const [r1, r2] = await Promise.all([get(item), get(item)]);
assert.equal(fetched.length, 1, "concurrent gets share one request");
assert.match(fetched[0], /duration=200\b/);
assert.equal(r1.synced.length, 3);
await get(item);
assert.equal(fetched.length, 1, "second get is served from the cache");
mem.set("lyrics.custom:spotify:track:a", JSON.stringify({ synced: [{ ms: 5, text: "mine" }], plain: "mine" }));
assert.equal((await get(item)).synced[0].text, "mine", "own timing wins");

// No exact match and no search result within 5 s of the track: words only, never another cut's timing.
reply = (url) =>
  url.includes("/api/get")
    ? { ok: false, status: 404 }
    : { ok: true, status: 200, json: async () => [{ trackName: "A (Live)", duration: 260, syncedLyrics: "[00:01.00]far", plainLyrics: "far" }] };
const far = await get({ ...item, uri: "spotify:track:far" });
assert.equal(far.synced, null, "off-length result gives no timing");
assert.equal(far.plain, "far");
assert.equal(JSON.parse(mem.get("lyrics.cache"))["spotify:track:far"].synced, null, "and none is cached");
reply = (url) =>
  url.includes("/api/get")
    ? { ok: false, status: 404 }
    : { ok: true, status: 200, json: async () => [{ trackName: "A", duration: 203, syncedLyrics: "[00:01.00]near", plainLyrics: "near" }] };
assert.equal((await get({ ...item, uri: "spotify:track:near" })).synced[0].text, "near", "within 5 s keeps timing");

// The search matches words, not titles: another song's lyrics lose to the right title and never stand in for a missing one.
const search = (...hits) => (reply = (url) => (url.includes("/api/get") ? { ok: false, status: 404 } : { ok: true, status: 200, json: async () => hits }));
const home = { ...item, name: "Home - Remastered 2011" };
search({ trackName: "Welcome Home", duration: 200, syncedLyrics: "[00:01.00]wrong" }, { trackName: "Home", duration: 202, plainLyrics: "right" });
assert.equal((await get({ ...home, uri: "spotify:track:h1" })).plain, "right", "same title first");
search({ trackName: "Welcome Home", duration: 260, plainLyrics: "wrong" });
assert.equal((await get({ ...home, uri: "spotify:track:h2" })).plain, null, "other title and other length: no lyrics");

// LRCLIB refuses an exact lookup without an artist (400): the search still runs.
reply = (url) =>
  url.includes("/api/get") ? { ok: false, status: 400 } : { ok: true, status: 200, json: async () => [{ trackName: "A", duration: 200, syncedLyrics: "[00:01.00]local" }] };
assert.equal((await get({ ...item, uri: "spotify:local:::A:200", artists: [] })).synced[0].text, "local");

const lrc = (t) => JSON.parse(JSON.stringify(parseLrc(t)));
assert.deepEqual(lrc("[offset:+500]\n[00:00.20]a\n[00:02:50]b"), [{ ms: 0, text: "a" }, { ms: 2000, text: "b" }], "offset is earlier; colon fraction");
assert.deepEqual(lrc("[offset:-250]\r\n[00:01]<00:01.00>one <00:01.50>two"), [{ ms: 1250, text: "one two" }], "word stamps are not text");

const { kana, hangul, lines } = window.solsticeRomanize;
const ja = { こんにちは: "konnichiha", きょう: "kyou", がっこう: "gakkou", ちょっと: "chotto", コーヒー: "koohii", ティー: "tii", しんや: "shin'ya", ジェット: "jetto",
  デュエット: "dyuetto", フューチャー: "fyuuchaa", ティ: "ti", ファン: "fan", ねぇ: "nee", しゃ: "sha" };
for (const [k, v] of Object.entries(ja)) assert.equal(kana(k), v, k);
const ko = { 안녕하세요: "annyeonghaseyo", 사랑해: "saranghae", 한국어: "hangugeo", 서울: "seoul", 많이: "mani", 실례: "sillye" };
for (const [k, v] of Object.entries(ko)) assert.equal(hangul(k), v, k);
assert.equal(lines(["夢ならば"]).out[0], "夢naraba");
assert.match(lines(["夢ならば"]).note, /Kanji/);
assert.equal(lines(["我爱你"]).out, null);
assert.equal(lines(["hello"]).out, null);
console.log("lyrics tests passed");
