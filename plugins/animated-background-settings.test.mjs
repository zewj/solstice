// node plugins/animated-background-settings.test.mjs: the settings on the Solstice page, with and without the settings API.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const src = readFileSync(new URL("./animated-background.js", import.meta.url), "utf8");
async function load(saved = {}, withSettings = true) {
  const t = { saved, cmds: {}, refreshed: 0, style: null };
  const document = {
    body: { appendChild: (el) => (t.style = el) },
    querySelector: () => null,
    getElementById: () => t.style,
    createElement: () => ({ dataset: {}, remove: () => (t.style = null) }),
  };
  const state = { item: { images: [{ url: "spotify:image:abc", width: 640 }] } };
  const solstice = {
    ready: Promise.resolve(),
    storage: () => ({ get: (k, d) => saved[k] ?? d, set: (k, v) => (saved[k] = v) }),
    player: { state: () => state, onChange: (fn) => fn(state) },
    commands: { register: (c) => (t.cmds[c.id] = c) },
    ui: { toast() {} },
  };
  if (withSettings) solstice.settings = { register: (s) => ((t.section = s), { refresh: () => t.refreshed++ }) };
  // A custom base color: reading it back from our own style would give the translucent value.
  const getComputedStyle = () => ({ getPropertyValue: () => (t.style ? "rgb(1 2 3 / 0.82)" : " #102030") });
  vm.runInNewContext(src, { console, solstice, document, getComputedStyle });
  await new Promise((r) => setTimeout(r));
  if (withSettings) [t.on, t.tint] = t.section.fields;
  return t;
}
const TOGGLE = "animated-background.toggle";

// Off by default; the switch applies at once and renames the command.
let t = await load();
assert.equal(t.section.file, "animated-background.js");
assert.deepEqual([t.on.get(), t.tint.get(), t.style], [false, 0.82, null]);
t.on.set(true);
assert.deepEqual([t.on.get(), t.saved.on], [true, true]);
assert.match(t.style.textContent, /--background-base: rgb\(16 32 48 \/ 0\.82\)/);
assert.match(t.cmds[TOGGLE].title, /turn off/);

// The tint applies live and keeps the theme's color.
t.tint.set(0.7);
assert.deepEqual([t.tint.get(), t.saved.opacity], [0.7, 0.7]);
assert.match(t.style.textContent, /--background-base: rgb\(16 32 48 \/ 0\.7\)/);
for (const bad of [0.5, 1, NaN, "0.8"]) assert.throws(() => t.tint.set(bad), /from 0\.7 to 0\.95/);
assert.equal(t.saved.opacity, 0.7);

// The command does the same as the switch and refreshes the page.
t.cmds[TOGGLE].run();
assert.deepEqual([t.on.get(), t.saved.on, t.style, t.refreshed], [false, false, null, 1]);
assert.deepEqual([...t.section.hideCommands], [TOGGLE]);

// Stored values are read at start; a broken tint falls back to the default.
t = await load({ on: true, opacity: 0.9 });
assert.match(t.style.textContent, /\/ 0\.9\)/);
assert.equal((await load({ opacity: 7 })).tint.get(), 0.82);

// Without the settings API the command still works.
t = await load({}, false);
t.cmds[TOGGLE].run();
assert.ok(t.style);
console.log("animated-background settings: ok");
