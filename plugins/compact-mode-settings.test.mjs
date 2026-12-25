// node plugins/compact-mode-settings.test.mjs: the page's switch and the command share one value, and the style follows it.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const code = readFileSync(new URL("./compact-mode.js", import.meta.url), "utf8");

async function start(saved, withSettings = true) {
  const t = { saved, style: null, section: null, refreshed: 0, full: false };
  const document = {
    getElementById: () => t.style,
    createElement: () => ({ remove: () => (t.style = null) }),
    body: { appendChild: (el) => (t.style = el) },
  };
  const solstice = {
    ready: Promise.resolve(),
    storage: (name) => {
      assert.equal(name, "compact-mode");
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
  vm.runInNewContext(code, { document, solstice });
  await new Promise((r) => setImmediate(r));
  t.field = t.section?.fields[0];
  return t;
}

const t = await start();
assert.equal(t.section.file, "compact-mode.js");
assert.deepEqual([...t.section.hideCommands], [t.command.id]);
assert.equal(t.field.get(), false, "off by default");
assert.equal(t.style, null);

t.field.set(true);
assert.equal(t.field.get(), true);
assert.equal(t.saved, true);
assert.match(t.style.textContent, /tracklist-row/);
assert.equal(t.command.title, "Compact mode: turn off", "the palette title follows the switch");

t.command.run();
assert.equal(t.field.get(), false);
assert.equal(t.saved, false);
assert.equal(t.style, null);
assert.equal(t.refreshed, 1, "an open page hears about the command");

t.full = true;
assert.throws(() => t.field.set(true), /full/);
assert.equal(t.field.get(), false, "a failed save changes nothing");
assert.equal(t.style, null);

const old = await start(true);
assert.equal(old.field.get(), true, "a value stored by an older version");
assert.ok(old.style);

const bare = await start(true, false);
bare.command.run();
assert.equal(bare.saved, false, "works on a loader without settings");
console.log("compact-mode settings ok");
