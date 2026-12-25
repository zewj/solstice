// Never played: removes tracks you've played before (per the History plugin) from Up next.
// Palette: "Never played: remove played tracks from up next"
(async () => {
  await solstice.ready;

  const NAME = "Never played";
  const toast = (t) => solstice.ui.toast(`${NAME}: ${t}`);
  const PASSES = 5; // Up next is a window that refills after each removal; stop after this many refills

  // Every recorded play, oldest first. history.js keeps them in IndexedDB; new ones wait in localStorage until they're there.
  // history.js can be switched off, so each plugin that reads plays has this same function (history.test.mjs compares them).
  async function loadPlays() {
    const store = solstice.storage("history");
    // Read before IndexedDB: a play leaves localStorage only once it's in there, so none is missed in between.
    const saved = store.get("plays", []);
    const waiting = Array.isArray(saved) ? saved.filter(Boolean) : [];
    let moved = [];
    try {
      const done = (r) => new Promise((ok, no) => ((r.onsuccess = () => ok(r.result)), (r.onerror = () => no(r.error))));
      const open = indexedDB.open("solstice-history", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("plays");
      const db = await done(open);
      try {
        moved = (await done(db.transaction("plays").objectStore("plays").getAll())).flat();
      } finally {
        db.close();
      }
    } catch (raw) {
      // Once plays have moved, the few in localStorage must not pass for the whole history.
      if (store.get("moved", false) === true) throw Object.assign(new Error("couldn't read the play history"), { what: "read the play history", raw });
    }
    const id = (p) => `${p.ts}|${p.uri}`;
    const ids = new Set(waiting.map(id));
    return (ids.size ? moved.filter((p) => !ids.has(id(p))).concat(waiting) : moved).sort((a, b) => a.ts - b.ts);
  }

  solstice.commands.register({
    id: "never-played.clean",
    title: "Never played: remove played tracks from up next",
    keywords: "unplayed fresh queue history filter",
    async run() {
      try {
        const played = new Set((await loadPlays()).map((p) => p.uri));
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
        toast(e?.what ? `couldn't ${e.what}` : "couldn't clean the queue (Spotify changed?)");
      }
    },
  });
})();
