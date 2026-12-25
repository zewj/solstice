// node plugins/library-edits.test.mjs: dead-track-detector matching and replace order, auto-archive rerun and cutoff, folders-plus cancel.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const tick = () => new Promise((r) => setTimeout(r, 20));
const el = (tag) => {
  const e = { tag, style: {}, children: [], textContent: "", value: "", listeners: {}, setAttribute() {}, focus() {}, add() {} };
  e.append = (...c) => c.forEach((x) => { e.children.push(x); if (typeof x === "object") x.parentElement = e; });
  e.addEventListener = (t, f) => (e.listeners[t] = f);
  return e;
};
const find = (n, pred, out = []) => {
  if (typeof n === "object") { if (pred(n)) out.push(n); n.children.forEach((c) => find(c, pred, out)); }
  return out;
};

async function load(file, extra, plays = [], now = null, rules = []) {
  const dialogs = [], toasts = [], commands = {};
  class FakeDate extends Date { constructor(...a) { super(...(a.length ? a : [now ?? Date.now()])); } }
  const solstice = {
    ready: Promise.resolve(),
    storage: () => ({ get: (k, d) => (k === "plays" ? plays : k === "rules" ? rules : d), set() {} }),
    commands: { register: (c) => (commands[c.id] = c) },
    ui: {
      toast: (t) => toasts.push(t),
      confirm: async (...a) => (dialogs.push({ confirm: a }), false),
      dialog(o) {
        const d = el("dialog");
        d.open = true;
        const close = () => { if (d.open) { d.open = false; d.listeners.close?.(); } };
        dialogs.push({ ...o, el: d, close, click: (l) => o.buttons.find((b) => b.label === l).onClick(close) });
        return { el: d, close };
      },
    },
    ...extra,
  };
  vm.runInNewContext(readFileSync(new URL(file, import.meta.url), "utf8"), {
    solstice, Date: FakeDate, Option: class {}, console: { ...console, warn() {} }, document: { createElement: el },
  });
  await tick();
  return { dialogs, toasts, run: (id) => commands[id].run() };
}
const page = (rows) => ({ offset }) => ({ items: rows.slice(offset, offset + 100), totalLength: rows.length });

// dead-track-detector
{
  const P = "spotify:playlist:p";
  const row = (id, name, isPlayable = false) => ({ uri: `spotify:track:${id}`, uid: id, name, artists: [{ name: "A" }], isPlayable });
  const rows = [row("ok", "Fine", true), row("song", "Song"), row("intro", "(Intro)"), row("sym", "???"), row("err", "Err")];
  const hit = (id, name) => ({ item: { data: { uri: `spotify:track:${id}`, name, playability: { playable: true }, artists: { items: [{ profile: { name: "A" } }] }, albumOfTrack: { name: "Alb" } } } });
  const log = [];
  const t = await load("./dead-track-detector.js", {
    service: () => ({ getContents: async () => ({ items: [{ uri: P, name: "P", isOwnedBySelf: true }] }) }),
    playlists: {
      getContents: async (_, o) => page(rows)(o),
      add: async (_, [uri], pos) => log.push(["add", uri, pos.after.uid]),
      remove: async (_, r) => log.push(["remove", r[0].uid]),
    },
    graphql: async (_, { searchTerm }) => {
      if (searchTerm.startsWith("err")) throw new Error("offline");
      return { data: { searchV2: { tracksV2: { items: [hit("live", "Song - Live"), hit("outro", "(Outro)"), hit("bang", "!!!"), hit("song2", "Song")] } } } };
    },
  });
  t.run("dead-track-detector.scan");
  await tick();
  // The fake select has no selection of its own.
  find(t.dialogs[0].body, (n) => n.tag === "select")[0].value = P;
  t.dialogs[0].click("Scan");
  await tick();
  const dlg = t.dialogs[1];
  assert.equal(dlg.title, "Replace dead tracks");
  const rowsShown = find(dlg.body, (n) => n.tag === "label").map((l) => l.children[1]);
  assert.deepEqual(rowsShown, ["Song · A → Song (Alb)"], "studio version wins over Live; (Intro) and ??? match nothing");
  assert.match(dlg.body.children[0].textContent, /Err · A: search failed/);
  dlg.click("Replace");
  await tick();
  assert.deepEqual(log, [["add", "spotify:track:song2", "song"], ["remove", "song"]]);
}

