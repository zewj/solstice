// node plugins/liked-filter.test.mjs: paging, combined filters, date lookups and year boundaries of the Liked Songs filter.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

class El extends EventTarget {
  constructor(tag) {
    super();
    Object.assign(this, { tag, style: {}, children: [], options: [] });
  }
  append(...c) {
    this.children.push(...c);
  }
  add(o) {
    this.options.push(o);
    if (o.selected) this.value = o.value;
  }
  focus() {}
}

/** Runs the filter with `values` typed into the form. Returns the result dialog (if any), toasts and requests made. */
async function run(liked, values, dates = {}) {
  const out = { toasts: [], lookups: [], offsets: [], queued: [] };
  const data = {};
  let cmd;
  const finished = new Promise((resolve) => {
    const ctx = {
      console: { ...console, warn() {} },
      document: { createElement: (t) => new El(t) },
      Option: function (text, value, _d, selected) {
        Object.assign(this, { text, value, selected });
      },
      solstice: {
        ready: Promise.resolve(),
        storage: (ns) => ({ get: (k, d) => data[ns + k] ?? d, set: (k, v) => (data[ns + k] = v) }),
        commands: { register: (c) => (cmd = c) },
        library: {
          getTracks: async ({ offset, limit }) => {
            out.offsets.push(offset);
            return { items: liked.slice(offset, offset + Math.min(limit, 50)), totalLength: liked.length }; // server caps the page
          },
        },
        player: { queue: async (...u) => out.queued.push(...u) },
        graphql: async (_n, { uri }) => {
          out.lookups.push(uri);
          if (!(uri in dates)) throw new Error("429");
          return { data: { albumUnion: { date: { isoString: dates[uri] } } } };
        },
        ui: {
          toast: (t) => out.toasts.push(t),
          dialog(o) {
            const el = new El("dialog");
            if (!o.title.startsWith("Filter Liked")) return (out.result = o), { el };
            const keys = ["artist", "from", "to", "explicit", "addedFrom", "addedTo"];
            o.body.children.forEach((l, i) => keys[i] in values && (l.children[1].value = values[keys[i]]));
            queueMicrotask(() => o.buttons[1].onClick(() => el.dispatchEvent(new Event("close"))));
            return { el };
          },
        },
      },
    };
    vm.runInNewContext(readFileSync(new URL("./liked-filter.js", import.meta.url), "utf8"), ctx);
    setImmediate(() => resolve(cmd.run()));
  });
  await finished;
  if (out.result) {
    out.result.buttons.find((b) => b.label === "Queue all").onClick(() => {});
    await new Promise((r) => setImmediate(r));
  }
  return out;
}

const song = (n, artist, extra = {}) => ({
  uri: `spotify:track:${n}`,
  name: `Song ${n}`,
  artists: [{ name: artist }],
  album: { uri: `spotify:album:${n}` },
  addedAt: "2024-05-01T12:00:00Z",
  ...extra,
});

// Large library, server pages smaller than asked: every page is read.
const big = Array.from({ length: 1234 }, (_, i) => song(i, i % 2 ? "Odd" : "Even"));
let r = await run(big, { artist: "odd" });
assert.equal(r.result.title, "617 of 1234 liked songs");
assert.equal(r.offsets.length, 25);
assert.equal(r.lookups.length, 0);

// Artist + years: only the artist's albums are looked up. Year-only, month-only and full dates at the decade's edges.
const mix = [
  ...big.slice(0, 200),
  ...["a", "b", "c", "d", "e", "f"].map((n) => song(n, "AC/DC")),
];
const al = (n) => `spotify:album:${n}`;
r = await run(mix, { artist: "ac/dc", from: "1970", to: "1979" }, {
  [al("a")]: "1970",
  [al("b")]: "1979-12",
  [al("c")]: "1979-12-31T23:59:59Z",
  [al("d")]: "1980-01-01T00:00:00Z",
  [al("e")]: undefined, // album without a date; "f" fails to load
});
assert.deepEqual([...r.lookups].sort(), ["a", "b", "c", "d", "e", "f"].map(al));
assert.deepEqual(r.queued, ["a", "b", "c"].map((n) => `spotify:track:${n}`));
assert.match(r.result.body.children[0].textContent, /2 left out: release date not found/);

// Nothing matches: no dialog, and the toast says dates were missing.
r = await run([song("f", "X")], { from: "1990" });
assert.equal(r.result, undefined);
assert.match(r.toasts.at(-1), /no liked songs match \(1 left out/);

r = await run([], { artist: "x" });
assert.match(r.toasts.at(-1), /Liked Songs is empty/);
console.log("liked-filter tests passed");
