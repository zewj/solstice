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
      let q;
      try {
        q = await api.getQueue();
      } catch (e) {
        q = e;
      }
      const items = [...(q?.queued ?? []), ...(q?.nextUp ?? [])];
      if (!Array.isArray(q?.queued) || !items.every((i) => typeof i?.uri === "string")) {
        console.warn("[queue-dedup] getQueue returned", q);
        return toast("couldn't read the queue (Spotify changed?)");
      }
      const kept = new Map(); // uri -> the copy that stays
      const dupes = items.filter((i) => {
        if (!kept.has(i.uri)) return void kept.set(i.uri, i);
        // The same row listed twice: removing its uid would take the kept copy too.
        return !i.uid || i.uid !== kept.get(i.uri).uid;
      });
      if (!dupes.length) return toast("no duplicates");
      // Without a uid Spotify can't tell the copies apart and might remove the one we keep.
      if (dupes.some((i) => !i.uid)) {
        console.warn("[queue-dedup] items without uid", dupes);
        return toast("queue items have no uid, not removing (Spotify changed?)");
      }
      try {
        await api.removeFromQueue(dupes.map(({ uri, uid }) => ({ uri, uid })));
      } catch (e) {
        console.warn("[queue-dedup] removeFromQueue failed", e);
        return toast("couldn't remove the duplicates (Spotify changed?)");
      }
      toast(`removed ${dupes.length} duplicate${dupes.length > 1 ? "s" : ""}`);
    },
  });
})();
