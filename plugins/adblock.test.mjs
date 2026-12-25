// node plugins/adblock.test.mjs: slots are switched off and stay off, and a changed Spotify doesn't break the plugin.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const src = readFileSync(new URL("./adblock.js", import.meta.url), "utf8");
const tick = () => new Promise((r) => setTimeout(r));

async function load({ connector = true, settings = true, refuse } = {}) {
  const t = { calls: [], subs: {}, toasts: [], warnings: 0, errors: 0, styles: [] };
  const log = (name, slot, extra) => {
    t.calls.push([name, slot, extra]);
    return slot === refuse ? Promise.reject(new Error("unknown slot")) : Promise.resolve({});
  };
  class Settings {
    static SERVICE_ID = "spotify.ads.esperanto.proto.Settings";
    getSlotSettings(m) { return log("getSlotSettings", m.slotId); }
    updateSlotEnabled(m) { assert.equal(this, client); return log("enabled", m.slotId, m.enabled); }
  }
  const client = new Settings();
  t.connector = {
    getSlotSettings: (slotId) => client.getSlotSettings({ slotId }),
    enableSlot: (slotId) => client.updateSlotEnabled({ slotId, enabled: true }),
    updateAdServerEndpoint: ([slot], url) => log("endpoint", slot, url),
    clearSlot: (slot) => log("clear", slot),
    subscribeToSlot: (slot, fn) => ((t.subs[slot] = fn), { cancel() {} }),
  };
  // Sources as they look in Spotify's snapshot; the first is a user of the connector, not the connector itself.
  const m = {
    1: () => "adsCoreConnector:e",
    ...(connector && { 2: () => "adsCoreConnector:I updateAdServerEndpoint(e,t)" }),
    ...(settings && { 3: () => "spotify.ads.esperanto.proto.Settings" }),
  };
  const exports = { 1: {}, 2: { adsCoreConnector: t.connector, l: {} }, 3: { x: undefined, B3: Settings } };
  const solstice = {
    ready: Promise.resolve(),
    require: Object.assign((id) => exports[id], { m }),
    findSource: (re) => Object.keys(m).filter((id) => re.test(m[id].toString())),
    player: { onChange: (fn) => (t.play = (uri) => fn({ item: { uri } })) },
    ui: { toast: (s) => t.toasts.push(s) },
  };
  const document = { createElement: () => ({}), body: { appendChild: (el) => t.styles.push(el) } };
  vm.runInNewContext(src, { solstice, document, console: { warn: () => t.warnings++, error: () => t.errors++ } });
  await tick();
  t.of = (name, slot) => t.calls.filter((c) => c[0] === name && c[1] === slot);
  return t;
}

// Every slot is redirected, disabled and cleared at start; finding the client doesn't reach Spotify.
let t = await load();
const slots = Object.keys(t.subs);
assert.equal(slots.length, 16);
for (const s of slots) {
  assert.match(t.of("endpoint", s)[0][2], /^http:\/\/127\.0\.0\.1:9\//);
  assert.equal(t.of("enabled", s)[0][2], false);
  assert.equal(t.of("clear", s).length, 1);
}
assert.equal(t.of("getSlotSettings", "stream").length, 0);
t.connector.getSlotSettings("stream");
assert.equal(t.of("getSlotSettings", "stream").length, 1, "the original method is back");
assert.match(t.styles[0].textContent, /home-ads-container/);

// Spotify enabling a slot again is turned into disabling it.
t.connector.enableSlot("hpto");
assert.equal(t.of("enabled", "hpto").at(-1)[2], false);

// A waiting ad is cleared; the discard that follows (and an empty event) is ignored.
t.subs.stream({ adSlotEvent: { eventType: 0 } });
await tick();
assert.equal(t.of("clear", "stream").length, 2);
t.subs.stream({ adSlotEvent: { eventType: 2 } });
t.subs.stream({});
await tick();
assert.equal(t.of("clear", "stream").length, 2);

// Again on a new track, not on pause/resume of the same one.
t.play("spotify:track:a");
t.play("spotify:track:a");
assert.equal(t.of("clear", "preroll").length, 2);
assert.deepEqual([t.toasts.length, t.warnings, t.errors], [0, 0, 0]);

// One refused slot: a single warning, the others are still blocked.
t = await load({ refuse: "stream" });
assert.equal(t.warnings, 1);
assert.equal(t.of("clear", "podcast-midroll-5").length, 1);

// A Spotify update moved the settings client: still redirects and clears, and says so.
t = await load({ settings: false });
assert.equal(t.toasts.length, 1);
assert.equal(t.of("clear", "stream").length, 1);
assert.equal(t.of("enabled", "stream").length, 0);

// No connector at all: says so and stops.
t = await load({ connector: false });
assert.equal(t.toasts.length, 1);
assert.equal(t.calls.length, 0);
console.log("adblock: ok");
