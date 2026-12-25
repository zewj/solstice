// node plugins/bulk-actions-settings.test.mjs: the page's switch and the command share one state.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

async function start(mem) {
  const s = { observers: 0, refreshed: 0, toasts: [], command: null, section: null };
  vm.runInNewContext(readFileSync(new URL("./bulk-actions.js", import.meta.url), "utf8"), {
    console, setTimeout, window: {},
    MutationObserver: class { observe() { s.observers++; } disconnect() { s.observers--; } },
    document: { body: {}, querySelector: () => null, querySelectorAll: () => [] },
    solstice: {
      ready: Promise.resolve(),
      storage: () => ({ get: (k, d) => (k in mem ? JSON.parse(mem[k]) : d), set: (k, v) => (mem[k] = JSON.stringify(v)) }),
      platform: { getHistory: () => ({ location: { pathname: "/" } }) },
      commands: { register: (c) => (s.command = c) },
      settings: { register: (x) => ((s.section = x), { refresh: () => s.refreshed++ }) },
      ui: { toast: (t) => s.toasts.push(t) },
    },
  });
  await new Promise((r) => setImmediate(r));
  s.field = s.section.fields[0];
  return s;
}

const mem = {};
let s = await start(mem);
assert.equal(s.section.file, "bulk-actions.js");
assert.deepEqual([...s.section.hideCommands], [s.command.id]);
assert.equal(s.field.get(), false);
assert.equal(s.observers, 0);

s.field.set(true);
s.field.set(true); // the same value again must not add a second observer
assert.equal(s.observers, 1);
assert.equal(mem.on, "true");
assert.equal(s.field.get(), true);
assert.match(s.command.title, /turn off/);

s.command.run();
assert.equal(s.observers, 0);
assert.equal(s.field.get(), false);
assert.equal(s.refreshed, 1);
assert.match(s.toasts.at(-1), /off/);

// A value stored by an earlier version starts it.
s = await start({ on: "true" });
assert.equal(s.field.get(), true);
assert.equal(s.observers, 1);
s.field.set(false);
assert.equal(s.observers, 0);
console.log("bulk-actions settings ok");
