// node plugins/history-idb.test.mjs: the play log in a real IndexedDB (headless Edge): moving over, interruptions, full storage,
// readers in any load order and without history.js, and 100,000 plays.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

const names = ["history", "play-counts", "heatmap", "streaks", "wrapped", "stats-dashboard", "discovery-score", "artist-deep-stats", "never-played", "random-album", "auto-archive", "hidden-gems", "similar-songs"];
const sources = Object.fromEntries(names.map((n) => [n, readFileSync(new URL(`./${n}.js`, import.meta.url), "utf8")]));

async function checks() {
  const results = [];
  const ok = (name, cond, extra = "") => results.push([extra === "" ? name : `${name} (${extra})`, !!cond]);
  const same = (name, a, b) => ok(name, JSON.stringify(a) === JSON.stringify(b), JSON.stringify(a) === JSON.stringify(b) ? "" : `${JSON.stringify(a)?.slice(0, 200)} instead of ${JSON.stringify(b)?.slice(0, 200)}`);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (f, ms = 5000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(5)) if (await f()) return true;
    return false;
  };
  const T0 = Date.UTC(2024, 0, 1);
  const play = (i, gap = 6e5) => ({
    uri: `spotify:track:${String(i % 9000).padStart(22, "0")}`, name: `Track ${i % 9000}`,
    artists: [`Artist ${i % 700}`], artistUris: [`spotify:artist:${String(i % 700).padStart(22, "0")}`],
    album: `Album ${i % 3000}`, albumUri: `spotify:album:${String(i % 3000).padStart(22, "0")}`, ts: T0 + i * gap, ms: 200000,
  });
  const many = (n, from = 0) => Array.from({ length: n }, (_, i) => play(from + i));
  const KEY = "solstice.history.plays";
  const put = (list) => localStorage.setItem(KEY, JSON.stringify(list));
  const waiting = () => JSON.parse(localStorage.getItem(KEY) ?? "null");
  const quiet = { ...console, error() {}, warn() {} };
  const realTransaction = IDBDatabase.prototype.transaction;
  let hook = null; // (mode, the transaction) => may throw
  IDBDatabase.prototype.transaction = function (s, mode, o) {
    const tx = realTransaction.call(this, s, mode, o);
    hook?.(mode, tx);
    return tx;
  };
  const wipe = async () => {
    hook = null;
    localStorage.clear();
    await new Promise((r, no) => {
      const d = indexedDB.deleteDatabase("solstice-history");
      d.onsuccess = r;
      d.onerror = no;
    });
  };

  // One Spotify start with these plugins, in this order.
  async function start(files, { idb = indexedDB, storage, ...player } = {}) {
    const win = new EventTarget();
    const t = { cmds: {}, dialogs: [], toasts: [], ticks: [], queued: [], change: [], win, state: null };
    const solstice = {
      ready: Promise.resolve(),
      storage: storage ?? ((ns) => ({
        get(k, d) {
          try {
            return JSON.parse(localStorage.getItem(`solstice.${ns}.${k}`)) ?? d;
          } catch {
            return d;
          }
        },
        set: (k, v) => localStorage.setItem(`solstice.${ns}.${k}`, JSON.stringify(v)),
        remove: (k) => localStorage.removeItem(`solstice.${ns}.${k}`),
      })),
      commands: { register: (c) => (t.cmds[c.id] = c) },
      settings: { register: () => ({ refresh() {} }) },
      player: { onChange: (f) => t.change.push(f), state: () => t.state, queue: async (...u) => void t.queued.push(...u) },
      ui: { toast: (x) => t.toasts.push(x), dialog: (d) => (t.dialogs.push(d), { close() {} }), button: (label) => Object.assign(document.createElement("button"), { textContent: label }) },
      ...player,
    };
    for (const f of files) {
      const args = { solstice, window: win, indexedDB: idb, console: quiet, setInterval: (fn) => t.ticks.push(fn) };
      new Function(...Object.keys(args), sources[f])(...Object.values(args));
    }
    await sleep(0);
    t.tick = () => t.ticks.forEach((f) => f());
    // Something else must play next for a play to be finished.
    t.listen = (p) => {
      const item = { uri: p.uri, name: p.name, artists: [{ name: p.artists[0], uri: p.artistUris[0] }], album: { name: p.album, uri: p.albumUri }, duration: { milliseconds: 200000 } };
      const real = Date.now;
      Date.now = () => p.ts;
      t.change.forEach((f) => f({ item, isPaused: false }));
      Date.now = () => p.ts + p.ms;
      t.change.forEach((f) => f({ item: null, isPaused: true }));
      Date.now = real;
    };
    return t;
  }
  const loader = /  async function loadPlays\(\) \{\r?\n[\s\S]*?\n  \}\r?\n/.exec(sources["hidden-gems"])[0];
  const read = (idb = indexedDB) =>
    new Function("solstice", "indexedDB", `${loader} return loadPlays()`)(
      { storage: () => ({ get: (k, d) => JSON.parse(localStorage.getItem(`solstice.history.${k}`)) ?? d }) }, idb);
  const moved = () => until(() => localStorage.getItem(KEY) === null && localStorage.getItem("solstice.history.moved") === "true");
  const all = many(3000);

  // Moving an existing history over, with a reader that opened the database first.
  put(all);
  same("before the move, readers see everything", await read(), all);
  await start(["history"]);
  ok("the old key goes", await moved());
  same("every play moved unchanged, in order", await read(), all);

  // Stopped at each step, then started again.
  const stops = {
    "opening the database": () => ({ open: () => ({}) }),
    "opening fails": () => ({ open() { throw new Error("no"); } }),
    "during the write": () => ((hook = (m, tx) => m === "readwrite" && tx.abort()), indexedDB),
    "before reading back": () => ((hook = (m) => { if (m === "readonly") throw new Error("stopped"); }), indexedDB),
    "disk full": () => {
      const real = IDBObjectStore.prototype.put;
      hook = (m) => m === "readwrite" && (IDBObjectStore.prototype.put = () => { throw new DOMException("full", "QuotaExceededError"); });
      return Object.assign({ open: (...a) => indexedDB.open(...a) }, { undo: () => (IDBObjectStore.prototype.put = real) });
    },
  };
  for (const [name, stop] of Object.entries(stops)) {
    await wipe();
    put(all);
    const idb = stop();
    await start(["history"], { idb });
    await sleep(60);
    hook = null;
    idb.undo?.();
    same(`stopped ${name}: nothing gone from localStorage`, waiting(), all);
    same(`stopped ${name}: readers see each play once`, await read(), all);
    await start(["history"]);
    ok(`stopped ${name}: the next start finishes`, await moved());
    same(`stopped ${name}: no play lost or doubled`, await read(), all);
  }

  // Stopped after the read back, before the old key is deleted.
  await wipe();
  put(all);
  const remove = Storage.prototype.removeItem;
  Storage.prototype.removeItem = () => { throw new Error("stopped"); };
  await start(["history"]);
  await sleep(150);
  Storage.prototype.removeItem = remove;
  same("stopped before the delete: the old key is whole", waiting(), all);
  same("stopped before the delete: readers see each play once", await read(), all);
  await start(["history"]);
  ok("stopped before the delete: the next start finishes", await moved());
  same("stopped before the delete: no play lost or doubled", await read(), all);

  // Closing mid-song, then an older history.js that appended to localStorage, including a play that had moved already.
  let t = await start(["history"]);
  const now = Date.now;
  Date.now = () => play(3000).ts;
  t.change[0]({ item: { ...play(3000), artists: [{ name: "Artist 200", uri: play(3000).artistUris[0] }], album: { name: play(3000).album, uri: play(3000).albumUri }, duration: { milliseconds: 200000 } }, isPaused: false });
  Date.now = () => play(3000).ts + 200000;
  t.win.dispatchEvent(new Event("beforeunload"));
  Date.now = now;
  same("closing saves the song at once", waiting(), [play(3000)]);
  put([all[2999], play(3000), play(3001)]);
  same("a mix of versions reads as one log", await read(), many(3002));
  t = await start(["history"]);
  ok("and moves into one", await moved());
  same("without doubles", await read(), many(3002));

  // localStorage filled up by Spotify: the play goes straight to IndexedDB.
  const fillUp = () => {
    let fill = "x".repeat(4e6);
    for (let i = 0; fill.length; ) {
      try {
        localStorage.setItem(`fill${i++}`, fill);
      } catch {
        fill = fill.slice(0, fill.length >> 1);
      }
    }
  };
  fillUp();
  t.listen(play(3002));
  t.tick();
  ok("full localStorage: the play is kept in IndexedDB", await until(async () => (await read()).length === 3003));
  ok("full localStorage: nothing was dropped", !t.toasts.length);
  for (const k of Object.keys(localStorage)) if (k.startsWith("fill")) localStorage.removeItem(k);

  // Export and clear.
  let blob;
  URL.createObjectURL = (b) => ((blob = b), "blob:x");
  HTMLAnchorElement.prototype.click = () => {};
  t.listen(play(3003));
  await t.cmds["history.export"].run();
  same("export has every play once", JSON.parse(await blob.text()), many(3004));
  await t.cmds["history.clear"].run();
  ok("clear says how many", t.dialogs.at(-1).body.includes((3004).toLocaleString()), t.dialogs.at(-1).body);
  hook = (m, tx) => m === "readwrite" && tx.abort();
  await t.dialogs.at(-1).buttons[1].onClick(() => {});
  hook = null;
  ok("a failed clear says so and deletes nothing", /couldn't clear/.test(t.toasts.at(-1)) && (await read()).length === 3004);
  t.listen(play(3004));
  t.tick(); // a move is under way while clearing
  await t.dialogs.at(-1).buttons[1].onClick(() => {});
  await sleep(60);
  same("clear empties both stores", [await read(), waiting()], [[], null]);
  t.listen(play(5000));
  t.tick();
  ok("recording goes on after a clear", await until(async () => (await read()).length === 1));

  // Two plays end while storage is full, the second during the first one's move: neither waits for the next check.
  fillUp();
  t.listen(play(5001));
  t.tick();
  t.listen(play(5002));
  t.tick();
  ok("a play that ends during a move is moved right after it", await until(async () => (await read()).length === 3));
  for (const k of Object.keys(localStorage)) if (k.startsWith("fill")) localStorage.removeItem(k);

  t.listen(play(5003)); // waits in localStorage again, so moved() below sees the last move end
  t.tick();

  // Unreadable database: before the move localStorage is the whole log, after it an error beats a partial history.
  const broken = { open() { throw new Error("no"); } };
  await moved();
  ok("after the move, an unreadable database is an error", await read(broken).then(() => false, (e) => /play history/.test(e.message)));
  await wipe();
  put(all);
  same("without IndexedDB, readers use localStorage", await read(broken), all);

  // Full before the old plays have moved: none of them may be dropped to make room.
  fillUp();
  t = await start(["history"], { idb: stops["opening the database"]() });
  t.listen(play(3000));
  t.tick();
  same("full localStorage, not moved yet: the old plays stay", waiting(), all);

  // Readers in every load order, and without history.js.
  const artist = "spotify:artist:0000000000000000000001";
  const fakes = {
    library: { getTracks: async () => ({ items: [], totalLength: 0 }) },
    graphql: async (op) =>
      op === "getAlbum" ? { data: { albumUnion: { tracksV2: { items: [play(1).uri, "spotify:track:new"].map((uri) => ({ track: { uri, playcount: "5" } })) } } } }
      : op === "queryArtistRelated" ? { data: { artistUnion: { relatedContent: { relatedArtists: { items: [{ uri: artist }] } } } } }
      : { data: { artistUnion: { discography: { all: { items: [{ releases: { items: [{ uri: "spotify:album:x", type: "ALBUM" }] } }] }, topTracks: { items: [play(1).uri, "spotify:track:new"].map((uri) => ({ track: { uri } })) } } } } },
  };
  const primary = (d) => d.buttons.find((b) => b.primary).onClick(() => {});
  for (const [name, files, isMoved] of [
    ["history.js first", ["history", "hidden-gems", "similar-songs"], false],
    ["history.js last", ["hidden-gems", "similar-songs", "history"], false],
    ["history.js off, not moved", ["hidden-gems", "similar-songs"], false],
    ["history.js off, moved", ["hidden-gems", "similar-songs"], true],
  ]) {
    await wipe();
    put(many(50));
    if (isMoved) await start(["history"]), await moved();
    for (const id of ["hidden-gems", "similar-songs"]) {
      const s = await start(files, fakes);
      s.state = { item: { uri: "spotify:track:now", name: "Now", artists: [{ uri: artist, name: "A" }] } };
      await Object.entries(s.cmds).find(([k]) => k.startsWith(id))[1].run();
      await primary(s.dialogs.at(-1));
      same(`${id}, ${name}: played songs are known`, s.queued, ["spotify:track:new"]);
    }
  }

  // 100,000 plays, as an older version would have left them.
  await wipe();
  const big = many(100000);
  let left = big;
  const mem = new Map();
  const store = () => ({ get: (k, d) => (k === "plays" ? left ?? d : mem.get(k) ?? d), set: (k, v) => mem.set(k, v), remove: (k) => k === "plays" && (left = null) });
  const times = {};
  const time = async (name, f) => {
    const s = performance.now();
    const r = await f();
    times[name] = Math.round(performance.now() - s);
    return r;
  };
  await time("move", async () => {
    await start(["history"], { storage: store });
    await until(() => !left, 10000);
  });
  localStorage.setItem("solstice.history.moved", "true");
  same("100,000 plays move unchanged", await time("read", () => read()), big);
  t = await start(["heatmap", "streaks", "wrapped", "stats-dashboard", "discovery-score", "artist-deep-stats", "play-counts"]);
  t.state = { item: { uri: play(1).uri, name: "Track 1", artists: [{ uri: artist, name: "Artist 1" }], album: { uri: play(1).albumUri, name: "Album 1" } } };
  for (const id of ["heatmap.show", "streaks.show", "wrapped.show", "stats.dashboard", "discovery.show", "artist-stats.show", "play-counts.show"]) {
    const n = t.dialogs.length;
    await time(id, () => t.cmds[id].run());
    ok(`${id} opens at 100,000 plays under 1 s`, t.dialogs.length === n + 1 && times[id] < 1000, `${times[id]} ms`);
  }
  ok("play counts cover all of them", t.dialogs.at(-1).body.textContent.includes("Track 1: 12 plays"), t.dialogs.at(-1).body.textContent);
  t = await start(["history"]);
  t.listen(play(100000));
  await time("one more play", async () => {
    t.tick();
    await moved();
  });
  ok("adding to them stays quick", times["one more play"] < 200, `${times["one more play"]} ms`);
  return { results, times };
}

