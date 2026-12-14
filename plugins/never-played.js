// Never played: removes tracks you've played before (per the History plugin) from Up next.
// Palette: "Never played: remove played tracks from up next"
(async () => {
  await solstice.ready;

  const NAME = "Never played";
  const toast = (t) => solstice.ui.toast(`${NAME}: ${t}`);
  const PASSES = 5; // Up next is a window that refills after each removal; stop after this many refills

  solstice.commands.register({
    id: "never-played.clean",
    title: "Never played: remove played tracks from up next",
    keywords: "unplayed fresh queue history filter",
    async run() {
      try {
        const plays = solstice.storage("history").get("plays", []);
        const played = new Set(Array.isArray(plays) ? plays.map((p) => p?.uri).filter(Boolean) : []);
        if (!played.size) return toast("no plays recorded yet (the History plugin records them)");
        const api = solstice.player.api;
        const removed = new Set();
        for (let pass = 0; pass < PASSES; pass++) {
          const q = await api.getQueue();
          if (!Array.isArray(q?.nextUp)) {
            console.warn(`[${NAME}] getQueue returned`, q);
            return toast("couldn't read the queue (Spotify changed?)");
          }
          const hits = q.nextUp.filter((i) => played.has(i?.uri) && !removed.has(i.uid));
          if (!hits.length) break;
          // Without a uid Spotify might remove a different copy of the track.
          if (hits.some((i) => !i.uid)) {
            console.warn(`[${NAME}] items without uid`, hits);
            return toast("queue items have no uid, not removing (Spotify changed?)");
          }
          await api.removeFromQueue(hits.map(({ uri, uid }) => ({ uri, uid })));
          hits.forEach((i) => removed.add(i.uid));
          // getQueue lags the removal; wait (up to ~2 s) until it shows, so the next pass sees the refilled window.
          for (let t = 0; t < 10; t++) {
            await new Promise((r) => setTimeout(r, 200));
            const now = await api.getQueue();
            if (!now?.nextUp?.some((i) => removed.has(i?.uid))) break;
          }
        }
        toast(removed.size ? `removed ${removed.size} played track${removed.size > 1 ? "s" : ""}` : "nothing played before in Up next");
      } catch (e) {
        console.warn(`[${NAME}]`, e);
        toast("couldn't clean the queue (Spotify changed?)");
      }
    },
  });
})();
