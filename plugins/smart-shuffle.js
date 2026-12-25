// Smart Shuffle: true random shuffle of the tracks you queued, never the same artist twice in a row,
// with anything played in the last 50 tracks moved to the end. Palette: "Smart Shuffle: shuffle queue".
(async () => {
  await solstice.ready;
  const store = solstice.storage("smart-shuffle");
  const toast = (t) => solstice.ui.toast(`Smart Shuffle: ${t}`);
  const artist = (i) => i?.artists?.[0]?.uri ?? i?.artists?.[0]?.name ?? i?.metadata?.artist_uri ?? i?.uri;

  let lastUri = null;
  solstice.player.onChange((s) => {
    try {
      const uri = s?.item?.uri;
      if (!uri || uri === lastUri) return;
      lastUri = uri;
      store.set("recent", [uri, ...store.get("recent", []).filter((u) => u !== uri)].slice(0, 50));
    } catch (e) {
      console.warn("[smart-shuffle]", e);
    }
  });

  // Random pick from the pool whose artist differs from prev; falls back to any track when only one artist is left.
  // An artist holding more than half of what's left must go now, or their tracks end up back to back at the end.
  function draw(pool, prev, out) {
    while (pool.length) {
      const ok = pool.filter((i) => artist(i) !== prev);
      const count = new Map();
      for (const i of pool) count.set(artist(i), (count.get(artist(i)) ?? 0) + 1);
      const must = ok.filter((i) => count.get(artist(i)) * 2 > pool.length);
      const from = must.length ? must : ok.length ? ok : pool;
      const it = from[Math.floor(Math.random() * from.length)];
      pool.splice(pool.indexOf(it), 1);
      out.push(it);
      prev = artist(it);
    }
    return prev;
  }

  let busy = false;
  solstice.commands.register({
    id: "smart-shuffle.shuffle",
    title: "Smart Shuffle: shuffle queue",
    keywords: "random artist",
    async run() {
      if (busy) return toast("still shuffling"); // a second run would read a half-emptied queue and double tracks
      busy = true;
      try {
        await shuffle();
      } finally {
        busy = false;
      }
    },
  });

  async function shuffle() {
    const api = solstice.player.api;
    const q = await api.getQueue();
    const items = q?.queued;
    if (!Array.isArray(items) || !items.every((i) => typeof i?.uri === "string")) {
      console.warn("[smart-shuffle] getQueue returned", q);
      return toast("couldn't read the queue (Spotify changed?)");
    }
    if (items.length < 2) return toast("queue something first (2+ tracks)");
    const recent = new Set(store.get("recent", []));
    const order = [];
    const prev = draw(items.filter((i) => !recent.has(i.uri)), artist(solstice.player.state()?.item), order);
    draw(items.filter((i) => recent.has(i.uri)), prev, order);
    const key = (i) => i?.uid ?? i?.uri;
    let removed = null; // the items that actually left the queue
    try {
      await api.removeFromQueue(items.map(({ uri, uid }) => ({ uri, uid: uid ?? null })));
      // getQueue lags the removal (more on Connect devices); wait up to ~5 s until none of the old items show.
      const old = new Set(items.map(key));
      let left = items;
      for (let t = 0; t < 25 && left.length; t++) {
        await new Promise((r) => setTimeout(r, 200));
        const now = (await api.getQueue().catch(() => null))?.queued;
        left = Array.isArray(now) ? now.filter((i) => old.has(key(i))) : items;
      }
      // Whatever is still queued is not re-added, so nothing is doubled.
      const still = new Set(left.map(key));
      removed = items.filter((i) => !still.has(key(i)));
      if (!removed.length) {
        console.warn("[smart-shuffle] removeFromQueue had no effect; still queued:", left);
        return toast("couldn't remove queue items (Spotify changed?), queue left as is");
      }
      if (left.length) console.warn("[smart-shuffle] still queued after 5 s, left in place:", left.map((i) => i.uri));
      await api.addToQueue(order.filter((i) => !still.has(key(i))).map(({ uri }) => ({ uri, uid: null })));
    } catch (e) {
      console.warn("[smart-shuffle] rewrite failed; original queue:", items.map((i) => i.uri), e);
      // Failed before we knew what left: whatever of the old queue isn't queued now must go back.
      if (!removed) {
        const now = (await api.getQueue().catch(() => null))?.queued;
        if (Array.isArray(now)) removed = items.filter((i) => !now.some((n) => key(n) === key(i)));
      }
      if (removed?.length) {
        try {
          await api.addToQueue(removed.map(({ uri }) => ({ uri, uid: null })));
          return toast("couldn't shuffle, original order put back");
        } catch (e2) {
          console.warn("[smart-shuffle] restore failed", e2);
        }
      }
      return toast("couldn't rewrite the queue, original track list is in the console");
    }
    toast(`shuffled ${removed.length} tracks`);
  }
})();
