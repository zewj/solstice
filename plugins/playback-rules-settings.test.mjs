// node plugins/playback-rules-settings.test.mjs: the rules and the live/mix switch on the plugin's page.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const src = readFileSync(new URL("./playback-rules.js", import.meta.url), "utf8");
const OWN = { audioCrossfadeMs: 3000, audioCrossfade: false, gapless: true, autoMix: true };
const A = "spotify:playlist:a";
const B = "spotify:playlist:b";
const C = "spotify:album:c";
const settle = () => new Promise((r) => setTimeout(r, 5));

const document = { activeElement: null, createElement: (tag) => new El(tag) };
class El {
  constructor(tag) {
    Object.assign(this, { tag, children: [], attrs: {}, style: {}, parent: null });
  }
  append(...c) {
    for (const e of c) if (e instanceof El) e.parent = this;
    this.children.push(...c);
  }
  remove() {
    this.parent.children.splice(this.parent.children.indexOf(this), 1);
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
  }
  addEventListener() {}
  contains(e) {
    return e === this || this.children.some((c) => c instanceof El && c.contains(e));
  }
  focus() {
    document.activeElement = this;
  }
  all(tag) {
    return this.children.filter((c) => c instanceof El).flatMap((c) => [...(c.tag === tag ? [c] : []), ...c.all(tag)]);
  }
}

const mem = new Map();
const commands = new Map();
const live = { ...OWN };
let state = null;
let section;
let refreshed = 0;
let full = false;
const stored = () => JSON.parse(mem.get("playback-rules.rules"));
mem.set("playback-rules.migrated", "true");
mem.set("playback-rules.rules", JSON.stringify({ [A]: { ms: 5000, name: "A" }, [B]: { gapless: true, name: "B" } }));

vm.runInNewContext(src, {
  console: { warn() {} },
  document,
  solstice: {
    ready: Promise.resolve(),
    platform: {
      getSettingsAPI: () => ({
        playback: Object.fromEntries(Object.keys(OWN).map((k) => [k, { getValue: async () => live[k], setValue: async (v) => void (live[k] = v) }])),
      }),
    },
    player: { onChange() {}, state: () => state },
    storage: (ns) => ({
      get: (k, d) => (mem.has(`${ns}.${k}`) ? JSON.parse(mem.get(`${ns}.${k}`)) : d),
      set(k, v) {
        if (full) throw new Error("Storage is full");
        mem.set(`${ns}.${k}`, JSON.stringify(v));
      },
      remove: (k) => mem.delete(`${ns}.${k}`),
    }),
    commands: { register: (c) => commands.set(c.id, c) },
    settings: { register: (s) => ((section = s), { refresh: () => refreshed++ }) },
    ui: { toast() {}, dialog() {}, button: (textContent, _primary, onclick) => Object.assign(new El("button"), { textContent, onclick }) },
  },
});
await settle();

assert.equal(section.file, "playback-rules.js");
for (const id of section.hideCommands) assert.ok(commands.has(id), id);

// The switch applies to the album that is playing, and the command updates the page.
const [toggle] = section.fields;
assert.equal(toggle.get(), false);
state = { context: { uri: C }, item: { album: { uri: C, name: "Live at Home" } } };
toggle.set(true);
await settle();
assert.equal(toggle.get(), true);
assert.equal(live.autoMix, false);
commands.get("playback-rules.livemix").run();
await settle();
assert.equal(toggle.get(), false);
assert.equal(refreshed, 1);
assert.deepEqual(live, OWN);

// Stored rules are listed.
const box = new El("div");
const cleanup = section.render(box);
const rows = () => box.all("li").map((li) => {
  const [mode] = li.all("select");
  const [secs] = li.all("input");
  return { li, mode, secs, remove: li.all("button")[0], status: li.all("p")[0], name: li.children[0].textContent };
});
const empty = box.children.at(-1);
assert.deepEqual(rows().map((r) => [r.name, r.mode.value, r.secs.value]), [["A", "crossfade", "5"], ["B", "gapless", ""]]);
assert.equal(empty.style.display, "none");

// A new length applies while that playlist plays, in the same row.
state = { context: { uri: A }, item: {} };
const a = rows()[0];
const type = (r, v) => ((r.secs.value = v), r.secs.onchange());
type(a, "8");
await settle();
assert.deepEqual(stored()[A], { ms: 8000, name: "A" });
assert.equal(live.audioCrossfadeMs, 8000);
assert.equal(rows()[0].li, a.li);

// Refused values leave the rule alone and the field shows it again.
for (const bad of ["13", "-1", "", "x"]) {
  type(a, bad);
  assert.equal(a.status.textContent, "Pick 0 to 12 seconds.");
  assert.equal(a.secs.value, "8", bad);
  assert.equal(stored()[A].ms, 8000);
}
full = true;
type(a, "3");
full = false;
assert.equal(a.status.textContent, "Storage is full");
assert.equal(a.secs.value, "8");
type(a, "0");
await settle();
assert.equal(a.status.textContent, "");
assert.equal(live.audioCrossfade, false);

// Crossfade to gapless and back.
a.mode.value = "gapless";
a.mode.onchange();
await settle();
assert.deepEqual(stored()[A], { gapless: true, name: "A" });
assert.equal(live.autoMix, false);
a.mode.value = "crossfade";
a.mode.onchange();
await settle();
assert.deepEqual(stored()[A], { ms: 5000, name: "A" });
assert.equal(a.secs.value, "5");
assert.equal(live.audioCrossfadeMs, 5000);

// A command adds a row without touching a number being typed elsewhere.
a.secs.value = "7";
state = { context: { uri: C, metadata: { context_description: "C" } }, item: {} };
commands.get("playback-rules.gapless").run();
await settle();
assert.deepEqual(rows().map((r) => r.name), ["A", "B", "C"]);
assert.equal(a.secs.value, "7");

// Remove: focus goes to the next row, then the previous one, then the empty text; your own settings come back.
const press = (r) => (r.remove.focus(), r.remove.onclick());
press(rows()[1]);
assert.equal(document.activeElement, rows()[1].remove);
press(rows()[1]);
assert.equal(document.activeElement, rows()[0].remove);
await settle();
assert.deepEqual(live, OWN);
press(rows()[0]);
assert.equal(document.activeElement, empty);
assert.equal(empty.style.display, "");
assert.deepEqual(stored(), {});

// After leaving the page nothing is drawn any more.
cleanup();
commands.get("playback-rules.gapless").run();
assert.equal(rows().length, 0);

console.log("playback-rules-settings: ok");
