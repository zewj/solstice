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
      try {
        await api.removeFromQueue(items.map(({ uri, uid }) => ({ uri, uid: uid ?? null })));
        await new Promise((r) => setTimeout(r, 300));
        const after = (await api.getQueue())?.queued;
        // If the remove silently did nothing, re-adding would double the queue.
        if (!(after?.length < items.length)) {
          console.warn("[queue-shuffle-in-place] removeFromQueue had no effect; queue after:", after);
          return toast("couldn't remove queue items (Spotify changed?), queue left as is");
        }
        await api.addToQueue(order.map(({ uri }) => ({ uri, uid: null })));
      } catch (e) {
        console.warn("[queue-shuffle-in-place] rewrite failed; original queue:", items.map((i) => i.uri), e);
        return toast("couldn't rewrite the queue, original track list is in the console");
      }
      toast(`shuffled ${items.length} tracks`);
    },
  });
})();
