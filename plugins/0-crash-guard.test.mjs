// node plugins/0-crash-guard.test.mjs: who gets blamed, when, and what "Turn off and reload" stores.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

function start(stored) {
  const s = { now: 0, on: {}, dialogs: [], toasts: [], reloads: 0, stored, full: false };
  const ctx = {
    console: { ...console, error() {} },
    Date: { now: () => s.now },
    localStorage: {
      getItem: () => s.stored ?? null,
      setItem: (k, v) => {
        if (s.full) throw new Error("quota");
        s.stored = v;
      },
    },
    location: { reload: () => s.reloads++ },
    window: {
      addEventListener: (t, fn) => (s.on[t] = fn),
      solstice: { commands: { register() {} }, ui: { toast: (t) => s.toasts.push(t), dialog: (d) => s.dialogs.push(d) } },
    },
  };
  vm.runInNewContext(readFileSync(new URL("./0-crash-guard.js", import.meta.url), "utf8"), ctx);
  s.fail = (name, n = 6) => {
    for (let i = 0; i < n; i++) s.on.error({ filename: `https://xpui.app.spotify.com/solstice-ext/${name}`, message: "x" });
  };
  s.turnOff = () => s.dialogs[0].buttons[1].onClick();
  return s;
}

let s = start('["b.js"]');
s.fail("a.js", 5);
assert.equal(s.dialogs.length, 0, "five errors are tolerated");
s.fail("a.js", 5);
assert.equal(s.dialogs.length, 1, "asked once");
s.turnOff();
assert.deepEqual(JSON.parse(s.stored), ["b.js", "a.js"]);
assert.equal(s.reloads, 1);

s = start();
s.fail("0-crash-guard.js");
for (let i = 0; i < 9; i++) s.on.error({ filename: "https://xpui.app.spotify.com/xpui.js", message: "x", error: { stack: "at https://xpui.app.spotify.com/xpui.js:1:1" } });
for (let i = 0; i < 9; i++) s.on.unhandledrejection({ reason: undefined });
s.now = 31000;
s.fail("a.js");
assert.equal(s.dialogs.length, 0, "itself, Spotify and late errors are never blamed");

s = start("{broken");
s.fail("a.js");
s.turnOff();
assert.deepEqual(JSON.parse(s.stored), ["a.js"], "an unreadable list is replaced");

s = start();
s.fail("a.js");
s.full = true;
s.turnOff();
assert.equal(s.reloads, 0, "no reload when nothing was switched off");
assert.match(s.toasts.at(-1), /Couldn't switch off a\.js/);
console.log("0-crash-guard ok");
