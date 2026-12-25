// node plugins/random-album.test.mjs: unplayed preference, daily pick, double press, empty library, 500-album play log.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const src = readFileSync(process.argv[2] ?? new URL("./random-album.js", import.meta.url), "utf8");

async function load(albums, mem = new Map()) {
  const commands = {};
  const t = { mem, played: [], toasts: [], now: new Date(2026, 0, 5, 9).getTime(), rnd: 0 };
  class FakeDate extends Date {
    constructor(...a) {
      super(...(a.length ? a : [t.now]));
    }
    static now() {
      return t.now;
    }
  }
  const math = Object.create(Math, { random: { value: () => t.rnd } });
  vm.runInNewContext(src, {
    console: { ...console, warn() {} },
    Date: FakeDate,
    Math: math,
    setTimeout: (f) => (t.timer = f),
    clearTimeout: () => (t.timer = null),
    solstice: {
      ready: Promise.resolve(),
      storage: (ns) => ({
        get: (k, d) => (mem.has(`${ns}.${k}`) ? JSON.parse(mem.get(`${ns}.${k}`)) : d),
        set: (k, v) => mem.set(`${ns}.${k}`, JSON.stringify(v)),
      }),
      commands: { register: (c) => (commands[c.id] = c) },
      ui: { toast: (x) => t.toasts.push(x) },
      player: { onChange: (f) => (t.change = f), play: async (u) => void t.played.push(u) },
      library: { getContents: async ({ offset, limit }) => ({ items: albums.slice(offset, offset + limit), totalLength: albums.length }) },
    },
  });
  await new Promise((r) => setTimeout(r));
  t.run = (id) => commands[`random-album.${id}`].run();
  t.start = (uri) => t.change({ item: { album: { uri } }, isPaused: false });
  t.hear = (uri) => (t.start(uri), t.timer?.());
  return t;
}
const album = (x) => ({ uri: `spotify:album:${x}`, name: String(x) });

// Paging reaches the last album; played ones are skipped, from this plugin's log and from history.js.
{
  const t = await load(Array.from({ length: 150 }, (_, i) => album(i)));
  t.rnd = 0.9999;
  await t.run("any");
  t.hear("spotify:album:149");
  t.mem.set("history.plays", JSON.stringify([{ albumUri: "spotify:album:148", ts: 1 }]));
  await t.run("unplayed");
  assert.deepEqual(t.played, ["spotify:album:149", "spotify:album:147"]);
}

// Daily: same album all day, also after a restart and once played; a new one the next local day.
{
  const t = await load([album("a"), album("b")]);
  await t.run("daily");
  t.hear("spotify:album:a");
  const t2 = await load([album("a"), album("b")], t.mem);
  t2.now = new Date(2026, 0, 5, 23, 59).getTime();
  await t2.run("daily");
  t2.now = new Date(2026, 0, 6, 0, 1).getTime();
  await t2.run("daily");
  assert.deepEqual([...t.played, ...t2.played], ["spotify:album:a", "spotify:album:a", "spotify:album:b"]);
}

// A picked album isn't picked again right away; a track skipped before 30 s doesn't use up its album.
{
  const t = await load([album("a"), album("b"), album("c")]);
  await t.run("unplayed");
  t.start("spotify:album:b");
  t.start("spotify:album:x");
  t.timer();
  await t.run("unplayed");
  await t.run("unplayed");
  assert.deepEqual(t.played, ["spotify:album:a", "spotify:album:b", "spotify:album:c"]);
}

// Two presses while the library is still loading play the same album.
{
  const t = await load([album("a"), album("b")]);
  const first = t.run("daily");
  const second = t.run("daily");
  const draws = [0, 0.9];
  Object.defineProperty(t, "rnd", { get: () => draws.shift() ?? 0 });
  await Promise.all([first, second]);
  assert.equal(t.played.length, 2);
  assert.equal(t.played[0], t.played[1]);
}

// An empty library is not reported as a Spotify change.
{
  const t = await load([]);
  for (const id of ["unplayed", "any", "daily"]) await t.run(id);
  assert.deepEqual(t.played, []);
  assert.ok(t.toasts.length === 3 && t.toasts.every((x) => /save some albums first/.test(x)));
}

// The log keeps the 500 most recently played, so replaying an old album keeps it.
{
  const t = await load([]);
  for (let i = 0; i < 500; i++) t.now++, t.hear(`spotify:album:${i}`);
  t.now++, t.hear("spotify:album:0");
  t.now++, t.hear("spotify:album:new");
  const log = JSON.parse(t.mem.get("random-album.played"));
  assert.equal(Object.keys(log).length, 500);
  assert.ok(log["spotify:album:0"] && log["spotify:album:new"] && !log["spotify:album:1"]);
}
console.log("ok");
