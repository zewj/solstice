// node plugins/volume-per-track.test.mjs: runs volume-per-track.js against a fake player.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

let volume = 0.5;
let onChange;
const mem = new Map([["offsets", JSON.stringify({ loud: 0.2, quiet: -0.2 })]]);

vm.runInNewContext(readFileSync(new URL("./volume-per-track.js", import.meta.url), "utf8"), {
  console,
  solstice: {
    ready: Promise.resolve(),
    playback: { getVolume: async () => volume, setVolume: async (v) => void (volume = v) },
    player: { onChange: (fn) => (onChange = fn), state: () => null },
    storage: () => ({
      get: (k, d) => (mem.has(k) ? JSON.parse(mem.get(k)) : d),
      set: (k, v) => mem.set(k, JSON.stringify(v)),
      remove: (k) => mem.delete(k),
    }),
    commands: { register: () => {} },
    ui: { toast: () => {} },
  },
});
const settle = () => new Promise((r) => setTimeout(r));
await settle();
const play = async (...uris) => {
  for (const uri of uris) onChange({ item: { uri } });
  await settle();
};
const near = (want) => assert.ok(Math.abs(volume - want) < 1e-9, `volume ${volume}, wanted ${want}`);

await play("loud");
near(0.7);
await play("quiet", "loud", "plain"); // fast skips
near(0.5);

// Your own change during an offset track carries over to your normal volume.
await play("loud");
volume = 0.8;
await play("plain");
near(0.6);

// At volume 0 an offset track stays silent.
volume = 0;
await play("loud");
near(0);

// Muted during an offset track, unmuted during another: back to your normal volume, not the offset one.
volume = 0.5;
await play("plain", "loud");
near(0.7);
volume = 0;
await play("plain", "loud");
near(0);
volume = 0.7;
await play("plain");
near(0.5);

// Same, but you pick a new level instead of unmuting: that level is your normal.
await play("loud");
volume = 0;
await play("plain");
volume = 0.3;
await play("other");
near(0.3);

// An offset that lands on 0 by itself is still undone.
volume = 0.1;
await play("quiet");
near(0);
await play("plain");
near(0.1);
console.log("ok");
