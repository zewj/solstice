// usage: node loader/categories.test.mjs
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { CATEGORIES, categoryOf, YOUR_FILES } from "./categories.ts";

const at = (p) => new URL(`../${p}`, import.meta.url);
for (const f of readdirSync(at("plugins/")).filter((n) => /(?<!\.test)\.js$/.test(n))) {
  assert.notEqual(categoryOf(f), YOUR_FILES, `${f} has no group: add it to loader/categories.ts`);
}
const all = CATEGORIES.flatMap(([, files]) => files);
assert.equal(new Set(all).size, all.length, "a file is in two groups");
for (const f of all) assert.ok(existsSync(at(`plugins/${f}.js`)) || existsSync(at(`examples/${f}.js`)), `${f}.js no longer exists`);
assert.equal(categoryOf("something-of-mine.js"), YOUR_FILES);
console.log("categories ok");
