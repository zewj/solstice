// node plugins/custom-fonts-settings.test.mjs: the font field on the Solstice page, and the dialog and command that share its code.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const INSTALLED = ["Georgia", "Inter", "My Font"];
async function load(stored, withSettings = true) {
  const commands = {}, toasts = [];
  let section, dialog, style = null, refreshed = 0;
  const nodes = { input: { addEventListener() {}, focus() {} }, "#solstice-font-note": {}, datalist: { append() {} } };
  const document = {
    createElement: (tag) => {
      if (tag === "canvas") {
        const ctx = { measureText: () => ({ width: INSTALLED.some((f) => ctx.font.includes(`"${f}"`)) ? 2 : 1 }) };
        return { getContext: () => ctx };
      }
      return { tag, querySelector: (s) => nodes[s], remove: () => (style = null) };
    },
    getElementById: () => style,
    body: { appendChild: (e) => (style = e) },
  };
  const solstice = {
    ready: Promise.resolve(),
    storage: (name) => (assert.equal(name, "custom-fonts"), {
      get: (k, d) => stored[k] ?? d, set: (k, v) => (stored[k] = v), remove: (k) => delete stored[k],
    }),
    commands: { register: (c) => (commands[c.id] = c) },
    ui: { toast: (t) => toasts.push(t), dialog: (d) => ((dialog = d), { close() {} }) },
    ...(withSettings && { settings: { register: (s) => ((section = s), { refresh: () => refreshed++ }) } }),
  };
  vm.runInNewContext(readFileSync(new URL("./custom-fonts.js", import.meta.url), "utf8"), { console, document, solstice });
  await new Promise((r) => setImmediate(r));
  return { commands, toasts, nodes, section, field: section?.fields[0], css: () => style?.textContent ?? "", dialog: () => dialog, refreshed: () => refreshed };
}

{
  const stored = { font: "Georgia" };
  const p = await load(stored);
  assert.equal(p.section.file, "custom-fonts.js");
  assert.ok(p.section.hideCommands.every((id) => p.commands[id]), "hidden commands stay in the palette");
  assert.equal(p.field.get(), "Georgia", "a font stored earlier is read");
  assert.match(p.css(), /"Georgia"/);
  assert.deepEqual([...p.field.suggestions()], ["Georgia", "Inter"], "only installed fonts are suggested");

  p.field.set("  My Font ");
  assert.deepEqual([p.field.get(), stored.font], ["My Font", "My Font"]);
  assert.match(p.css(), /"My Font"/, "applied at once");

  assert.throws(() => p.field.set('x"; } body { display: none'), /Use letters/);
  assert.throws(() => p.field.set("Nope"), /isn't installed/);
  assert.equal(stored.font, "My Font", "a refused name is not stored");
  assert.match(p.css(), /"My Font"/);

  p.field.set(" ");
  assert.deepEqual([p.field.get(), "font" in stored, p.css()], ["", false, ""], "empty means Spotify's font");

  let closed = 0;
  p.commands["custom-fonts.choose"].run();
  const applyDialog = p.dialog().buttons[1].onClick;
  p.nodes.input.value = "";
  applyDialog(() => closed++);
  assert.match(p.nodes["#solstice-font-note"].textContent, /Use letters/);
  assert.deepEqual([closed, p.refreshed()], [0, 0]);
  p.nodes.input.value = "Inter";
  applyDialog(() => closed++);
  assert.deepEqual([p.field.get(), closed, p.refreshed(), p.toasts.at(-1)], ["Inter", 1, 1, "Font: Inter"]);
  p.commands["custom-fonts.reset"].run();
  assert.deepEqual([p.field.get(), p.css(), p.refreshed()], ["", "", 2]);
}

{
  const stored = { font: "Inter" };
  const p = await load(stored, false);
  p.commands["custom-fonts.reset"].run();
  assert.equal("font" in stored, false, "works without the settings API");
}
