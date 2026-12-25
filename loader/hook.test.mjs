// Headless check: run Spotify's real rspack runtime from xpui.spa, then our loader, and confirm the hook gets require.
// usage: node loader/hook.test.mjs <xpui-snapshot.js> dist/solstice.js
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert";

const [runtimeFile, loaderFile] = process.argv.slice(2);
if (!runtimeFile || !loaderFile) {
  // Plain `node --test` passes no files, and Spotify's runtime can't be in the repo. api.test.mjs covers the rest.
  console.log("skipped: usage: node loader/hook.test.mjs <xpui-snapshot.js> dist/solstice.js");
  process.exit(0);
}
const runtime = readFileSync(runtimeFile, "utf8");
// The runtime ends by starting one entry module, whose id changes between Spotify versions: `var c=n(58870);c=n.O(c)`.
const entryId = runtime.match(/=\w+\((\d+)\);\w+=\w+\.O\(\w+\)/)?.[1];
assert.ok(entryId, "entry module id not found in the runtime");
const tokens = {};
const modules = { [entryId](m) { m.exports = { ok: true }; } };
// One small token module per core service, shaped like Spotify's: let r=(0,i(62359).u)("PlayerAPI")
for (const [i, name] of ["PlayerAPI", "PlaybackAPI", "LibraryAPI", "PlaylistAPI"].entries()) {
  tokens[name] = Symbol(name);
  // Plain (unbound) functions, so their source text stays readable like Spotify's factories.
  modules[100 + i] = new Function("m", `/* (0,i(62359).u)("${name}") */ m.exports = { X: globalThis.testTokens["${name}"] };`);
}
globalThis.testTokens = tokens;
const services = new Map(Object.entries(tokens).map(([n, t]) => [t, { name: n }]));
const platform = {
  getSettingsAPI() {},
  getRegistry: () => ({ resolve: (t) => { if (!services.has(t)) throw new Error("unknown token"); return services.get(t); } }),
};
const main = { "__reactContainer$test": { memoizedProps: {}, child: { memoizedProps: { value: platform } } } };
const el = (tag) => ({ tag, style: {}, setAttribute() {}, appendChild() {}, textContent: "" });
const injected = [];
const store = { "solstice.disabled": JSON.stringify(["off.js"]) };
const banners = [];
const ctx = {
  __webpack_modules__: modules,
  solsticeFiles: ["a.css", "b.js", "off.js"],
  localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = v) },
  MutationObserver: class { observe() {} }, requestAnimationFrame: (f) => setTimeout(f, 0),
  setTimeout, clearTimeout, setInterval, clearInterval, Date, console, Symbol, Promise, Object, Function, Array, RegExp,
  document: {
    head: { appendChild: (e) => injected.push(e.href) },
    body: { appendChild: (e) => (e.tag === "script" || e.tag === "link" ? injected.push(e.src ?? e.href) : banners.push(e)), children: [] },
    addEventListener() {},
    getElementById: (id) => (id === "main" ? main : null),
    querySelector: () => null, // no top bar yet: the Plugins button waits for it
    createElement: el,
    getElementsByTagName: () => [],
  },
};
ctx.self = ctx.window = ctx.globalThis = ctx;
ctx.addEventListener = () => {};
vm.createContext(ctx);
vm.runInContext(runtime, ctx);
vm.runInContext(readFileSync(loaderFile, "utf8"), ctx);

assert.equal(ctx.solstice.require?.m, modules, "hook did not receive rspack's require");
assert.deepEqual(ctx.solstice.require(entryId), { ok: true });
assert.deepEqual(ctx.solstice.findSource(/ok: true/), [entryId]);
assert.deepEqual(injected.filter((u) => u?.startsWith("/solstice-ext/")), ["/solstice-ext/a.css", "/solstice-ext/b.js"], "enabled user files, in order; off.js skipped");

await ctx.solstice.ready;
assert.equal(ctx.solstice.platform, platform);
assert.equal(ctx.solstice.service("PlayerAPI").name, "PlayerAPI");
assert.equal(ctx.solstice.library.name, "LibraryAPI");
assert.throws(() => ctx.solstice.service("NopeAPI"), /no service named NopeAPI/);
await new Promise((r) => setTimeout(r, 50));
assert.match(banners[0].textContent, / is running$/);

// onChange: one shared poll; each subscriber is told once per change, and unsubscribing one leaves the other.
let st = { item: { uri: "a" }, isPaused: false };
ctx.solstice.service("PlayerAPI").getState = () => st;
const seenA = [], seenB = [];
const offA = ctx.solstice.player.onChange((s) => seenA.push(s.item.uri));
ctx.solstice.player.onChange((s) => seenB.push(s.item.uri));
await new Promise((r) => setTimeout(r, 1100));
st = { item: { uri: "b" }, isPaused: false };
offA();
await new Promise((r) => setTimeout(r, 600));
assert.deepEqual(seenA, ["a"]);
assert.deepEqual(seenB, ["a", "b"]);
console.log("loader ok:", banners[0].textContent);
process.exit(0);
