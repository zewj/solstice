// node plugins/volume-per-track.test.mjs: runs volume-per-track.js against a fake player.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

let volume = 0.5;
let onChange;
let now = 1_000_000;
let timers = [];
const mem = new Map([["volume-per-track.offsets", JSON.stringify({ loud: 0.2, quiet: -0.2 })]]);

vm.runInNewContext(readFileSync(new URL("./volume-per-track.js", import.meta.url), "utf8"), {
  console,
  Date: { now: () => now },
  setTimeout: (fn) => timers.push(fn),
  solstice: {
    ready: Promise.resolve(),
    playback: { getVolume: async () => volume, setVolume: async (v) => void (volume = v) },
    player: { onChange: (fn) => (onChange = fn), state: () => null },
    storage: (ns) => ({
      get: (k, d) => (mem.has(`${ns}.${k}`) ? JSON.parse(mem.get(`${ns}.${k}`)) : d),
      set: (k, v) => mem.set(`${ns}.${k}`, JSON.stringify(v)),
      remove: (k) => mem.delete(`${ns}.${k}`),
    }),
    commands: { register: () => {} },
    ui: { toast: () => {} },
  },
});
const settle = () => new Promise((r) => setImmediate(r)); // after every pending promise; setTimeout costs up to 15 ms a call on Windows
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

// Another plugin's fade: track changes wait, then the current track gets its volume.
const seconds = async (n) => {
  for (; n > 0; n--) {
    now += 1000;
    for (const fn of timers.splice(0)) fn();
    await settle();
  }
};
for (const key of ["sleep-timer-plus.restoreVolume", "alarm-clock.rampTarget"]) {
  for (const [from, to, end] of [["loud", "plain", 0.5], ["plain", "loud", 0.7], ["plain", "other", 0.5]]) {
    volume = 0.5;
    await play("reset", from);
    const before = volume;
    mem.set(key, JSON.stringify(before));
    volume = 0.1;
    await play("quiet", to);
    near(0.1);
    await seconds(50);
    near(0.1);
    mem.delete(key);
    await seconds(1);
    volume = before; // lands after the key is gone
    await seconds(1);
    near(end);
    await play("reset");
    near(0.5);
    await seconds(3);
  }
}

// A key left by a crash holds the volume back for a while, not for good.
mem.set("alarm-clock.rampTarget", "0.5");
await play("loud");
near(0.5);
await seconds(160);
near(0.7);
await play("plain");
near(0.5);
await play("loud");
near(0.7);
console.log("ok");
