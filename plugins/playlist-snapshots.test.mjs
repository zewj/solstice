// node plugins/playlist-snapshots.test.mjs: runs playlist-history.js and playlist-backup.js against a fake solstice and DOM.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const P = "spotify:playlist:p";
const mem = new Map();
const cmds = {};
const toasts = [];
const timers = [];
let tracks = [];
let failKey = null;
let duringRead = null;
let answer = {};
let dialog;
let blob, download;

class El {
  constructor(tag) {
    Object.assign(this, { tag, style: {}, kids: [], value: "", type: "" });
  }
  append(...k) {
    this.kids.push(...k);
  }
  add(k) {
    this.kids.push(k);
  }
  addEventListener() {}
  focus() {}
  remove() {}
  click() {
    download = this.download;
  }
}
const all = (el) => [el, ...(el.kids ?? []).flatMap(all)];

const ctx = {
  console: { ...console, warn: () => {} },
  setTimeout: (fn, ms) => timers.push({ fn, ms }),
  Option: class {},
  Blob: class {
    constructor(parts) {
      blob = parts.join("");
    }
  },
  URL: { createObjectURL: () => "blob:x", revokeObjectURL: () => {} },
  document: { createElement: (t) => new El(t), body: new El("body") },
  solstice: {
    ready: Promise.resolve(),
    service: () => ({ getContents: async () => ({ items: [{ uri: P, name: "한국 노래: mix" }] }) }),
    library: {},
    playlists: {
      getContents: async (_uri, { offset, limit }) => {
        duringRead?.();
        return { items: tracks.slice(offset, offset + limit), totalLength: tracks.length };
      },
    },
    storage: (ns) => ({
      get: (k, d) => (mem.has(`${ns}.${k}`) ? JSON.parse(mem.get(`${ns}.${k}`)) : d),
      set: (k, v) => {
        if (k === failKey) throw new Error("QuotaExceededError");
        mem.set(`${ns}.${k}`, JSON.stringify(v));
      },
    }),
    commands: { register: (c) => (cmds[c.id] = c) },
    ui: {
      toast: (t) => toasts.push(t),
      dialog: (d) => {
        dialog = d;
        const ok = d.buttons?.find((b) => b.primary);
        if (ok) {
          // Fields appear in order: playlist, then (export only) format.
          const selects = all(d.body).filter((e) => e.tag === "select");
          [answer.uri, answer.fmt].forEach((v, i) => selects[i] && (selects[i].value = v));
          queueMicrotask(() => ok.onClick(() => {}));
        }
        return { el: new El("dialog") };
      },
    },
  },
};
vm.createContext(ctx);
for (const f of ["playlist-history", "playlist-backup"])
  vm.runInContext(readFileSync(new URL(`./${f}.js`, import.meta.url), "utf8"), ctx);
await new Promise((r) => setImmediate(r));

const track = (n, name = `T${n}`) => ({ uri: `spotify:track:${n}`, uid: `u${Math.random()}`, name, artists: [{ name: "A" }] });
const stored = (k) => JSON.parse(mem.get(`playlist-history.${k}`) ?? "{}");
const run = async (id, a = {}) => {
  answer = { uri: P, ...a };
  toasts.length = 0;
  await cmds[id].run();
};
const changes = async () => {
  await run("playlist-history.changes");
  return all(dialog.body).filter((e) => e.tag === "li").map((e) => e.textContent);
};

// One copy of a song that is in the playlist twice counts as a change.
tracks = [track(1), track(2)];
await run("playlist-history.snapshot");
tracks = [track(1), track(2), track(1)];
await run("playlist-history.snapshot");
assert.deepEqual(await changes(), ["+ T1 · A"]);
tracks = [track(2), track(1)];
await run("playlist-history.snapshot");
assert.deepEqual(await changes(), ["− T1 · A"]);

// A pure reorder keeps the last real change on show, and the next diff is still right.
tracks = [track(1), track(2)];
await run("playlist-history.snapshot");
assert.deepEqual(toasts, ["Playlist history: no changes since the last snapshot"]);
assert.deepEqual(await changes(), ["− T1 · A"]);
tracks = [track(4), track(1), track(2)];
await run("playlist-history.snapshot");
assert.deepEqual(await changes(), ["+ T4 · A"]);

// A track that loses its name keeps the one already known.
tracks = [track(2, ""), track(3)];
await run("playlist-history.snapshot");
assert.equal(stored("names")["spotify:track:2"], "T2 · A");

// Storage full on either key: nothing half-saved, no "no changes" message, and the next run saves it.
for (const key of ["snaps", "names"]) {
  const before = stored("snaps");
  tracks = [...tracks, track(`full-${key}`)];
  failKey = key;
  await run("playlist-history.snapshot");
  assert.deepEqual(stored("snaps"), before);
  assert.deepEqual(toasts, ["Playlist history: couldn't save (storage full?)"]);
  failKey = null;
  await run("playlist-history.snapshot");
  assert.deepEqual(toasts, ["Playlist history: snapshot saved"]);
  assert.equal(stored("names")[`spotify:track:full-${key}`], `Tfull-${key} · A`);
}

// Unwatched while the startup snapshot is reading: it stays unwatched.
duringRead = () => mem.set("playlist-history.snaps", "{}");
await timers.find((t) => t.ms === 8000).fn();
duringRead = null;
assert.deepEqual(stored("snaps"), {});

// CSV: formulas are neutralised, quotes and line breaks survive, local files and episodes are kept.
tracks = [
  track(1, '=HYPERLINK("http://x","a")'),
  track(2, " @SUM(1)"),
  track(3, "a-b\nc"),
  { uri: "spotify:local:A:B:C:10", name: "Local" },
  { uri: "spotify:episode:e", name: "Ep" },
];
await run("playlist-backup.export", { fmt: "csv" });
assert.ok(blob.includes(`"'=HYPERLINK(""http://x"",""a"")"`));
assert.ok(blob.includes(`"' @SUM(1)"`));
assert.ok(blob.includes(`"a-b\nc"`));
assert.ok(blob.includes(`"spotify:local:A:B:C:10","Local","","","",""`));
assert.ok(blob.includes(`"spotify:episode:e","Ep"`));
assert.equal(download, "한국_노래_mix.csv");

// JSON stays lossless.
await run("playlist-backup.export", { fmt: "json" });
assert.deepEqual(JSON.parse(blob).tracks.map((t) => [t.uri, t.name]), tracks.map((t) => [t.uri, t.name]));

console.log("playlist-history and playlist-backup ok");
