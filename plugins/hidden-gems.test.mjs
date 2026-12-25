// node plugins/hidden-gems.test.mjs: play count filter, uniform sampling, request cap, one failing album.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const src = readFileSync(process.argv[2] ?? new URL("./hidden-gems.js", import.meta.url), "utf8");
const el = () => ({ style: {}, append() {} });

async function run({ liked, plays = [], releases, tracks, times = 1 }) {
  const t = { queued: [], toasts: [], albums: [], artists: 0 };
  let cmd, dlg;
  vm.runInNewContext(src, {
    console: { ...console, warn() {} },
    document: { createElement: el },
    solstice: {
      ready: Promise.resolve(),
      storage: () => ({ get: () => plays }),
      commands: { register: (c) => (cmd = c) },
      ui: { toast: (x) => t.toasts.push(x), dialog: (o) => (dlg = o) },
      library: { getTracks: async ({ offset, limit }) => ({ items: liked.slice(offset, offset + limit), totalLength: liked.length }) },
      player: { queue: async (...u) => void t.queued.push(u) },
      graphql: async (op, { uri }) => {
        if (op !== "getAlbum") return t.artists++, { data: { artistUnion: { discography: { all: { items: releases } } } } };
        t.albums.push(uri);
        return { data: { albumUnion: { tracksV2: { items: tracks(uri) } } } };
      },
    },
  });
  await new Promise((r) => setTimeout(r));
  cmd.run();
  for (let i = 0; i < times; i++) await dlg.buttons.find((b) => b.primary).onClick(() => {});
  return t;
}
const release = (uri, type = "ALBUM") => ({ releases: { items: [{ uri, type }] } });
const liked = (n) => Array.from({ length: n }, (_, i) => ({ uri: `spotify:track:l${i}`, artists: [{ uri: `spotify:artist:${i}` }] }));

// Strings are numbers, missing or junk counts are unknown, the threshold is exclusive, known tracks are left out.
{
  const track = (id, playcount) => ({ track: { uri: `spotify:track:${id}`, playcount } });
  const t = await run({
    liked: liked(1),
    plays: [{ uri: "spotify:track:heard", artistUris: ["spotify:artist:0"] }],
    releases: [release("ok"), release("broken"), release("single", "SINGLE"), { releases: { items: [] } }],
    tracks: (uri) =>
      uri === "broken"
        ? null
        : [track("low", "999999"), track("zero", "0"), track("edge", "1000000"), track("none"), track("null", null), track("junk", "n/a"), track("l0", "5"), track("heard", "5"), {}],
  });
  assert.deepEqual(t.queued.map((q) => q.sort()), [["spotify:track:low", "spotify:track:zero"]]);
  assert.deepEqual(t.albums.sort(), ["broken", "ok"]);
}

// At most 8 artists and 2 albums each, however large the library.
{
  const t = await run({ liked: liked(250), releases: ["a", "b", "c", "d"].map((x) => release(x)), tracks: () => [] });
  assert.equal(t.artists, 8);
  assert.equal(t.albums.length, 16);
}

// Every album is equally likely: 2 of 10, so 20% each.
{
  const times = 6000;
  const t = await run({ liked: liked(1), releases: [..."abcdefghij"].map((x) => release(x)), tracks: () => [], times });
  for (const x of "abcdefghij") {
    const share = t.albums.filter((a) => a === x).length / times;
    assert.ok(Math.abs(share - 0.2) < 0.035, `${x} picked in ${(share * 100).toFixed(1)}% of runs`);
  }
}

// No artists yet: say so, send nothing.
{
  const t = await run({ liked: [], releases: [], tracks: () => [] });
  assert.equal(t.artists, 0);
  assert.match(t.toasts.at(-1), /like some songs first/);
}
console.log("ok");
