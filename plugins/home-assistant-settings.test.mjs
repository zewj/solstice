// node plugins/home-assistant-settings.test.mjs: the plugin page's fields: round trip, live effect, rejected values, secrecy, old data.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const tick = () => new Promise((r) => setImmediate(r));
async function load(stored = {}) {
  const t = { calls: [], logs: [], toasts: [], stored, commands: {}, refreshed: 0, fail: null };
  const log = (...a) => t.logs.push(a.join(" "));
  vm.runInNewContext(readFileSync(new URL("./home-assistant.js", import.meta.url), "utf8"), {
    console: { log, warn: log, error: log },
    URL, URLSearchParams, AbortSignal,
    window: {},
    fetch: async (url, opts) => {
      t.calls.push({ url, body: JSON.parse(opts.body) });
      if (t.fail) throw t.fail;
    },
    solstice: {
      ready: Promise.resolve(),
      storage: () => ({
        get: (k, d) => (k in stored ? JSON.parse(stored[k]) : d),
        set: (k, v) => void (stored[k] = JSON.stringify(v)),
        remove: (k) => void delete stored[k],
      }),
      ui: { toast: (m) => t.toasts.push(m) },
      commands: { register: (c) => (t.commands[c.id] = c) },
      player: { onChange: (fn) => ((t.change = fn), () => {}) },
      settings: { register: (s) => ((t.section = s), { refresh: () => t.refreshed++ }) },
    },
  });
  await tick();
  t.field = (label) => t.section.fields.find((f) => f.label === label);
  t.config = () => JSON.parse(stored.config);
  return t;
}
const values = (t) => Array.from(t.section.fields).filter((f) => f.get).map((f) => f.get());
const state = (n, isPaused = false) => ({ isPaused, item: { uri: `spotify:track:${n}`, name: `T${n}`, artists: [{ name: "A" }] } });

let t = await load();
assert.equal(t.section.file, "home-assistant.js");
assert.ok(t.section.hideCommands.every((id) => t.commands[id]), "hidden commands stay registered");
assert.equal(t.field("Webhook ID").type, "secret");
assert.deepEqual(values(t), ["", "", true, true]);
assert.equal(t.stored.config, undefined, "reading stores nothing");
t.change(state(1));

for (const bad of ["", "nope", "ftp://ha.example", "https://user:pw@ha.example"]) assert.throws(() => t.field("Address").set(bad), /address/);
for (const bad of ["", "  "]) assert.throws(() => t.field("Webhook ID").set(bad), /webhook ID/);
assert.throws(() => t.field("Connection").run(), /address/);
assert.equal(t.stored.config, undefined, "a rejected value stores nothing");

t.field("Address").set(" https://ha.example/lovelace/0 ");
assert.equal(t.field("Address").get(), "https://ha.example/lovelace/0");
t.change(state(2));
await tick();
assert.equal(t.calls.length, 0, "nothing is sent without a webhook ID");
t.field("Webhook ID").set(" se/cret ");
assert.deepEqual(t.config(), { base: "https://ha.example/lovelace/0", id: "se/cret", events: { start: true, pause: true } });

t.change(state(3));
await tick();
assert.ok(t.calls[0].url.startsWith("https://ha.example/api/webhook/se%2Fcret?event=start"));
t.field("Pause").set(false);
t.change(state(3, true));
await tick();
assert.equal(t.calls.length, 1, "a switched off event is not sent");
assert.deepEqual(t.config().events, { start: true, pause: false });
assert.equal(t.field("Pause").get(), false);

assert.match(await t.field("Connection").run(), /Sent/);
assert.equal(t.calls[1].body.event, "test");
t.fail = new TypeError("Failed to fetch");
await assert.rejects(t.field("Connection").run(), (e) => /Couldn't reach it/.test(e.message) && !/cret/.test(e.message));
t.change(state(4));
await tick();
assert.ok(t.logs.length && !(t.logs.join() + t.toasts.join()).includes("cret"), "the webhook ID is never logged");

t.commands["home-assistant.off"].run();
assert.equal(t.stored.config, undefined);
assert.equal(t.field("Webhook ID").get(), "");
assert.equal(t.refreshed, 1);

// Config saved by the dialog of an earlier version.
t = await load({ config: JSON.stringify({ base: "http://localhost:8123", id: "old", events: { start: false, pause: true } }) });
assert.deepEqual(values(t), ["http://localhost:8123", "old", false, true]);
console.log("home-assistant settings tests passed");
