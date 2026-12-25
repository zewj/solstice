// node plugins/canvas-toggle-settings.test.mjs: the Canvas video setting on the Solstice page.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

async function load(stored = {}) {
  const env = { stored, commands: {}, body: [], images: [], refreshed: 0, toasts: [], item: { images: [{ url: "https://i.scdn.co/image/a", width: 640 }] } };
  const make = () => ({
    remove() { env.body = env.body.filter((e) => e !== this); },
    getContext: () => ({ drawImage() {}, getImageData: () => ({ data: Array(576).fill([200, 30, 40, 255]).flat() }) }),
  });
  vm.runInNewContext(readFileSync(new URL("./canvas-toggle.js", import.meta.url), "utf8"), {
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
assert.equal(env.section.file, "canvas-toggle.js");
assert.deepEqual([...env.section.hideCommands].sort(), Object.keys(env.commands).sort());
assert.equal(env.field.get(), "show");
assert.deepEqual(Array.from(env.field.options, (o) => `canvas-toggle.${o.value}`), Object.keys(env.commands));

// Applies at once and is stored; no toast from the page.
env.field.set("hide");
assert.deepEqual([env.field.get(), env.stored.mode], ["hide", "hide"]);
assert.match(env.css(), /visibility: hidden/);
assert.doesNotMatch(env.css(), /blur/);
env.field.set("art");
assert.equal(env.body.length, 1);
assert.match(env.css(), /url\("https:\/\/i\.scdn\.co\/image\/a"\); filter: blur/);
assert.match(env.commands["canvas-toggle.art"].title, /\(current\)$/);
assert.deepEqual([env.toasts.length, env.refreshed], [0, 0]);

for (const bad of ["dim", "toString", undefined]) assert.throws(() => env.field.set(bad), /listed options/);
env.full = true;
assert.throws(() => env.field.set("hide"), /full/);
assert.equal(env.field.get(), "art");
env.full = false;

// The palette command changes the same value and tells the page.
env.commands["canvas-toggle.show"].run();
assert.equal(env.field.get(), "show");
assert.equal(env.body.length, 0);
assert.deepEqual([env.toasts.length, env.refreshed], [1, 1]);

env = await load({ mode: "hide" });
assert.equal(env.field.get(), "hide");
env.change({ item: env.item });
assert.match(env.css(), /visibility: hidden/);

console.log("canvas-toggle-settings tests passed");
