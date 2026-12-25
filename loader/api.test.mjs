// node loader/api.test.mjs: onChange, graphql() and the bridge's page side, on the bundled loader with a fake runtime and clock.
import vm from "node:vm";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";

const code = buildSync({
  entryPoints: [fileURLToPath(new URL("./solstice.ts", import.meta.url))],
  bundle: true, format: "iife", target: "chrome120", write: false,
}).outputFiles[0].text;

let now = 0;
const timers = new Map();
let nextId = 1;
const timer = (repeat) => (fn, ms = 0) => (timers.set(nextId, { fn, ms, at: now + ms, repeat }), nextId++);
const clear = (id) => timers.delete(id);
const settle = () => new Promise((r) => setImmediate(r));
async function advance(ms) {
  for (const end = now + ms; ; ) {
    const [id, t] = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0] ?? [];
    if (!t) return void (now = end);
    now = t.at;
    if (t.repeat) t.at += t.ms;
    else timers.delete(id);
    t.fn();
    await settle();
  }
}

const token = Symbol("PlayerAPI");
const HASH = "a".repeat(64);
const modules = {
  1: new Function("m", `/* ("PlayerAPI") */`),
  2: new Function("m", `/* new Op("getAlbum","query","${HASH}",null) */`),
};
const calls = [];
let update;
let getState = () => null;
const player = {
  getState: () => getState(),
  getEvents: () => ({ addListener: (_, fn) => (update = fn) }),
  skipToNext: () => calls.push("next"),
  pause: () => calls.push("pause"),
};
const gql = [];
const platform = {
  getSettingsAPI() {},
  getRegistry: () => ({ resolve: (t) => (t === token ? player : null) }),
  getGraphQLLoader: () => async (op, vars) => (gql.push([op, vars]), { data: 1 }),
};
const requests = [];
const errors = [];
const el = () => ({ style: {}, setAttribute() {}, append() {}, appendChild() {}, addEventListener() {}, textContent: "" });
const ctx = {
  URLSearchParams, AbortSignal: { timeout: () => undefined },
  console: { log() {}, warn() {}, error: (...a) => errors.push(a.join(" ")) },
  setTimeout: timer(false), clearTimeout: clear, setInterval: timer(true), clearInterval: clear,
  Date: { now: () => now },
  localStorage: { getItem: () => null, setItem() {} },
  MutationObserver: class { observe() {} disconnect() {} },
  requestAnimationFrame() {},
  solsticeBridge: { port: 1, token: "t" },
  fetch: (url, init) => new Promise((resolve, reject) => url.endsWith("/themes") || requests.push({ url, body: init.body, resolve, reject })),
  rspackChunk: { push: ([, , cb]) => cb(Object.assign((id) => (id === "1" ? { X: token } : {}), { m: modules })) },
  document: {
    head: el(), body: { ...el(), children: [] }, addEventListener() {}, createElement: el,
    getElementById: (id) => (id === "main" ? { __reactContainer$x: { memoizedProps: { value: platform } } } : null),
    querySelector: () => null, querySelectorAll: () => [], getElementsByTagName: () => [],
  },
};
ctx.self = ctx.window = ctx;
ctx.addEventListener = () => {};
vm.runInNewContext(code, ctx);
await advance(300);
await ctx.solstice.ready;
await settle();
const s = ctx.solstice;
const track = (uri) => ({ item: { uri, name: uri }, isPaused: false });
const take = (path) => requests.splice(requests.findIndex((r) => r.url.endsWith(path)), 1)[0];
const count = (path) => requests.filter((r) => r.url.endsWith(path)).length;

// Bridge: the first report and the long poll start at once; each command in an answer runs once.
take("/nowplaying").resolve({ ok: true });
take("/events").resolve({ ok: true, json: async () => ["next", "pause", "bogus"] });
await settle();
assert.deepEqual(calls, ["next", "pause"]);
assert.equal(count("/events"), 1, "polls again right away");

// Bridge: updates during a post wait for it, then only the latest state goes out.
getState = () => track("a");
update();
getState = () => track("b");
update();
getState = () => track("c");
update();
assert.equal(count("/nowplaying"), 1, "one post at a time");
let post = take("/nowplaying");
assert.match(post.body, /uri=a/);
post.resolve({ ok: true });
await settle();
post = take("/nowplaying");
assert.match(post.body, /uri=c/);
post.resolve({ ok: false });
await settle();
assert.equal(count("/nowplaying"), 0, "a failed post is not retried in a loop");
update();
post = take("/nowplaying");
assert.match(post.body, /uri=c/, "but the next report retries it");
post.resolve({ ok: true });
await settle();

// Bridge: watcher gone. No posts or polls until the 5 s retry, which posts the track again.
take("/events").reject(new Error("refused"));
await settle();
update();
assert.equal(requests.length, 0);
await advance(4900);
assert.equal(requests.length, 0);
await advance(200);
assert.equal(count("/events"), 1);
assert.match(take("/nowplaying").body, /uri=c/);

// onChange: a throwing subscriber and an unsubscribe during dispatch leave the others alone.
const seen = [];
s.player.onChange(() => { throw new Error("plugin bug"); });
const offs = [];
offs.push(s.player.onChange((st) => (seen.push(`1${st.item.uri}`), offs[1]())));
offs.push(s.player.onChange(() => seen.push("removed")));
offs.push(s.player.onChange((st) => seen.push(`3${st.item.uri}`)));
await advance(1100);
assert.deepEqual(seen, ["1c", "3c"]);

// onChange: a player outage longer than the quick retries slows the poll down; subscribers survive it.
let polls = 0;
getState = () => { polls++; throw new Error("no player"); };
errors.length = 0;
await advance(60000);
assert.ok(polls <= 11, `${polls} polls in a minute of outage`);
assert.equal(errors.length, 1, "logged once");
getState = () => track("d");
await advance(10000);
assert.deepEqual(seen.slice(2), ["1d", "3d"]);
getState = () => track("e");
await advance(600);
assert.deepEqual(seen.slice(4), ["1e", "3e"], "back to the quick poll");

// graphql: hash from the patcher's list, else from module source; unknown names fail.
ctx.solsticeGql = { listed: ["mutation", "b".repeat(64)] };
await s.graphql("listed", { x: 1 });
await s.graphql("getAlbum", {});
assert.deepEqual(gql.map(([op]) => [op.name, op.operation, op.sha256Hash]), [["listed", "mutation", "b".repeat(64)], ["getAlbum", "query", HASH]]);
await assert.rejects(s.graphql("nope", {}), /no GraphQL operation named nope/);
console.log("api ok");
