// node plugins/seasonal-themes-settings.test.mjs: the accent color setting on the Solstice page.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

async function load(stored = {}) {
  const env = { stored, commands: {}, body: [], images: [], refreshed: 0, toasts: [], item: { images: [{ url: "https://i.scdn.co/image/a", width: 640 }] } };
  const make = () => ({
    remove() { env.body = env.body.filter((e) => e !== this); },
    getContext: () => ({ drawImage() {}, getImageData: () => ({ data: Array(576).fill([200, 30, 40, 255]).flat() }) }),
  });
  vm.runInNewContext(readFileSync(new URL("./seasonal-themes.js", import.meta.url), "utf8"), {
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
assert.equal(env.section.file, "seasonal-themes.js");
assert.deepEqual([...env.section.hideCommands].sort(), Object.keys(env.commands).sort());
assert.equal(env.field.get(), "off");
assert.equal(env.css(), "");

// Every listed option applies at once and is stored; no toast from the page.
for (const { value } of env.field.options) {
  env.field.set(value);
  assert.equal(env.field.get(), value);
  assert.equal(env.stored.mode, value);
  assert.equal(env.body.length, value === "off" ? 0 : 1, value);
}
env.field.set("winter");
assert.match(env.css(), /#8ecae6/);
assert.match(env.commands["seasonal-themes.winter"].title, /\(current\)$/);
assert.deepEqual([env.toasts.length, env.refreshed], [0, 0]);

for (const bad of ["monsoon", "toString", undefined]) assert.throws(() => env.field.set(bad), /listed themes/);
env.full = true;
assert.throws(() => env.field.set("summer"), /full/);
assert.equal(env.field.get(), "winter");
assert.match(env.css(), /#8ecae6/);
env.full = false;

// The palette command changes the same value and tells the page.
env.commands["seasonal-themes.off"].run();
assert.equal(env.field.get(), "off");
assert.equal(env.css(), "");
assert.deepEqual([env.toasts.length, env.refreshed], [1, 1]);

env = await load({ mode: "halloween" });
assert.equal(env.field.get(), "halloween");
assert.match(env.css(), /#ff8c1a/);

console.log("seasonal-themes-settings tests passed");
