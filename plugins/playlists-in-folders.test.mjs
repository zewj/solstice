// Every plugin with its own copy of listPlaylists() must also find playlists inside (nested) folders.
// usage: node plugins/playlists-in-folders.test.mjs
import assert from "node:assert";
import { readFileSync, readdirSync } from "node:fs";

const pl = (id) => ({ type: "playlist", uri: `spotify:playlist:${id}`, name: id, isOwnedBySelf: true });
const folder = (id, items) => ({ type: "folder", uri: `spotify:folder:${id}`, name: id, items });
const nested = [pl("a"), folder("f", [pl("b"), folder("g", [pl("c")])]), folder("empty", [])];
const solstice = {
  service: () => ({ getContents: async (o) => ({ items: o?.flatten ? nested.filter((i) => i.type === "playlist") : nested }) }),
};

let tested = 0;
const dir = new URL("./", import.meta.url);
for (const f of readdirSync(dir).filter((f) => f.endsWith(".js"))) {
  const src = readFileSync(new URL(f, dir), "utf8");
  const fn = src.match(/^  async function listPlaylists\(\) \{[\s\S]*?^  \}/m)?.[0];
  if (!fn) continue;
  const list = await new Function("solstice", `${fn}; return listPlaylists();`)(solstice);
  assert.deepEqual(list.map((p) => p.name), ["a", "b", "c"], f);
  tested++;
}
assert.ok(tested >= 13, `only ${tested} plugins checked`);
console.log("ok");
