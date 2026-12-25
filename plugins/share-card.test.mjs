// node plugins/share-card.test.mjs: titles are cut on whole characters, in the right direction, and a missing cover is reported.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const drawn = [];
const toasts = [];
const commands = {};
let item;
const ctx2d = () => ({
  createLinearGradient: () => ({ addColorStop() {} }),
  fillRect() {}, save() {}, restore() {}, drawImage() {},
  getImageData: () => ({ data: new Uint8ClampedArray(4) }),
  measureText: (t) => ({ width: t.length * 30 }),
  fillText(t) { drawn.push([t, this.direction]); },
});
const canvas = () => { const g = ctx2d(); return { style: {}, setAttribute() {}, getContext: () => g, toBlob: (cb) => cb({}) }; };
const ctx = {
  console,
  Image: class { set src(_) { setImmediate(() => this.onload()); } },
  getComputedStyle: () => ({ fontFamily: "x" }),
  document: { body: {}, createElement: canvas },
  solstice: {
    ready: Promise.resolve(),
    commands: { register: (c) => (commands[c.id] = c) },
    ui: { toast: (t) => toasts.push(t), dialog() {} },
    player: { state: () => ({ item }) },
  },
};
vm.runInNewContext(readFileSync(new URL("./share-card.js", import.meta.url), "utf8"), ctx);
await new Promise((r) => setImmediate(r));
const run = () => commands["share-card.make"].run();
const images = [{ url: "spotify:image:abc", label: "xlarge" }];

const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
item = { name: family.repeat(20), artists: [{ name: "Short" }], album: { images } };
await run();
assert.equal(drawn[0][0].slice(0, -1).replaceAll(family, ""), "");
assert.ok(drawn[0][0].length > 1 && drawn[0][0].endsWith("…"));
assert.deepEqual(drawn[1], ["Short", "ltr"]);

item = { name: "“" + "مرحبا ".repeat(20), artists: [], album: { images } };
await run();
assert.equal(drawn[2][1], "rtl");

item = { name: "Episode", images, album: { images: [] } };
await run();
assert.equal(drawn[4][0], "Episode");

item = { name: "Local file", album: { images: [] } };
await run();
assert.match(toasts.pop(), /no cover art/);
item = undefined;
await run();
assert.match(toasts.pop(), /nothing playing/);
console.log("share-card tests passed");
