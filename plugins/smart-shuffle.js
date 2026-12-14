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
  function draw(pool, prev, out) {
    while (pool.length) {
      const ok = pool.filter((i) => artist(i) !== prev);
      const from = ok.length ? ok : pool;
      const it = from[Math.floor(Math.random() * from.length)];
      pool.splice(pool.indexOf(it), 1);
      out.push(it);
      prev = artist(it);
    }
    return prev;
  }

  solstice.commands.register({
    id: "smart-shuffle.shuffle",
    title: "Smart Shuffle: shuffle queue",
    keywords: "random artist",
    async run() {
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
      try {
        await api.removeFromQueue(items.map(({ uri, uid }) => ({ uri, uid: uid ?? null })));
        await new Promise((r) => setTimeout(r, 300));
        const after = (await api.getQueue())?.queued;
        // If the remove silently did nothing, re-adding would double the queue.
        if (!(after?.length < items.length)) {
          console.warn("[smart-shuffle] removeFromQueue had no effect; queue after:", after);
          return toast("couldn't remove queue items (Spotify changed?), queue left as is");
        }
        await api.addToQueue(order.map(({ uri }) => ({ uri, uid: null })));
      } catch (e) {
        console.warn("[smart-shuffle] rewrite failed; original queue:", items.map((i) => i.uri), e);
        return toast("couldn't rewrite the queue, original track list is in the console");
      }
      toast(`shuffled ${items.length} tracks`);
    },
  });
})();
