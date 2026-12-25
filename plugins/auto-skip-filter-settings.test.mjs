// node plugins/auto-skip-filter-settings.test.mjs: the settings on the Solstice page, with and without the settings API.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const src = readFileSync(new URL("./auto-skip-filter.js", import.meta.url), "utf8");
async function load(rules, withSettings = true) {
  const t = { saved: rules === undefined ? {} : { rules }, cmds: {}, nexts: 0, refreshed: 0, toasts: [], dialog: null };
  const element = () => ({ style: {}, append() {}, focus() {} });
  const solstice = {
    ready: Promise.resolve(),
    storage: () => ({ get: (k, d) => t.saved[k] ?? d, set: (k, v) => (t.saved[k] = JSON.parse(JSON.stringify(v))) }),
    player: { onChange: (fn) => (t.play = (item) => fn({ item, isPaused: false })), next: () => t.nexts++ },
    commands: { register: (c) => (t.cmds[c.id] = c) },
    ui: { toast: (s) => t.toasts.push(s), dialog: (d) => (t.dialog = d) },
  };
  if (withSettings) solstice.settings = { register: (s) => ((t.section = s), { refresh: () => t.refreshed++ }) };
  vm.runInNewContext(src, { console, solstice, document: { createElement: element } });
  await new Promise((r) => setTimeout(r));
  t.field = (label) => t.section.fields.find((f) => f.label === label);
  return t;
}
const track = (id, name = "Song", sec = 200) => ({ uri: `spotify:track:${id}`, name, artists: [{ name: "Band" }], duration: { milliseconds: sec * 1000 } });

// Defaults, then a round trip of every field.
let t = await load();
assert.equal(t.section.file, "auto-skip-filter.js");
assert.deepEqual(Array.from(t.section.fields, (f) => f.get()), [true, "", "", false, 0, 0]);
for (const [i, v] of [false, "remix", "band", true, 30, 600].entries()) {
  t.section.fields[i].set(v);
  assert.equal(t.section.fields[i].get(), v);
}
assert.deepEqual(t.saved.rules, { on: false, title: "remix", artist: "band", explicit: true, minSec: 30, maxSec: 600 });
for (const id of t.section.hideCommands) assert.ok(t.cmds[id], id);

// Live: a rule set while a track plays counts for that track on the next player event.
t = await load();
t.play(track("a", "Song (Remix)"));
assert.equal(t.nexts, 0);
t.field("Title keywords").set("remix");
t.play(track("a", "Song (Remix)"));
assert.equal(t.nexts, 1);

// Limits that would skip everything, or make no sense, are refused and not stored.
t.field("Skip tracks shorter than").set(300);
assert.throws(() => t.field("Skip tracks longer than").set(200), /every track would be skipped/);
assert.throws(() => t.field("Skip tracks shorter than").set(-1), /0 or more/);
assert.deepEqual([t.saved.rules.minSec, t.saved.rules.maxSec], [300, 0]);
t.field("Skip tracks longer than").set(300);

// Old partial rules are read; ones with crossed limits can still be edited and repaired.
t = await load({ title: "live", minSec: 300, maxSec: 200 });
assert.equal(t.field("Skip matching tracks").get(), true);
t.field("Title keywords").set("demo");
t.field("Skip tracks longer than").set(0);
assert.deepEqual([t.saved.rules.title, t.saved.rules.maxSec], ["demo", 0]);

// The command refreshes the page.
const before = t.refreshed;
t.cmds["auto-skip-filter.toggle"].run();
assert.equal(t.field("Skip matching tracks").get(), false);
assert.ok(t.refreshed > before);

// The dialog saves through the same check and stays open when it is refused.
t = await load({ minSec: 300, maxSec: 200 });
t.cmds["auto-skip-filter.edit"].run();
let closed = false;
t.dialog.buttons[1].onClick(() => (closed = true));
assert.equal(closed, false);
assert.match(t.toasts.at(-1), /not saved/);

// Without the settings API the plugin still works.
t = await load({ title: "song" }, false);
t.cmds["auto-skip-filter.toggle"].run();
t.play(track("b"));
assert.equal(t.nexts, 0);
console.log("auto-skip-filter settings: ok");
