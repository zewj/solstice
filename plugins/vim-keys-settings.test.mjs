// node plugins/vim-keys-settings.test.mjs: the page's switch and the command share one value, and the keys follow it.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const code = readFileSync(new URL("./vim-keys.js", import.meta.url), "utf8");

async function start(saved, withSettings = true) {
  const t = { saved, marked: null, section: null, refreshed: 0, full: false };
  const row = {
    offsetParent: {},
    querySelector: () => null,
    setAttribute: () => (t.marked = row),
    removeAttribute: () => (t.marked = null),
    hasAttribute: () => true,
    focus() {},
    scrollIntoView() {},
  };
  const document = {
    head: { appendChild() {} },
    createElement: () => ({}),
    addEventListener: (type, fn) => (t.keydown = fn),
    querySelector: (s) => (s === "main" ? { querySelectorAll: () => [row] } : s === "[data-solstice-vim]" ? t.marked : null),
  };
  const solstice = {
    ready: Promise.resolve(),
    storage: (name) => {
      assert.equal(name, "vim-keys");
      return {
        get: (key, fallback) => (key === "on" ? (t.saved ?? fallback) : fallback),
        set: (key, value) => {
          if (t.full) throw new Error("Storage is full.");
          assert.equal(key, "on");
          t.saved = value;
        },
      };
    },
    commands: { register: (c) => (t.command = c) },
    ui: { toast() {} },
  };
  if (withSettings) solstice.settings = { register: (s) => ((t.section = s), { refresh: () => t.refreshed++ }) };
  vm.runInNewContext(code, { console, document, solstice });
  await new Promise((r) => setImmediate(r));
  t.field = t.section?.fields[0];
  t.takesJ = () => {
    let taken = false;
    t.keydown({ key: "j", code: "KeyJ", target: { tagName: "DIV", closest: () => null }, preventDefault: () => (taken = true), stopPropagation() {} });
    return taken;
  };
  return t;
}

const t = await start();
assert.equal(t.section.file, "vim-keys.js");
assert.deepEqual([...t.section.hideCommands], [t.command.id]);
assert.equal(t.field.get(), false, "off by default");
assert.equal(t.takesJ(), false);

t.field.set(true);
assert.equal(t.field.get(), true);
assert.equal(t.saved, true);
assert.equal(t.takesJ(), true, "keys work at once");
assert.ok(t.marked);

t.field.set(false);
assert.equal(t.marked, null, "the row mark goes away");
assert.equal(t.takesJ(), false);

t.command.run();
assert.equal(t.field.get(), true);
assert.equal(t.saved, true);
assert.equal(t.refreshed, 1, "an open page hears about the command");

t.full = true;
assert.throws(() => t.field.set(false), /full/);
assert.equal(t.field.get(), true, "a failed save changes nothing");

assert.equal((await start(true)).field.get(), true, "a value stored by an older version");

const bare = await start(true, false);
bare.command.run();
assert.equal(bare.saved, false, "works on a loader without settings");
console.log("vim-keys settings ok");
