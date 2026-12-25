// node plugins/floating-lyrics.test.mjs: opening, line choice, error toasts and cleanup on pagehide, with a stub PiP window.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const el = () => ({ textContent: "", style: {}, children: [], append(...c) { this.children.push(...c); }, setAttribute() {}, getAttribute: () => "en" });
const toasts = [];
const commands = {};
const timers = new Set();
let unsubscribed = 0;
let state = null;
let request = null; // per-test requestWindow
const window = {};
const ctx = {
  console: { ...console, warn() {} },
  window,
  Promise,
  Date,
  getComputedStyle: () => ({ fontFamily: "Test Sans" }),
  document: { documentElement: el(), body: el() },
  solstice: {
    ready: Promise.resolve(),
    commands: { register: (c) => (commands[c.id] = c) },
    ui: { toast: (t) => toasts.push(t) },
    player: { state: () => state, onChange: () => () => unsubscribed++ },
  },
};
vm.runInNewContext(readFileSync(new URL("./floating-lyrics.js", import.meta.url), "utf8"), ctx);
await new Promise((r) => setImmediate(r));
const run = () => commands["floating-lyrics.open"].run();

// No lyrics plugin, no PiP API, a refused request: each says why.
window.documentPictureInPicture = { requestWindow: () => request() };
await run();
assert.match(toasts.pop(), /turn on the Lyrics plugin/);
delete window.documentPictureInPicture;
window.solsticeLyrics = { get: async () => ({ synced: [{ ms: 1000, text: "one" }, { ms: 5000, text: "two" }, { ms: 9000, text: "" }], plain: "one\ntwo" }) };
await run();
assert.match(toasts.pop(), /can't open floating windows/);
window.documentPictureInPicture = { requestWindow: (o) => request(o) };
request = () => Promise.reject(Object.assign(new Error("no activation"), { name: "NotAllowedError" }));
await run();
assert.match(toasts.pop(), /run the command again/);

// Opens 360x220. Nothing playing says so; then the current line big and the next one dimmed.
let listeners = {};
let asked;
const doc = { title: "", documentElement: el(), head: el(), body: el(), createElement: el };
const win = {
  // Only the floating window has timers here: the page's own are throttled while Spotify is minimized.
  setInterval: (fn, ms) => { const id = setInterval(fn, ms); timers.add(id); return id; },
  clearInterval: (id) => { clearInterval(id); timers.delete(id); },
  document: doc, closed: false, focus() {}, matchMedia: () => ({ matches: true }), addEventListener: (t, f) => (listeners[t] = f) };
request = (o) => ((asked = o), Promise.resolve(win));
state = null;
await run();
assert.equal(doc.body.children[2].textContent, "Nothing playing.");
state = { item: { uri: "spotify:track:a", name: "A", artists: [{ name: "B" }] }, isPaused: true, positionAsOfTimestamp: 6000, timestamp: Date.now() };
await run(); // already open: focuses it, the timer picks up the new track
assert.deepEqual({ ...asked }, { width: 360, height: 220 });
await new Promise((r) => setTimeout(r, 300));
const [cur, next, note] = doc.body.children;
assert.equal(cur.textContent, "two");
assert.equal(next.textContent, "");
assert.equal(note.textContent, "");
assert.equal(timers.size, 1, "one 250 ms timer while open");

// Playing: position moves with the clock from positionAsOfTimestamp.
state = { ...state, isPaused: false, positionAsOfTimestamp: 0, timestamp: Date.now() - 2000 };
await new Promise((r) => setTimeout(r, 300));
assert.equal(cur.textContent, "one");
assert.equal(next.textContent, "two");

// Closing the window stops the timer and the player subscription.
listeners.pagehide();
assert.equal(timers.size, 0);
assert.equal(unsubscribed, 1);
console.log("floating-lyrics tests passed");
