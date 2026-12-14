// Queue Shuffle in Place: shuffles the tracks you queued yourself; the playlist/album after them is left alone.
// Palette: "Queue Shuffle in Place: shuffle queue".
(async () => {
  await solstice.ready;
  const toast = (t) => solstice.ui.toast(`Queue Shuffle in Place: ${t}`);

  solstice.commands.register({
    id: "queue-shuffle-in-place.shuffle",
    title: "Queue Shuffle in Place: shuffle queue",
    keywords: "random order",
    async run() {
      const api = solstice.player.api;
      const q = await api.getQueue();
      const items = q?.queued;
      if (!Array.isArray(items) || !items.every((i) => typeof i?.uri === "string")) {
        console.warn("[queue-shuffle-in-place] getQueue returned", q);
        return toast("couldn't read the queue (Spotify changed?)");
      }
      if (items.length < 2) return toast("queue something first (2+ tracks)");
      const order = [...items];
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
      // Spotify has no confirmed "reorder" shape, so remove all and re-add; the uris are logged in case re-adding fails.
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
          console.warn("[queue-shuffle-in-place] removeFromQueue had no effect; still queued:", left);
          return toast("couldn't remove queue items (Spotify changed?), queue left as is");
        }
        if (left.length) console.warn("[queue-shuffle-in-place] still queued after 5 s, left in place:", left.map((i) => i.uri));
        await api.addToQueue(order.filter((i) => !still.has(key(i))).map(({ uri }) => ({ uri, uid: null })));
      } catch (e) {
        console.warn("[queue-shuffle-in-place] rewrite failed; original queue:", items.map((i) => i.uri), e);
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
            console.warn("[queue-shuffle-in-place] restore failed", e2);
          }
        }
        return toast("couldn't rewrite the queue, original track list is in the console");
      }
      toast(`shuffled ${removed.length} tracks`);
    },
  });
})();
