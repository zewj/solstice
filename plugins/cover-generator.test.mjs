// node plugins/cover-generator.test.mjs: failed covers are replaced, grid cells meet on whole pixels, uploads stay under 256 KB.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const commands = {};
const cells = [];
const dialogs = [];
const uploads = [];
const details = [];
const tick = () => new Promise((r) => setTimeout(r, 20));
const el = (tag) => ({
  tag, style: {}, children: [],
  append(...c) { this.children.push(...c); },
  add() {},
  focus() {}, addEventListener() {},
  getContext: () => ({ drawImage: (img, x, y, w, h) => cells.push({ src: img.src, x, y, w, h }) }),
  toDataURL: () => "data:",
  toBlob: (cb, _type, q) => cb({ size: q * 500 * 1024 }),
});
const tracks = Array.from({ length: 12 }, (_, i) => ({ uri: `t${i}`, uid: `u${i}`, album: { uri: `a${i}`, images: [{ url: `spotify:image:${i}` }] } }));
const ctx = {
  console,
  Option: class { constructor(text, value) { this.value = value; } },
  Image: class {
    set src(v) { this._src = v; setImmediate(() => (/\/[01]$/.test(v) ? this.onerror() : this.onload())); }
    get src() { return this._src; }
  },
  document: { createElement: el },
  solstice: {
    ready: Promise.resolve(),
    storage: () => ({}),
    commands: { register: (c) => (commands[c.id] = c) },
    ui: { toast() {}, dialog: (d) => (dialogs.push(d), { el: el("dialog") }) },
    service: () => ({ getContents: async () => ({ items: [{ uri: "spotify:playlist:p", name: "P", isOwnedBySelf: true }] }) }),
    playlists: {
      getContents: async () => ({ items: tracks, totalLength: tracks.length }),
      uploadImage: async (b) => (uploads.push(b), "token"),
      updateDetails: async (...a) => details.push(a),
    },
  },
};
vm.runInNewContext(readFileSync(new URL("./cover-generator.js", import.meta.url), "utf8"), ctx);
await tick();

const done = commands["cover-generator.make"].run();
await tick();
const [uri, style] = dialogs[0].body.children.map((l) => l.children[1]);
uri.value = "spotify:playlist:p";
style.value = "grid3";
dialogs[0].buttons[1].onClick(() => {});
await done;

assert.deepEqual(cells.map((c) => c.src.split("/").pop()), ["2", "3", "4", "5", "6", "7", "8", "9", "10"]); // 0 and 1 failed
assert.ok(cells.every((c) => [c.x, c.y, c.w, c.h].every(Number.isInteger)));
assert.deepEqual(cells.slice(0, 3).map((c) => c.x + c.w), [cells[1].x, cells[2].x, 640]);
assert.match(dialogs[1].body.children[1].textContent, /^This replaces/);
assert.equal(details.length, 0); // nothing is uploaded before the confirm

dialogs[1].buttons[1].onClick(() => {});
await tick();
assert.equal(uploads.length, 1);
assert.ok(uploads[0].size <= 256 * 1024);
assert.equal(details[0][0], "spotify:playlist:p");
console.log("cover-generator tests passed");
