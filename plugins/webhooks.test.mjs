// node plugins/webhooks.test.mjs: event order, removal while waiting, and no URL secrets in logs (webhooks and home-assistant).
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const tick = () => new Promise((r) => setImmediate(r));
async function load(file, stored) {
  const t = { calls: [], logs: [], stored };
  const ctx = {
    console: { warn: (...a) => t.logs.push(a.join(" ")) },
    URL, URLSearchParams, AbortSignal,
    window: {},
    fetch: (url, opts) => new Promise((resolve, reject) => t.calls.push({ url, body: JSON.parse(opts.body), signal: opts.signal, resolve, reject })),
    solstice: {
      ready: Promise.resolve(),
      storage: () => ({ get: (k, d) => t.stored[k] ?? d }),
      commands: { register() {} },
      player: { onChange: (fn) => ((t.change = fn), () => {}) },
    },
  };
  vm.runInNewContext(readFileSync(new URL(file, import.meta.url), "utf8"), ctx);
  await tick();
  return t;
}
const state = (n, isPaused = false) => ({ isPaused, item: { uri: `spotify:track:${n}`, name: `T&${n}`, artists: [{ name: "A" }] } });

const A = "https://a.example/hook?token=secret", B = "https://b.example/hook";
let t = await load("./webhooks.js", { urls: [A, A, B] });
t.change(state(1));
t.change(state(2));
t.change(state(2, true));
await tick();
assert.deepEqual(t.calls.map((c) => c.url), [A, B], "one request at a time per URL, a repeated URL gets one");
assert.ok(t.calls[0].signal, "requests time out");
t.calls[1].resolve();
await tick();
assert.deepEqual([t.calls[2].url, t.calls[2].body.event], [B, "pause"], "a stuck URL does not hold up another");
t.calls[0].reject(new TypeError("Failed to fetch"));
await tick();
assert.deepEqual([t.calls[3].url, t.calls[3].body.event], [A, "pause"], "a failure lets the next event through");
assert.ok(t.logs.length === 1 && !t.logs[0].includes("secret"), "the log has no token");
t.change(state(3));
t.stored.urls = [];
t.calls[3].resolve();
await tick();
assert.equal(t.calls.length, 4, "nothing goes to a URL removed while the event waited");

t = await load("./home-assistant.js", { config: { base: "https://ha.example/lovelace/0", id: "se/cret", events: { start: true, pause: true } } });
t.change(state(1));
t.change(state(2));
t.change(state(2, true));
await tick();
assert.equal(t.calls.length, 1);
assert.ok(t.calls[0].url.startsWith("https://ha.example/api/webhook/se%2Fcret?event=start&title=T%262&"));
t.calls[0].reject(new TypeError("Failed to fetch"));
await tick();
assert.equal(t.calls[1].body.event, "pause");
assert.ok(!t.logs.join().includes("cret"));
t.change(state(3));
t.stored.config = undefined;
t.calls[1].resolve();
await tick();
assert.equal(t.calls.length, 2, "nothing is sent after turning it off");
console.log("webhooks and home-assistant tests passed");