const json = (x) => JSON.stringify(x).replaceAll("<", "\\u003c");
const page = `<!DOCTYPE html><meta charset="utf-8"><body><script>const sources = ${json(sources)};
(${checks})().catch((e) => ({ results: [["crashed: " + (e?.stack ?? e), false]] })).then((r) => fetch("/", { method: "POST", body: JSON.stringify(r) }))</script>`;

let done;
const result = new Promise((r) => (done = r));
const server = createServer(async (req, res) => {
  if (req.method !== "POST") return res.setHeader("content-type", "text/html").end(page);
  let text = "";
  for await (const chunk of req) text += chunk;
  res.end();
  done(JSON.parse(text));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));

const exe = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles].map((d) => join(d ?? "", "Microsoft/Edge/Application/msedge.exe")).find(existsSync);
const profile = mkdtempSync(join(tmpdir(), "solstice-history-test-"));
const edge = spawn(exe ?? "msedge", ["--headless", "--disable-gpu", "--no-first-run", `--user-data-dir=${profile}`, "--remote-debugging-port=0", `http://127.0.0.1:${server.address().port}/`], { stdio: "ignore" });
edge.on("error", (e) => done({ results: [[`Edge did not start: ${e.message}`, false]] }));
const timer = setTimeout(() => done({ results: [["timed out after 60 s", false]] }), 60000);

const { results, times } = await result;
clearTimeout(timer);
const exited = new Promise((r) => (edge.pid ? edge.once("exit", r) : r()));
edge.kill();
await exited;
server.closeAllConnections();
server.close();
try {
  rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
} catch {} // Edge's helpers can hold a file a moment longer; it's only a temp profile
const failed = results.filter(([, ok]) => !ok);
for (const [name] of failed) console.error("FAIL", name);
if (times) console.log("ms at 100,000 plays:", JSON.stringify(times));
console.log(`${results.length - failed.length}/${results.length} passed`);
process.exitCode = failed.length ? 1 : 0;
