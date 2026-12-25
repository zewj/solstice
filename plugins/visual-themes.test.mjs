// node plugins/visual-themes.test.mjs: seasonal-themes dates and style order, dynamic-accent colors and races, album-art-zoom fallback.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const tick = () => new Promise((r) => setImmediate(r));

async function load(file, { stored = {}, now = "2026-07-15T12:00:00", zone = "Europe/Berlin", bg = "#121212", pixel = [200, 30, 40], item } = {}) {
  const env = { commands: {}, images: [], timers: [], body: [], dialogs: [], now, pixel, bg, item };
  const make = (tag) => ({
    tag, style: {}, dataset: {}, children: [],
    append(...c) { this.children.push(...c); },
    remove() { env.body = env.body.filter((e) => e !== this); },
    getContext: () => ({ drawImage() {}, getImageData: () => ({ data: Array(576).fill([...env.pixel, 255]).flat() }) }),
  });
  class FakeDate extends Date {
    constructor(...a) { super(...(a.length ? a : [env.now])); }
  }
  vm.runInNewContext(readFileSync(new URL(`./${file}`, import.meta.url), "utf8"), {
    console,
    Date: FakeDate,
    Intl: { DateTimeFormat: () => ({ resolvedOptions: () => ({ timeZone: zone }) }) },
    Image: class { constructor() { env.images.push(this); } },
    setInterval: (fn) => env.timers.push(fn),
    getComputedStyle: () => ({ getPropertyValue: () => env.bg }),
    document: {
      createElement: make,
      querySelector: () => null,
      getElementById: (id) => env.body.find((e) => e.id === id) ?? null,
      body: { appendChild: (e) => { env.body = [...env.body.filter((x) => x !== e), e]; } },
    },
    solstice: {
      ready: Promise.resolve(),
      storage: () => ({ get: (k, d) => stored[k] ?? d, set: (k, v) => (stored[k] = v) }),
      commands: { register: (c) => (env.commands[c.id] = c) },
      ui: { toast() {}, dialog: (d) => env.dialogs.push(d) },
      player: { state: () => ({ item: env.item }), onChange: (fn) => (env.change = fn) },
    },
  });
  await tick();
  return env;
}

const accent = (env) => env.body.find((e) => /accent|seasonal/.test(e.id ?? ""))?.textContent.match(/--text-bright-accent: (#\w{6})/)[1];
const C = { winter: "#8ecae6", spring: "#b5e48c", summer: "#ffd166", autumn: "#f4a261", valentine: "#ff8fab", halloween: "#ff8c1a", christmas: "#ff7b7b", newyear: "#f2c14e" };

// Seasonal themes: dates, both hemispheres.
for (const [day, north, south] of [
  ["2026-12-19", "winter", "summer"], ["2026-12-24", "christmas", "christmas"], ["2026-12-27", "winter", "summer"],
  ["2026-12-31", "newyear", "newyear"], ["2027-01-01", "newyear", "newyear"], ["2027-01-02", "winter", "summer"],
  ["2027-02-14", "valentine", "valentine"], ["2027-02-28", "winter", "summer"], ["2027-03-01", "spring", "autumn"],
  ["2027-06-01", "summer", "winter"], ["2027-09-01", "autumn", "spring"], ["2027-10-31", "halloween", "halloween"], ["2027-11-30", "autumn", "spring"],
]) {
  const at = { stored: { mode: "auto" }, now: `${day}T12:00:00` };
  assert.equal(accent(await load("seasonal-themes.js", at)), C[north], `${day} north`);
  for (const zone of ["Australia/Sydney", "America/Argentina/Ushuaia", "America/Sao_Paulo", "Pacific/Auckland", "Africa/Johannesburg"])
    assert.equal(accent(await load("seasonal-themes.js", { ...at, zone })), C[south], `${day} ${zone}`);
}

// The hourly check changes the color but not the style's place, so a later plugin's style still wins.
let env = await load("seasonal-themes.js", { stored: { mode: "auto" }, now: "2026-12-30T12:00:00" });
env.body.push({ id: "later-plugin" });
env.now = "2026-12-31T12:00:00";
env.timers[0]();
assert.equal(accent(env), C.newyear);
assert.equal(env.body.at(-1).id, "later-plugin");
env.commands["seasonal-themes.off"].run();
assert.deepEqual(env.body.map((e) => e.id), ["later-plugin"]);

// Dynamic accent: readable on dark, from very dark and very light covers.
const lum = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
const track = (n) => ({ item: { images: [{ url: `spotify:image:${n}` }] } });
for (const pixel of [[45, 0, 0], [0, 0, 60], [255, 200, 215], [200, 30, 40], [20, 20, 255]]) {
  env = await load("dynamic-accent.js", { stored: { on: true }, pixel });
  env.change(track("a"));
  env.images[0].onload();
  assert.ok(contrast(accent(env), "#121212") >= 4.5 && contrast(accent(env), "#000000") >= 4.5, `${pixel} -> ${accent(env)}`);
}

// A light theme background and a pale cover: no white-on-white accent.
env = await load("dynamic-accent.js", { stored: { on: true }, bg: "#ffffff", pixel: [255, 200, 215] });
env.change(track("a"));
env.images[0].onload();
assert.equal(env.body.length, 0);

// A cover that loads late for the previous track is ignored; a failed one is retried on the next change.
env = await load("dynamic-accent.js", { stored: { on: true } });
env.change(track("a"));
env.change(track("b"));
env.images[0].onload();
assert.equal(env.body.length, 0);
env.images[0].onerror();
env.change(track("b"));
assert.equal(env.images.length, 2, "a stale failure must not reload the current cover");
env.images[1].onerror();
env.change(track("b"));
assert.equal(env.images.length, 3);
env.images[2].onload();
assert.equal(env.body.length, 1);
env.commands["dynamic-accent.toggle"].run();
assert.equal(env.body.length, 0);

// Album art zoom: original size, then 640px once, then a message, even when img.src reads back differently.
env = await load("album-art-zoom.js", { item: { name: "S", images: [{ url: "https://i.scdn.co/image/ab67616d0000b273é", width: 640 }] } });
env.commands["album-art-zoom.show"].run();
const [img, caption] = env.dialogs[0].body.children;
const srcs = [img.src];
Object.defineProperty(img, "src", { get: () => encodeURI(srcs.at(-1)), set: (v) => srcs.push(v) });
img.onerror();
img.onerror();
assert.deepEqual(srcs, ["https://i.scdn.co/image/ab67616d000082c1é", "https://i.scdn.co/image/ab67616d0000b273é"]);
assert.match(caption.textContent, /Couldn't load/);

console.log("visual-themes tests passed");
