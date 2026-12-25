// node plugins/keep-playing.test.mjs: which pauses are undone. Spotify's player, the watcher and the clock are fakes.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const source = readFileSync(new URL("./keep-playing.js", import.meta.url), "utf8");
const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
};

async function load({ bridge = { port: 1, token: "t" }, events = true } = {}) {
  let now = 1e12;
  const listeners = {}, stored = {};
  const emit = (name, data) => (listeners[name] ?? []).forEach((fn) => fn({ data }));
  const t = {
    call: true, status: 200, down: false, device: { isLocal: true }, resumed: 0, asked: 0, toasts: [], stored,
    state: { item: { uri: "spotify:track:a" }, isPaused: false, hasContext: true, duration: 200000, positionAsOfTimestamp: 60000, restrictions: { canResume: true }, sleepTimer: { type: 0 } },
    set(change) {
      t.state = { ...t.state, ...change };
      emit("update", t.state);
    },
    error: () => emit("error", {}),
    wait: (ms) => (now += ms),
    async outsidePause(change) {
      t.set({ isPaused: true, ...change });
      await settle();
    },
  };
  // Like Spotify's PlayerAPI: the command is announced first, then the state changes.
  const api = {
    getEvents: () => {
      if (!events) throw new Error("moved");
      return { addListener: (name, fn) => (listeners[name] ??= []).push(fn) };
    },
    async pause() {
      emit("command", { command: "pause" });
      await null;
      t.set({ isPaused: true });
    },
    async resume() {
      emit("command", { command: "play" });
      t.resumed++;
      await null;
      t.set({ isPaused: false });
    },
  };
  t.api = api;
  t.player = { api, state: () => t.state, pause: () => api.pause({ featureIdentifier: "solstice" }), resume: () => api.resume({ featureIdentifier: "solstice" }) };
  class FakeDate extends Date {
    static now = () => now;
  }
  vm.runInNewContext(source, {
    console: { warn() {} }, Date: FakeDate, AbortSignal,
    window: { solsticeBridge: bridge },
    document: { createElement: () => ({ setAttribute() {} }) },
    fetch: async (url, { headers }) => {
      t.asked++;
      assert.deepEqual([url, headers["X-Solstice-Token"]], ["http://127.0.0.1:1/call", "t"]);
      if (t.down) throw new TypeError("Failed to fetch");
      await t.during?.();
      return { ok: t.status === 200, status: t.status, json: async () => ({ discord: t.call }) };
    },
    solstice: {
      ready: Promise.resolve(),
      player: t.player,
      service: (name) => (assert.equal(name, "ConnectAPI"), { getActiveDevice: () => t.device }),
      storage: () => ({ get: (k, d) => stored[k] ?? d, set: (k, v) => (stored[k] = v) }),
      ui: { toast: (m) => t.toasts.push(m) },
      settings: { register: (s) => (t.section = s) },
    },
  });
  await settle();
  t.pageStatus = async () => {
    let p;
    t.section.render({ append: (el) => (p = el) });
    await settle();
    return p.textContent;
  };
  return t;
}
/** One outside pause in a fresh page: was it undone? */
async function undone(change, prepare) {
  const t = await load();
  await prepare?.(t);
  await t.outsidePause(change);
  return t.resumed === 1 && !t.state.isPaused;
}

assert.equal(await undone(), true, "Discord's pause");

{
  // A click, a key and a media key in Spotify all end in PlayerAPI.pause, like solstice.player and the plugins.
  for (const how of ["api", "player"]) {
    const t = await load();
    await t[how].pause();
    await settle();
    assert.deepEqual([t.resumed, t.asked, t.state.isPaused], [0, 0, true], `own pause through ${how}`);
    await t[how].resume();
    await t.outsidePause();
    assert.equal(t.resumed, 2, "Discord's pause right after your own pause and resume");
  }
}

{
  const t = await load();
  await t.outsidePause();
  t.wait(9000);
  await t.outsidePause();
  assert.deepEqual([t.resumed, t.state.isPaused], [1, true], "second pause stays");
  await t.api.resume();
  t.wait(30000);
  await t.outsidePause();
  assert.equal(t.resumed, 3, "armed again later");
}

assert.equal(await undone({}, (t) => (t.call = false)), false, "no call");
assert.equal(await undone({}, (t) => (t.device = { isLocal: false })), false, "playing on another device");
assert.equal(await undone({}, (t) => (t.device = null)), false, "no device");
assert.equal(await undone({}, (t) => (t.stored.on = false)), false, "switched off");
assert.equal(await undone({ positionAsOfTimestamp: 199500 }), false, "end of the queue");
assert.equal(await undone({ positionAsOfTimestamp: 0 }), false, "end of the queue, back at the start");
assert.equal(await undone({ item: { uri: "spotify:track:b" } }), false, "stopped at another track");
assert.equal(await undone({}, (t) => t.set({ item: { uri: "spotify:track:b" } })), true, "after a track change");
assert.equal(await undone({}, (t) => t.set({ item: { uri: "spotify:ad:x", type: "ad" } })), false, "ad");
assert.equal(await undone({ hasContext: false }), false, "nothing loaded");
assert.equal(await undone({ restrictions: { canResume: false } }), false, "Spotify doesn't allow it");
assert.equal(await undone({}, (t) => t.error()), false, "Spotify's own error");
assert.equal(
  await undone({}, (t) => (t.set({ sleepTimer: { type: 1, timestamp: 5 } }), t.set({ sleepTimer: { type: 0 } }))),
  false, "Spotify's sleep timer",
);
assert.equal(await undone({}, (t) => (t.during = () => t.api.pause())), false, "you paused while the watcher was asked");
assert.equal(await undone({}, (t) => (t.during = () => (t.device = { isLocal: false }))), false, "moved to another device meanwhile");

{
  const t = await load();
  for (let i = 0; i < 12; i++) {
    await t.outsidePause();
    t.wait(11000);
    if (t.state.isPaused) break;
  }
  assert.deepEqual([t.resumed, t.toasts.length], [5, 1], "gives up on a loop, says so once");
  t.set({ isPaused: false });
  await t.outsidePause();
  assert.equal(t.resumed, 5, "resting");
  t.wait(300000);
  t.set({ isPaused: false });
  await t.outsidePause();
  assert.equal(t.resumed, 6, "back after the rest");
}
{
  const t = await load();
  for (let i = 0; i < 40; i++) {
    await t.outsidePause();
    t.wait(30000);
  }
  assert.equal(t.resumed, 40, "Discord pausing every 30 s through a long call is no loop");
}

for (const [prepare, text] of [
  [{ bridge: null }, /needs Solstice's background watcher/],
  [{ down: true }, /isn't answering/],
  [{ status: 404 }, /older than this plugin/],
  [{ status: 500 }, /microphone/],
  [{ call: false }, /isn't in a call/],
]) {
  const t = await load("bridge" in prepare ? prepare : {});
  Object.assign(t, prepare);
  await t.outsidePause();
  assert.deepEqual([t.resumed, t.state.isPaused], [0, true]);
  assert.match(await t.pageStatus(), text);
}
{
  const t = await load();
  assert.equal(await t.pageStatus(), "Discord is in a call right now.");
  assert.equal(t.section.fields[0].get(), true, "on by default");
  t.section.fields[0].set(false);
  assert.equal(t.section.fields[0].get(), false);
}
{
  const t = await load({ events: false });
  assert.match(await t.pageStatus(), /doesn't tell plugins who paused/);
}
console.log("keep-playing ok");
