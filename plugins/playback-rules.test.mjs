// node plugins/playback-rules.test.mjs: your own crossfade/gapless/Automix values must come back after any rule.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const src = readFileSync(new URL("./playback-rules.js", import.meta.url), "utf8");
const OWN = { audioCrossfadeMs: 3000, audioCrossfade: false, gapless: true, autoMix: true };
const A = "spotify:playlist:a";
const B = "spotify:playlist:b";
const settle = () => new Promise((r) => setTimeout(r, 5));

async function start({ live = { ...OWN }, mem = new Map() } = {}) {
  let onChange;
  const env = { live, mem, state: null, failOn: null };
  mem.set("playback-rules.migrated", "true");
  mem.set("playback-rules.rules", JSON.stringify({ [A]: { ms: 5000, name: "A" }, [B]: { gapless: true, name: "B" } }));
  const playback = Object.fromEntries(Object.keys(OWN).map((k) => [k, {
    getValue: async () => env.live[k],
    setValue: async (v) => {
      if (env.failOn === k) throw new Error("setValue failed");
      env.live[k] = v;
    },
  }]));
  vm.runInNewContext(src, {
    console: { warn() {} },
    solstice: {
      ready: Promise.resolve(),
      platform: { getSettingsAPI: () => ({ playback }) },
      player: { onChange: (fn) => (onChange = fn), state: () => env.state },
      storage: (ns) => ({
        get: (k, d) => (mem.has(`${ns}.${k}`) ? JSON.parse(mem.get(`${ns}.${k}`)) : d),
        set: (k, v) => mem.set(`${ns}.${k}`, JSON.stringify(v)),
        remove: (k) => mem.delete(`${ns}.${k}`),
      }),
      commands: { register() {} },
      ui: { toast() {} },
    },
  });
  await settle();
  env.go = async (uri) => {
    env.state = { context: { uri }, item: {} };
    onChange(env.state);
    await settle();
  };
  return env;
}

// Rule, other rule, no rule.
let e = await start();
await e.go(A);
assert.deepEqual(e.live, { ...OWN, audioCrossfade: true, audioCrossfadeMs: 5000 });
await e.go(B);
assert.deepEqual(e.live, { ...OWN, audioCrossfade: false, autoMix: false });
await e.go("spotify:playlist:none");
assert.deepEqual(e.live, OWN);

// Closed while a rule was on: the next start restores.
e = await start();
await e.go(A);
e = await start({ live: e.live, mem: e.mem });
assert.deepEqual(e.live, OWN);

// Switching rules stopped halfway: the half-applied values are not mistaken for your own.
for (const [from, to] of [[A, B], [B, A]]) {
  for (const failOn of Object.keys(OWN)) {
    e = await start();
    await e.go(from);
    e.failOn = failOn;
    await e.go(to);
    e = await start({ live: e.live, mem: e.mem });
    assert.deepEqual(e.live, OWN, `${to} ${failOn}`);
  }
}

// A failed apply is tried again on the next track of the same playlist.
e = await start();
e.failOn = "audioCrossfade";
await e.go(A);
e.failOn = null;
await e.go(A);
assert.equal(e.live.audioCrossfade, true);

// A setting changed while a rule is on is kept, also when another rule comes in between.
e = await start();
await e.go(A);
e.live.autoMix = false;
await e.go(B);
await e.go(null);
assert.deepEqual(e.live, { ...OWN, autoMix: false });

console.log("playback-rules: ok");
