// node plugins/snippet-runner.test.mjs: startup-loop guard, and that a failed save or a delete loses nothing.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const el = () => ({ style: {}, dataset: {}, kids: [], value: "", append(...k) { this.kids.push(...k); }, appendChild(k) { this.kids.push(k); }, focus() {}, remove() {} });

async function start(mem) {
  const s = { mem, full: false, toasts: [], commands: {}, dialogs: [], timers: [], ran: [] };
  // The dialog body: setting innerHTML gives fresh, empty form fields, like the real one.
  const body = () => {
    let parts = {};
    return Object.defineProperty({ ...el(), querySelector: (q) => (parts[q] ??= el()) }, "innerHTML", { set: () => (parts = {}) });
  };
  const ctx = {
    console: { ...console, error() {} },
    ran: s.ran,
    setTimeout: (fn) => s.timers.push(fn),
    document: { body: el(), createElement: (t) => (t === "div" ? (s.body = body()) : el()), querySelectorAll: () => [] },
    solstice: {
      ready: Promise.resolve(),
      storage: () => ({
        get: (k, d) => (k in mem ? JSON.parse(mem[k]) : d),
        set: (k, v) => {
          if (s.full) throw new Error("quota");
          mem[k] = JSON.stringify(v);
        },
        remove: (k) => delete mem[k],
      }),
      commands: { register: (c) => (s.commands[c.id] = c) },
      ui: {
        toast: (t) => s.toasts.push(t),
        button: (label, primary, onClick) => ({ label, onClick }),
        dialog: (d) => (s.dialogs.push(d), { el: d.body.querySelector ? d.body : el() }),
      },
    },
  };
  vm.runInNewContext(readFileSync(new URL("./snippet-runner.js", import.meta.url), "utf8"), ctx);
  await new Promise((r) => setImmediate(r));
  s.saved = () => JSON.parse(mem.snippets);
  s.field = (k) => s.body.querySelector(`#solstice-snip-${k}`);
  s.click = (label, i = 0) => {
    const row = s.body.querySelector("ul").kids[i];
    [...(row?.kids ?? []), ...s.body.querySelector(".actions").kids].find((b) => b.label === label).onClick();
  };
  return s;
}
const snip = (id, extra) => ({ id, name: id, kind: "js", code: `ran.push("${id}")`, auto: false, ...extra });

// Three starts that never reach the 10 s timer, then one start sits out, then it runs again.
const mem = { snippets: JSON.stringify([snip("a", { auto: true }), snip("b")]) };
for (let i = 0; i < 3; i++) assert.deepEqual((await start(mem)).ran, ["a"]);
let s = await start(mem);
assert.deepEqual(s.ran, []);
assert.match(s.toasts[0], /skipped/);
s = await start(mem);
assert.deepEqual(s.ran, ["a"]);
s.timers[0]();
assert.equal("unsettledStarts" in mem, false, "a start that lasted clears the count");

// Full storage: nothing changes and the form keeps its text, so a second click can't add it twice.
s.commands["snippet-runner.manage"].run();
s.field("name").value = "new";
s.field("kind").value = "js";
s.field("code").value = "1";
s.full = true;
s.click("Add snippet");
assert.match(s.toasts.at(-1), /couldn't be saved/);
assert.equal(s.field("code").value, "1");
s.full = false;
s.click("Add snippet");
assert.deepEqual(s.saved().map((x) => x.name), ["a", "b", "new"]);

// Deleting one snippet keeps the text being typed for another.
s.field("name").value = "draft";
s.click("Delete", 1);
s.dialogs.at(-1).buttons[1].onClick(() => {});
assert.deepEqual(s.saved().map((x) => x.name), ["a", "new"]);
assert.equal(s.field("name").value, "draft");

// Changing the type switches it off, and the leftover run command doesn't run CSS as code.
s.click("Edit", 0);
s.field("kind").value = "css";
s.click("Save changes");
assert.deepEqual([s.saved()[0].kind, s.saved()[0].auto], ["css", false]);
s.commands["snippet-runner.run.a"].run();
assert.match(s.toasts.at(-1), /is CSS now/);
console.log("snippet-runner ok");
