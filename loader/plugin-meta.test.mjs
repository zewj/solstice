// usage: node loader/plugin-meta.test.mjs
import assert from "node:assert";
import { readdirSync, readFileSync } from "node:fs";
import { entry, firstComment, visible } from "./plugin-meta.ts";

assert.equal(firstComment("// Crash guard: notices files\n// more"), "Crash guard: notices files");
assert.equal(firstComment("﻿/* Solstice theme: warm */\n.a{}"), "Solstice theme: warm");
assert.equal(firstComment("/* Theme: amber\n   second line */"), "Theme: amber");
assert.equal(firstComment("(() => {})();"), "");
assert.equal(firstComment(""), "");
assert.equal(firstComment("//\n(() => {})(); // later"), "");
assert.equal(firstComment("// Uses /api/*/x\r\nfoo()"), "Uses /api/*/x");
assert.equal(firstComment("/**\n * Neon: bright theme\n */\na{}"), "Neon: bright theme", "JSDoc style");
assert.equal(
  firstComment("// Archive: list old songs (dates\r\n// come from history.js), then move them. Palette: x.\r\n// More."),
  "Archive: list old songs (dates come from history.js), then move them.",
  "a wrapped sentence is followed to its end",
);
assert.equal(firstComment("// Twins: same title\n// or \"Live\", \"Edit\"... removed). Next."), 'Twins: same title or "Live", "Edit"... removed).');
assert.equal(firstComment("// Theme: amber\n\n// Unrelated note."), "Theme: amber", "a blank line ends the comment");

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
assert.ok(visible(a, "  SYNCED ", "all", off) && !visible(b, "synced", "all", off));
assert.ok(visible(b, "b.css", "all", off), "file name is searchable");
assert.ok(visible(a, "offset lyrics", "all", off, ["Lyrics: set offset"]) && !visible(a, "offset", "all", off), "action names are searchable, words in any order");

// Every shipped file shows a real title and a whole sentence, not one cut at a line break.
for (const dir of ["plugins", "examples"]) {
  const base = new URL(`../${dir}/`, import.meta.url);
  for (const f of readdirSync(base).filter((n) => /(?<!\.test)\.(js|css)$/.test(n))) {
    const src = readFileSync(new URL(f, base), "utf8");
    assert.match(firstComment(src), /\S.*[.!?]$/, `${dir}/${f}: first comment should be a whole sentence`);
  }
}
console.log("plugin-meta ok");
