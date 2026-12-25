// node plugins/eq-presets-settings.test.mjs: the preset field on the Solstice page.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const src = readFileSync(new URL("./eq-presets.js", import.meta.url), "utf8");
const settle = () => new Promise((r) => setTimeout(r, 5));

async function start({ mem = new Map(), withSettings = true } = {}) {
  const env = { mem, on: false, gains: {}, bands: 6, device: { id: "speakers" }, toasts: [], commands: new Map(), refreshed: 0 };
  vm.runInNewContext(src, {
    console: { warn() {} },
    setInterval: (fn) => (env.tick = fn),
    solstice: {
      ready: Promise.resolve(),
      platform: {
        getEqualizerAPI: () => ({
          getFilters: async () => Array.from({ length: env.bands }, (_, key) => ({ key })),
          setFilterGain: (key, dB) => (env.gains[key] = dB),
          setEnabledState: (on) => (env.on = on),
        }),
        getAudioOutputDevicesAPI: () => ({ getDefaultDevice: async () => env.device }),
      },
      storage: (ns) => ({
        get: (k, d) => (mem.has(`${ns}.${k}`) ? JSON.parse(mem.get(`${ns}.${k}`)) : d),
        set: (k, v) => mem.set(`${ns}.${k}`, JSON.stringify(v)),
        remove: (k) => mem.delete(`${ns}.${k}`),
      }),
      commands: { register: (c) => env.commands.set(c.id, c) },
      ui: { toast: (t) => env.toasts.push(t) },
      ...(withSettings && { settings: { register: (s) => ((env.section = s), { refresh: () => env.refreshed++ }) } }),
    },
  });
  await settle();
  env.field = env.section?.fields[0];
  return env;
}
const gains = (e) => Object.values(e.gains);

// Round trip, applied at once, without a toast.
let e = await start();
assert.equal(e.section.file, "eq-presets.js");
assert.equal(await e.field.get(), "");
for (const { value } of e.field.options.filter((o) => o.value)) {
  await e.field.set(value);
  assert.equal(await e.field.get(), value);
}
await e.field.set("bass");
assert.equal(e.on, true);
assert.deepEqual(gains(e), [6, 4, 1, 0, 0, 0]);
assert.equal(e.mem.get("eq-presets.device:speakers"), '"bass"');
await e.field.set("");
assert.equal(e.on, false);
assert.equal(e.mem.size, 0);
assert.deepEqual(e.toasts, []);

// Every hidden command exists, and a command shows up in the field.
assert.deepEqual([...e.section.hideCommands].sort(), [...e.commands.keys()].sort());
await e.commands.get("eq-presets.vocal").run();
assert.equal(await e.field.get(), "vocal");
assert.deepEqual([e.refreshed, e.toasts.at(-1)], [1, "EQ set to vocal"]);
await e.commands.get("eq-presets.off").run();
assert.deepEqual([await e.field.get(), e.refreshed, e.toasts.at(-1)], ["", 2, "EQ off"]);

// Refused: unknown names, an equalizer with other bands, no device to remember the preset for.
await assert.rejects(e.field.set("loud"), /no such preset/);
await assert.rejects(e.field.set("constructor"), /no such preset/);
e.bands = 10;
await assert.rejects(e.field.set("bass"), /changed shape/);
assert.deepEqual([e.on, e.mem.size], [false, 0]);
e.bands = 6;
e.device = null;
await assert.rejects(e.field.set("bass"), /didn't name the output device/);
assert.equal(e.on, true);
assert.equal(await e.field.get(), "");

// Values stored earlier are read; switching device applies its preset and refreshes the field.
e = await start({ mem: new Map([["eq-presets.device:phones", '"treble"'], ["eq-presets.device:tv", '"gone"']]) });
e.device = { id: "phones" };
await e.tick();
await settle();
assert.equal(await e.field.get(), "treble");
assert.deepEqual(gains(e), [0, 0, 0, 1, 4, 6]);
assert.equal(e.refreshed, 1);
e.device = { id: "tv" };
assert.equal(await e.field.get(), "");

// A loader without settings.
e = await start({ withSettings: false });
await e.commands.get("eq-presets.flat").run();
assert.equal(e.toasts.at(-1), "EQ set to flat");

console.log("eq-presets-settings: ok");
