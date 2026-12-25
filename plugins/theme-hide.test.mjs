// node plugins/theme-hide.test.mjs: where theme-editor puts its style (on, live edit, off), and what hide-ui leaves visible.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

async function load(file, stored, document, extra = {}) {
  const commands = {};
  const solstice = {
    ready: Promise.resolve(),
    storage: () => ({ get: (k, d) => stored[k] ?? d, set: (k, v) => (stored[k] = v) }),
    commands: { register: (c) => (commands[c.id] = c) },
    ui: { toast() {}, dialog() {} },
  };
  vm.runInNewContext(readFileSync(new URL(file, import.meta.url), "utf8"), { console, document, solstice, ...extra });
  await new Promise((r) => setImmediate(r));
  return commands;
}

// Theme editor: its style sits after <body>, so one a plugin adds to body later can't win a tie.
{
  let html = ["head", "body"];
  const area = { focus() {}, addEventListener: (t, f) => (area.type = f) };
  const stored = { css: "a{}" };
  const commands = await load("./theme-editor.js", stored, {
    createElement: (tag) => {
      const e = { tag, querySelector: () => area, remove: () => (html = html.filter((x) => x !== e)) };
      return e;
    },
    getElementById: (id) => html.find((e) => e.id === id) ?? null,
    documentElement: { appendChild: (e) => html.push(e) },
  });
  assert.deepEqual([html.length, html[2].textContent], [3, "a{}"]);
  commands["theme-editor.edit"].run();
  area.value = "b{}";
  area.type();
  assert.deepEqual([html.length, html[2].textContent, stored.css], [3, "b{}", "b{}"], "live preview reuses the style");
  commands["theme-editor.toggle"].run();
  assert.deepEqual(html, ["head", "body"], "off removes it");
  commands["theme-editor.toggle"].run();
  assert.equal(html[2].textContent, "b{}");
}

// Hide UI: hides Spotify's Podcasts chip, not a button with the same text in a Solstice dialog or on the Solstice page.
{
  const button = (text, inside) => ({ textContent: text, closest: (s) => (s.split(", ").includes(inside) ? {} : null), setAttribute() { this.hidden = true; } });
  const buttons = ["Podcasts", "Audiobooks"].flatMap((t) => [button(t), button(t, "dialog.sol"), button(t, "[data-solstice-page]")]);
  await load("./hide-ui.js", { groups: ["podcasts", "audiobooks"] }, {
    createElement: () => ({}),
    getElementById: () => null,
    querySelectorAll: (s) => (s.startsWith("button") ? buttons : []),
    body: { appendChild() {} },
  }, { MutationObserver: class { observe() {} } });
  assert.deepEqual(buttons.map((b) => !!b.hidden), [true, false, false, true, false, false]);
}
console.log("theme-hide: ok");
