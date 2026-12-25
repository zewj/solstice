// node plugins/sample-finder.test.mjs: the WhoSampled search link opened and copied for the playing track.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const opened = [];
const copied = [];
const toasts = [];
const commands = {};
let item;
const ctx = {
  console,
  window: { open: (url, target) => opened.push([url, target]) },
  navigator: { clipboard: { writeText: async (t) => copied.push(t) } },
  solstice: {
    ready: Promise.resolve(),
    commands: { register: (c) => (commands[c.id] = c) },
    ui: { toast: (t) => toasts.push(t) },
    player: { state: () => ({ item }) },
  },
};
vm.runInNewContext(readFileSync(new URL("./sample-finder.js", import.meta.url), "utf8"), ctx);
await new Promise((r) => setImmediate(r));

item = { uri: "spotify:track:1", name: "Paid in Full - Seven Minutes of Madness Remix (feat. X)", artists: [{ name: "Eric B. & Rakim" }] };
commands["sample-finder.open"].run();
assert.deepEqual(opened[0], ["https://www.whosampled.com/search/?q=Eric%20B.%20%26%20Rakim%20Paid%20in%20Full", "_blank"]);
item = { uri: "spotify:track:2", name: "Bitter Sweet Symphony (feat. Someone)", artists: [{ name: "The Verve" }] };
await commands["sample-finder.copy"].run();
assert.equal(copied[0], "https://www.whosampled.com/search/?q=The%20Verve%20Bitter%20Sweet%20Symphony");
item = { uri: "spotify:local:a:b:c:1", name: "Song ft. Someone", artists: [{ name: "AC/DC" }] };
await commands["sample-finder.copy"].run();
assert.equal(copied[1], "https://www.whosampled.com/search/?q=AC%2FDC%20Song");
item = undefined;
commands["sample-finder.open"].run();
assert.match(toasts.pop(), /nothing playing/);
assert.equal(opened.length, 1);
console.log("sample-finder tests passed");
