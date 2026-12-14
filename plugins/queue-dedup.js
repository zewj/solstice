// Queue Dedup: removes repeat copies of a track (same uri) from what's coming up, queued and "next from" alike.
// The first copy stays. Palette: "Queue Dedup: remove duplicates".
(async () => {
  await solstice.ready;
  const toast = (t) => solstice.ui.toast(`Queue Dedup: ${t}`);

  solstice.commands.register({
    id: "queue-dedup.run",
    title: "Queue Dedup: remove duplicates",
    keywords: "duplicate queue clean",
    async run() {
      const api = solstice.player.api;
      const q = await api.getQueue();
      const items = [...(q?.queued ?? []), ...(q?.nextUp ?? [])];
      if (!Array.isArray(q?.queued) || !items.every((i) => typeof i?.uri === "string")) {
        console.warn("[queue-dedup] getQueue returned", q);
        return toast("couldn't read the queue (Spotify changed?)");
      }
      const seen = new Set();
      const dupes = items.filter((i) => {
        if (seen.has(i.uri)) return true;
        seen.add(i.uri);
        return false;
      });
      if (!dupes.length) return toast("no duplicates");
      // Without a uid Spotify can't tell the copies apart and might remove the one we keep.
      if (dupes.some((i) => !i.uid)) {
        console.warn("[queue-dedup] items without uid", dupes);
        return toast("queue items have no uid, not removing (Spotify changed?)");
      }
      await api.removeFromQueue(dupes.map(({ uri, uid }) => ({ uri, uid })));
      toast(`removed ${dupes.length} duplicate${dupes.length > 1 ? "s" : ""}`);
    },
  });
})();
