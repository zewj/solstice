// usage: node loader/plugin-meta.test.mjs
import assert from "node:assert";
import { entry, firstComment, visible } from "./plugin-meta.ts";

assert.equal(firstComment("// Crash guard: notices files\n// more"), "Crash guard: notices files");
assert.equal(firstComment("﻿/* Solstice theme: warm */\n.a{}"), "Solstice theme: warm");
assert.equal(firstComment("/* Theme: amber\n   second line */"), "Theme: amber");
assert.equal(firstComment("(() => {})();"), "");

assert.deepEqual(entry("0-crash-guard.js", "// Crash guard: notices Solstice files.\n"), {
  name: "0-crash-guard.js", kind: "extension", title: "Crash guard", description: "notices Solstice files.",
});
assert.deepEqual(entry("sidebar-customizer.js"), {
  name: "sidebar-customizer.js", kind: "extension", title: "Sidebar customizer", description: "",
});
// No "Name:" prefix: title from the file name, whole comment as description.
const t = entry("my_theme.css", "/* Dark and calm. Uses: amber */");
assert.equal(t.kind, "theme");
assert.equal(t.title, "My theme");
assert.equal(t.description, "Dark and calm. Uses: amber");

const off = new Set(["b.css"]);
const a = entry("a.js", "// Lyrics: synced lyrics");
const b = entry("b.css", "/* Neon: bright theme */");
assert.ok(visible(a, "", "all", off) && visible(b, "", "all", off));
assert.ok(visible(a, "", "on", off) && !visible(b, "", "on", off));
assert.ok(!visible(a, "", "off", off) && visible(b, "", "off", off));
assert.ok(visible(b, "", "theme", off) && !visible(a, "", "theme", off));
assert.ok(visible(a, "  SYNCED ", "all", off) && !visible(b, "synced", "all", off));
assert.ok(visible(b, "b.css", "all", off), "file name is searchable");
console.log("plugin-meta ok");
