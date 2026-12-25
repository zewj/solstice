// History: a private play log kept only on this PC; the other stats plugins read it.
//   History: export as JSON    History: clear
// A play is kept once you've listened 30 s (or half of a shorter track), paused time excluded.
(async () => {
  await solstice.ready;

  const store = solstice.storage("history");
  // Without IndexedDB everything stays in localStorage: at ~280 chars a play this is well under the ~5 M-char quota shared with Spotify.
  const CAP = 5000;
  const MONTH_MS = 2592e6;
  const FLUSH_MS = 30000;
  const MIN_MS = 30000;

  let pending = [];
  let cur = null; // { entry, playingSince, durationMs, pos, at } (pos: track position when last checked, at)
  let warnedFull = false;

  // Plays wait in localStorage ("plays", written at once, even while closing) until move() has them in IndexedDB.
  // Every play from versions before IndexedDB is in that same list, so moving those over is the same step.
  // The only parse of "plays": after this the list lives in memory and save just appends and writes.
  const stored = store.get("plays", null);
  if (!Array.isArray(stored)) {
    // An unreadable log would be overwritten by the next flush: keep the raw text.
    try {
      const raw = localStorage.getItem("solstice.history.plays");
      if (raw != null) {
        localStorage.setItem("solstice.history.plays-corrupt", raw);
        console.error("[history] the saved plays can't be read; kept as solstice.history.plays-corrupt");
      }
    } catch (e) {
      console.error("[history] can't back up the unreadable plays", e);
    }
  }
  let plays = Array.isArray(stored) ? stored.filter(Boolean) : [];
  let works = null; // whether the last try to use IndexedDB worked; null before the first
  let job = null; // one IndexedDB write or clear at a time

  // Tells play-counts (and anyone else) what a write added and dropped, so they needn't re-read everything.
  function changed(removed, added, cleared = false) {
    try {
      window.dispatchEvent(new CustomEvent("solstice:history", { detail: { removed, added, cleared } }));
    } catch (e) {
      console.error("[history]", e);
    }
  }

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

  const id = (p) => `${p.ts}|${p.uri}`;
  const byId = (list) => new Map(list.map((p) => [id(p), p]));

  // Runs fn on the store in one transaction; resolves to fn's result once everything is on disk.
  async function withStore(mode, fn) {
    const open = indexedDB.open("solstice-history", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("plays");
    const db = await new Promise((ok, no) => ((open.onsuccess = () => ok(open.result)), (open.onerror = () => no(open.error))));
    try {
      return await new Promise((ok, no) => {
        const tx = db.transaction("plays", mode, { durability: "strict" });
        const result = fn(tx.objectStore("plays"));
        tx.oncomplete = () => ok(result);
        tx.onabort = () => no(tx.error);
      });
    } finally {
      db.close();
    }
  }

  // Moves the waiting plays into IndexedDB. Stopping at any point is safe: they leave localStorage only after they've
  // been read back, and moving a play twice replaces it. One record holds a month, which reads 7x faster than one per play.
  async function moveNow() {
    const batch = byId(plays.concat(pending));
    const months = new Map();
    for (const p of batch.values()) {
      const m = Math.floor(p.ts / MONTH_MS) || 0;
      if (!months.has(m)) months.set(m, []);
      months.get(m).push(p);
    }
    await withStore("readwrite", (s) => {
      for (const [m, added] of months)
        s.get(m).onsuccess = (e) => s.put([...byId((e.target.result || []).concat(added)).values()].sort((a, b) => a.ts - b.ts), m);
    });
    const back = new Map();
    await withStore("readonly", (s) => {
      for (const m of months.keys()) s.get(m).onsuccess = (e) => byId(e.target.result || []).forEach((p, k) => back.set(k, p));
    });
    for (const [k, p] of batch) if (JSON.stringify(back.get(k)) !== JSON.stringify(p)) throw new Error("a play didn't read back from IndexedDB");

    const unsaved = pending.filter((p) => batch.has(id(p)));
    plays = plays.filter((p) => !batch.has(id(p)));
    pending = pending.filter((p) => !batch.has(id(p)));
    if (plays.length) store.set("plays", plays);
    else store.remove("plays");
    store.set("moved", true); // from now on readers must not take localStorage for the whole history
    if (unsaved.length) changed([], unsaved);
  }

  let again = false; // asked to move while a move was running
  async function move() {
    if (job) return void (again = true);
    if (!(plays.length || pending.length)) return;
    try {
      await (job = moveNow());
      works = true;
    } catch (e) {
      if (works !== false) console.error("[history] can't use IndexedDB, keeping plays in localStorage", e);
      works = false;
    } finally {
      job = null;
    }
    if (again) {
      again = false;
      move();
    }
  }

  const durationOf = (item) => item?.duration?.milliseconds ?? (typeof item?.duration === "number" ? item.duration : 0);

  const minMs = (c) => (c.durationMs ? Math.min(MIN_MS, c.durationMs / 2) : MIN_MS);
  const posOf = (s, now) => s.positionAsOfTimestamp + (s.isPaused ? 0 : (now - s.timestamp) * (s.speed || 1));

  function start(item, now, isPaused) {
    const artists = item.artists || [];
    cur = {
      entry: {
        uri: item.uri,
        name: item.name || "",
        artists: artists.map((a) => a.name),
        artistUris: artists.map((a) => a.uri),
        album: item.album?.name || "",
        albumUri: item.album?.uri || "",
        ts: now,
        ms: 0,
      },
      playingSince: isPaused ? null : now,
      durationMs: durationOf(item),
    };
  }

  // Counts the time played since the last check of the same track. onChange is silent when a track starts over
  // (repeat-one, or queued twice), so that shows only as a position that ran past the end and wrapped to the start.
  // The window allows for buffering and a 12 s crossfade; anything else is a seek and stays one play.
  // shortcut: tracks under 30 s can wrap more than once between checks, so their repeats stay one play.
  function advance(state, now) {
    const speed = state.speed || 1;
    const pos = posOf(state, now);
    if (cur.playingSince != null) {
      const wrapped = pos - (cur.pos + (now - cur.at) * speed - cur.durationMs);
      if (cur.durationMs > MIN_MS && now - cur.at < 4 * FLUSH_MS && wrapped > -5000 && wrapped < 13000) {
        const restarted = Math.min(now, Math.max(cur.playingSince, now - pos / speed));
        finish(restarted);
        start(state.item, restarted, false);
      }
      cur.entry.ms += now - cur.playingSince;
    }
    // Left paused before it counted (overnight, or since Spotify opened): the play belongs to when it resumed.
    else if (!state.isPaused && cur.entry.ms < minMs(cur)) cur.entry.ts = now;
    cur.playingSince = state.isPaused ? null : now;
    cur.pos = pos;
    cur.at = now;
  }

  function finish(now) {
    if (!cur) return;
    if (cur.playingSince != null) cur.entry.ms += now - cur.playingSince;
    cur.playingSince = null;
    // A suspended PC keeps "playing" time running; a single listen can't sensibly exceed the track.
    if (cur.durationMs) cur.entry.ms = Math.min(cur.entry.ms, cur.durationMs);
    cur.entry.ms = Math.round(cur.entry.ms);
    if (cur.entry.ms >= minMs(cur)) pending.push(cur.entry);
    cur = null;
  }

  function onState(state) {
    try {
      const now = Date.now();
      const item = state?.item;
      const valid = item && item.uri && item.type !== "ad";
      if (cur && valid && item.uri === cur.entry.uri) {
        // Same track: play/pause toggle.
        advance(state, now);
        return;
      }
      finish(now);
      if (!valid) return;
      start(item, now, state.isPaused);
      cur.pos = posOf(state, now);
      cur.at = now;
    } catch (e) {
      console.error("[history]", e);
    }
  }

  function flush() {
    save();
    move();
  }

  function save() {
    if (!pending.length) return;
    const all = plays.concat(pending);
    let next = works === false && all.length > CAP ? all.slice(-CAP) : all;
    // localStorage is ~5 M chars per origin, shared with Spotify. On quota errors move() takes the plays from memory;
    // only when IndexedDB doesn't work either, drop the oldest fifth and retry.
    for (;;) {
      try {
        store.set("plays", next);
        const added = pending;
        plays = next;
        pending = [];
        changed(all.slice(0, all.length - next.length), added);
        return;
      } catch (e) {
        if (works !== false || next.length <= 1) {
          console.error("[history] can't save", e);
          return;
        }
        next = next.slice(Math.ceil(next.length / 5));
        if (!warnedFull) {
          warnedFull = true;
          solstice.ui.toast("History: storage is full, so the oldest plays were dropped. Export now and then to keep a full copy.");
        }
      }
    }
  }

  // On close, log the track in progress too, so quitting mid-song doesn't lose it.
  function flushNow() {
    try {
      finish(Date.now());
      flush();
    } catch (e) {
      console.error("[history]", e);
    }
  }

  move();
  solstice.player.onChange(onState);
  setInterval(() => {
    try {
      const state = cur && solstice.player.state();
      if (state?.item?.uri === cur?.entry.uri && cur) advance(state, Date.now());
    } catch {
      // The player can be missing for a moment while it restarts; onChange still tracks the play.
    }
    try {
      flush();
    } catch (e) {
      console.error("[history]", e);
    }
  }, FLUSH_MS);
  document.addEventListener("visibilitychange", () => {
    try {
      if (document.visibilityState === "hidden") flush();
    } catch (e) {
      console.error("[history]", e);
    }
  });
  window.addEventListener("beforeunload", flushNow);

  solstice.commands.register({
    id: "history.export",
    title: "History: export as JSON",
    keywords: "scrobble backup download",
    run: async () => {
      save();
      const all = [...byId((await loadPlays()).concat(pending)).values()];
      const blob = new Blob([JSON.stringify(all)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `spotify-history-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      solstice.ui.toast(`History: exported ${all.length.toLocaleString()} plays`);
    },
  });

  solstice.commands.register({
    id: "history.clear",
    title: "History: clear",
    keywords: "delete reset scrobble",
    run: async () => {
      const n = await loadPlays().then((all) => (all.length + pending.length).toLocaleString(), () => "");
      solstice.ui.dialog({
        title: "Clear listening history?",
        body: `This deletes all ${n && `${n} `}recorded plays from this PC. Stats, Wrapped and streaks start over. Export first if you want a copy.`,
        buttons: [
          { label: "Cancel" },
          {
            label: "Delete history",
            primary: true,
            onClick: async (close) => {
              try {
                while (job) await job.catch(() => {});
                // Holding the job keeps move() from putting plays back between the two deletes.
                await (job = withStore("readwrite", (s) => void s.clear()));
              } catch (e) {
                console.error("[history]", e);
                if (store.get("moved", false) === true) {
                  job = null;
                  return solstice.ui.toast("History: couldn't clear, nothing was deleted. Try again after restarting Spotify.");
                }
              }
              store.remove("plays");
              store.remove("plays-corrupt");
              plays = [];
              pending = [];
              job = null;
              changed([], [], true);
              close();
              solstice.ui.toast("History: cleared");
            },
          },
        ],
      });
    },
  });
})();