// auto-archive: run on Aug 31, so "6 months ago" is Feb 28
{
  const A = "spotify:playlist:a";
  const now = +new Date(2026, 7, 31, 12);
  const like = (id, m, d) => ({ uri: `spotify:track:${id}`, name: id, artists: [], addedAt: new Date(2026, m, d).toISOString() });
  const liked = [like("old1", 0, 1), like("old2", 0, 2), like("mar2", 2, 2)];
  const arch = [{ uri: "spotify:track:old1", uid: "x" }];
  const removed = [];
  const t = await load("./auto-archive.js", {
    service: () => ({ getContents: async () => ({ items: [{ uri: A, name: "Archive", isOwnedBySelf: true }] }) }),
    playlists: { getContents: async (_, o) => page(arch)(o), add: async (_, uris) => arch.push(...uris.map((uri) => ({ uri }))) },
    library: { getTracks: async (o) => page(liked)(o), remove: async ({ uris }) => removed.push(...uris) },
  }, [{ uri: "spotify:track:z", ts: +new Date(2025, 0, 1) }], now);
  t.run("auto-archive.find");
  await tick();
  t.dialogs[0].click("Find");
  await tick();
  assert.equal(find(t.dialogs[1].body, (n) => n.tag === "label").length, 2, "a song liked on 2 March is not 6 months old");
  t.dialogs[1].click("Move ticked to Archive");
  await tick();
  assert.deepEqual(arch.map((x) => x.uri), ["spotify:track:old1", "spotify:track:old2"], "already archived song not added twice");
  assert.deepEqual(removed, ["spotify:track:old1", "spotify:track:old2"]);
}

// auto-archive: a smart playlist named "Archive" is left alone; the songs go to a new playlist
{
  const S = "spotify:playlist:smart", N = "spotify:playlist:new";
  const lists = { [S]: [], [N]: [] };
  const t = await load("./auto-archive.js", {
    service: () => ({
      getContents: async () => ({ items: [{ uri: S, name: "Archive", isOwnedBySelf: true }] }),
      createPlaylist: async () => N,
    }),
    playlists: { getContents: async (u, o) => page(lists[u])(o), add: async (u, uris) => lists[u].push(...uris.map((uri) => ({ uri }))) },
    library: { getTracks: async (o) => page([{ uri: "spotify:track:o", name: "o", artists: [], addedAt: "2020-01-01" }])(o), remove: async () => {} },
  }, [{ uri: "spotify:track:z", ts: 1 }], null, [{ id: "1", name: "Archive", target: S }]);
  t.run("auto-archive.find");
  await tick();
  t.dialogs[0].click("Find");
  await tick();
  t.dialogs[1].click("Move ticked to Archive");
  await tick();
  assert.deepEqual([lists[S].length, lists[N].length], [0, 1]);
}

// folders-plus: closing the dialog while the library loads must not go on to the move question
for (const cancel of [true, false]) {
  const t = await load("./folders-plus.js", {
    service: () => ({ getContents: async () => (await tick(), { items: [{ type: "playlist", uri: "spotify:playlist:m", name: "my mix" }] }) }),
  });
  t.run("folders-plus.move");
  const d = t.dialogs[0];
  const [folder, contains] = find(d.body, (n) => n.tag === "input");
  folder.value = "F";
  contains.value = "mix";
  d.click("Find playlists");
  if (cancel) d.close();
  else d.click("Find playlists");
  await tick();
  await tick();
  assert.equal(t.dialogs.filter((x) => x.confirm).length, cancel ? 0 : 1);
}
console.log("library-edits: ok");
