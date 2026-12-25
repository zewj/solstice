// node plugins/dynamic-accent-settings.test.mjs: the switch on the Solstice page.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

async function load(stored = {}) {
  const env = { stored, commands: {}, body: [], images: [], refreshed: 0, toasts: [], item: { images: [{ url: "https://i.scdn.co/image/a", width: 640 }] } };
  const make = () => ({
    remove() { env.body = env.body.filter((e) => e !== this); },
    getContext: () => ({ drawImage() {}, getImageData: () => ({ data: Array(576).fill([200, 30, 40, 255]).flat() }) }),
  });
  vm.runInNewContext(readFileSync(new URL("./dynamic-accent.js", import.meta.url), "utf8"), {
    console,
    Error, // so assert.throws sees this realm's class
    setInterval() {},
    Image: class { constructor() { env.images.push(this); } },
    getComputedStyle: () => ({ getPropertyValue: () => "#121212" }),
    document: {
      createElement: make,
      querySelector: () => null,
      getElementById: (id) => env.body.find((e) => e.id === id) ?? null,
      body: { appendChild: (e) => env.body.push(e) },
    },
    solstice: {
      ready: Promise.resolve(),
      storage: () => ({
        get: (k, d) => stored[k] ?? d,
        set: (k, v) => { if (env.full) throw new Error("Storage is full."); stored[k] = v; },
      }),
      commands: { register: (c) => (env.commands[c.id] = c) },
      settings: { register: (s) => { env.section = s; return { refresh: () => env.refreshed++ }; } },
      ui: { toast: (t) => env.toasts.push(t) },
      player: { state: () => ({ item: env.item }), onChange: (fn) => (env.change = fn) },
    },
  });
  await new Promise((r) => setImmediate(r));
  env.field = env.section.fields[0];
  env.css = () => env.body[0]?.textContent ?? "";
  return env;
}

let env = await load();
assert.equal(env.section.file, "dynamic-accent.js");
assert.deepEqual([...env.section.hideCommands].sort(), Object.keys(env.commands).sort());
assert.equal(env.field.get(), false);

// On reads the current cover at once, off takes the color away; no toast from the page.
env.field.set(true);
assert.equal(env.stored.on, true);
env.images[0].onload();
assert.match(env.css(), /--text-bright-accent: #\w{6}/);
assert.match(env.commands["dynamic-accent.toggle"].title, /turn off/);
env.field.set(false);
assert.deepEqual([env.field.get(), env.stored.on, env.body.length], [false, false, 0]);
env.images[0].onload(); // a cover that finishes loading after the switch went off
assert.equal(env.body.length, 0);
assert.deepEqual([env.toasts.length, env.refreshed], [0, 0]);

assert.throws(() => env.field.set("yes"), /on or off/);
env.full = true;
assert.throws(() => env.field.set(true), /full/);
assert.equal(env.field.get(), false);
env.full = false;

// The palette command changes the same value and tells the page.
env.commands["dynamic-accent.toggle"].run();
assert.equal(env.field.get(), true);
assert.equal(env.images.length, 2);
assert.deepEqual([env.toasts.length, env.refreshed], [1, 1]);

env = await load({ on: true });
assert.equal(env.field.get(), true);

console.log("dynamic-accent-settings tests passed");
