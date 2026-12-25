// node plugins/focus-mode-settings.test.mjs: focus-mode.js settings on the Solstice page, against a fake solstice.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const src = readFileSync(new URL("./focus-mode.js", import.meta.url), "utf8");
const settle = () => new Promise((r) => setImmediate(r));
const element = (tag) => ({ tag, style: {}, append() {}, setAttribute() {} });

async function boot({ mem = new Map(), settings = true } = {}) {
  const app = { mem, cmds: {}, toasts: [], plays: [], inputs: [], refreshed: 0, playing: null };
  const solstice = {
    ready: Promise.resolve(),
    player: { play: async (uri) => void app.plays.push(uri), state: () => app.playing },
    storage: () => ({
      get: (k, d) => (mem.has(k) ? JSON.parse(mem.get(k)) : d),
      set: (k, v) => mem.set(k, JSON.stringify(v)),
      remove: (k) => mem.delete(k),
    }),
    commands: { register: (c) => (app.cmds[c.id] = c) },
    ui: { toast: (t) => app.toasts.push(t), button: () => element("button"), dialog: (d) => (app.dialog = d) },
  };
  if (settings) solstice.settings = { register: (s) => ((app.section = s), { refresh: () => app.refreshed++ }) };
  vm.runInNewContext(src, {
    solstice,
    console,
    setInterval() {},
    document: {
      createElement: (t) => {
        const el = element(t);
        if (t === "input") app.inputs.push(el);
        return el;
      },
    },
  });
  await settle();
  app.field = (label) => app.section.fields.find((f) => f.label === label);
  app.config = () => JSON.parse(mem.get("config") ?? "null");
  return app;
}

// Defaults, round trip, and the playlists and lengths are used by the next start.
let app = await boot();
assert.equal(app.section.file, "focus-mode.js");
assert.deepEqual([...app.section.hideCommands], ["focus-mode.setup"]);
assert.ok(app.cmds["focus-mode.setup"]);
const focus = app.field("Focus playlist");
const brk = app.field("Break playlist");
const focusMin = app.field("Focus minutes");
const breakMin = app.field("Break minutes");
assert.deepEqual([focus.get(), brk.get(), focusMin.get(), breakMin.get()], ["", "", 25, 5]);
focus.set("https://open.spotify.com/playlist/abc?si=1");
assert.deepEqual(app.config(), { focus: "spotify:playlist:abc", break: "", focusMin: 25, breakMin: 5 });
brk.set("spotify:album:def");
focusMin.set(50);
breakMin.set(10);
assert.deepEqual([focus.get(), brk.get(), focusMin.get(), breakMin.get()], ["spotify:playlist:abc", "spotify:album:def", 50, 10]);
app.cmds["focus-mode.start"].run();
await settle();
assert.deepEqual(app.plays, ["spotify:playlist:abc"]);
const left = JSON.parse(app.mem.get("session")).endsAt - Date.now();
assert.ok(left > 49 * 60000 && left <= 50 * 60000);

// A running phase keeps its length.
const session = app.mem.get("session");
focusMin.set(30);
assert.equal(app.mem.get("session"), session);

// Invalid values are refused and nothing is stored.
const before = app.mem.get("config");
assert.throws(() => focus.set("hello"), /Focus playlist needs a Spotify link/);
assert.throws(() => brk.set(""), /Break playlist needs a Spotify link/);
assert.throws(() => focusMin.set(241), /from 1 to 240/);
assert.throws(() => breakMin.set(0), /from 1 to 120/);
assert.throws(() => breakMin.set(NaN), /from 1 to 120/);
assert.equal(app.mem.get("config"), before);

// "Use what's playing".
const use = app.field("Break playlist from the player");
assert.throws(() => use.run(), /Nothing is playing/);
app.playing = { context: { uri: "spotify:playlist:now" } };
assert.equal(use.run(), "Saved.");
assert.equal(brk.get(), "spotify:playlist:now");
app.playing = { context: { uri: "spotify:user:me:collection" } };
assert.throws(() => use.run(), /Break playlist needs/);
assert.equal(brk.get(), "spotify:playlist:now");

// The dialog saves through the same checks and refreshes the page.
app.cmds["focus-mode.setup"].run();
let closed = 0;
const press = () => app.dialog.buttons[1].onClick(() => closed++);
assert.equal(app.inputs[2].value, 30);
app.inputs[0].value = "nope";
press();
assert.deepEqual([closed, app.refreshed, focus.get()], [0, 0, "spotify:playlist:abc"]);
app.inputs[0].value = "spotify:playlist:new";
app.inputs[2].value = "45";
press();
assert.deepEqual([closed, app.refreshed, focus.get(), focusMin.get()], [1, 1, "spotify:playlist:new", 45]);

// Values stored by earlier versions still read; a loader without the settings API still works.
const old = new Map([["config", JSON.stringify({ focus: "spotify:playlist:a", break: "spotify:playlist:b", focusMin: 300, breakMin: 7 })]]);
app = await boot({ mem: old });
assert.equal(app.field("Focus minutes").get(), 300);
app.field("Break minutes").set(8);
assert.deepEqual(app.config(), { focus: "spotify:playlist:a", break: "spotify:playlist:b", focusMin: 300, breakMin: 8 });
app = await boot({ mem: old, settings: false });
assert.ok(app.cmds["focus-mode.start"]);
app.cmds["focus-mode.setup"].run();
app.inputs[2].value = "20";
app.dialog.buttons[1].onClick(() => {});
assert.equal(app.config().focusMin, 20);

console.log("focus-mode settings: ok");
