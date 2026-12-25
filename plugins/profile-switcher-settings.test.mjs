// node plugins/profile-switcher-settings.test.mjs: the profile list on the Solstice page, sharing solstice.disabled with the loader's switches.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";

class El {
  constructor(tag) { Object.assign(this, { tag, style: {}, children: [], attrs: {}, textContent: "", value: "" }); }
  append(...els) { this.children.push(...els); }
  replaceChildren(...els) { this.children = els; }
  setAttribute(k, v) { this.attrs[k] = v; }
  focus() { document.activeElement = this; }
  all(tag) { return this.children.flatMap((c) => [...(c.tag === tag ? [c] : []), ...c.all(tag)]); }
  querySelectorAll(tag) { return this.all(tag); }
}
const document = { createElement: (tag) => new El(tag), activeElement: null };
const data = { "solstice.profiles.all": JSON.stringify({ gym: ["a.js", "gone.js"] }) }; // stored by an earlier version
let full = false;
const localStorage = {
  getItem: (k) => data[k] ?? null,
  setItem(k, v) { if (full) throw new Error("storage is full"); data[k] = v; },
};
let reloads = 0;
let answer = true;
let dialog;
const toasts = [];
const files = ["a.js", "b.js", "c.js", "profile-switcher.js"];
const ctx = vm.createContext({ console, document, localStorage, solsticeFiles: files, location: { reload: () => reloads++ } });
ctx.window = ctx;

// The loader's own switch code, so this fails if the two ever stop agreeing.
const code = buildSync({
  stdin: { contents: `export * from "./settings"; export { commands, onChanged, storage } from "./ui";`, resolveDir: fileURLToPath(new URL("../loader", import.meta.url)), loader: "ts" },
  bundle: true, format: "iife", globalName: "loader", write: false,
}).outputFiles[0].text;
vm.runInContext(code, ctx);
const { loader } = ctx;
ctx.solstice = {
  ready: Promise.resolve(),
  storage: loader.storage,
  commands: loader.commands,
  settings: { register: loader.registerSettings },
  ui: { toast: (t) => toasts.push(t), confirm: async () => answer, dialog: (d) => ((dialog = d), { el: { lastChild: { style: {} } }, close() {} }) },
};
vm.runInContext(readFileSync(new URL("./profile-switcher.js", import.meta.url), "utf8"), ctx);
const settle = () => new Promise((r) => setImmediate(r));
await settle();

const [section] = loader.sectionsOf("profile-switcher.js");
assert.equal([...section.hideCommands].join(), "profiles.save,profiles.switch,profiles.delete");
const page = new El("div");
const leave = section.render(page);
const [input] = page.all("input");
const status = page.all("p").find((p) => p.attrs.role === "status");
const buttons = () => page.all("button");
const press = async (name) => {
  const b = buttons().find((x) => (x.attrs["aria-label"] ?? x.textContent) === name);
  assert.ok(b, `no button ${name}`);
  b.onclick();
  await settle();
};
const stored = () => JSON.parse(data["solstice.profiles.all"]);
const off = () => [...loader.disabled()].sort().join();
let shown = off(); // what the page's switches show: read again on every change, like loader/page.ts
loader.onChanged(() => (shown = off()));

assert.ok(buttons().some((b) => b.attrs["aria-label"] === "Delete gym"), "old profiles are listed");
assert.ok(!buttons().some((b) => b.attrs["aria-label"] === "Delete everything"), "the built-in one can't be deleted");

// Saving takes the switches as they are now, not as they were when the list was drawn.
loader.setEnabled("b.js", false);
await press("Save current set");
assert.equal(status.textContent, "Enter a profile name.");
input.value = " work ";
await press("Save current set");
assert.deepEqual(stored(), { gym: ["a.js", "gone.js"], work: ["b.js"] });
assert.equal(input.value, "");
loader.setEnabled("c.js", false);
input.value = "work";
answer = false;
await press("Save current set");
assert.deepEqual(stored().work, ["b.js"], "replace declined");
answer = true;

// Switching replaces the whole list, and the page's switches show it before the reload.
await press("Switch and reload: gym");
assert.equal(off(), "a.js");
assert.equal(shown, "a.js", "the page was told to read the list again");
assert.equal(reloads, 1);
loader.setEnabled("b.js", false); // a click that still lands before the page goes away
assert.equal(off(), "a.js,b.js", "adds to the new profile, doesn't bring the old set back");

// Profile switcher itself was just switched off on the page: a profile must not turn it back on.
loader.setEnabled("profile-switcher.js", false);
await press("Switch and reload: everything");
assert.equal(off(), "profile-switcher.js");
input.value = "self";
await press("Save current set");
assert.deepEqual(stored().self, [], "and it is not saved in a profile");

// A failed save changes nothing and does not reload.
full = true;
await press("Switch and reload: gym");
assert.equal(status.textContent, "storage is full");
assert.equal(off(), "profile-switcher.js");
assert.equal(reloads, 2);
full = false;

answer = false;
await press("Delete gym");
assert.ok(stored().gym, "delete declined");
answer = true;
const last = buttons().filter((b) => b.attrs["aria-label"] === "Delete self")[0];
last.focus();
await press("Delete self");
assert.ok(!stored().self);
assert.ok(buttons().includes(document.activeElement), "focus stays in the list");

// Closed page: a palette command leaves the old list alone.
leave();
const before = buttons();
loader.commands.list().find((c) => c.id === "profiles.delete").run();
dialog.buttons.find((b) => b.label === "work").onClick(() => {});
await settle();
assert.deepEqual(Object.keys(stored()), ["gym"]);
assert.ok(buttons().every((b, i) => b === before[i]));

console.log("profile-switcher-settings.test: ok");
