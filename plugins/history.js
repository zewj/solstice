// History: a private play log kept only on this PC; the other stats plugins read it.
//   History: export as JSON    History: clear
// A play is kept once you've listened 30 s (or half of a shorter track), paused time excluded.
(async () => {
  await solstice.ready;

  const store = solstice.storage("history");
  const CAP = 5000; // ~280 chars a play: stays well under the ~5 M-char localStorage quota shared with Spotify
  const FLUSH_MS = 30000;
  const MIN_MS = 30000;

  let pending = [];
  let cur = null; // { entry, playingSince, durationMs }
  let warnedFull = false;

  // Older versions kept up to 50000 plays; trim those once on load so the next flush fits.
  const stored = store.get("plays", []);
  if (Array.isArray(stored) && stored.length > CAP) {
    try {
      store.set("plays", stored.slice(-CAP));
    } catch (e) {
      console.error("[history] can't trim", e);
    }
  }

  const durationOf = (item) => item?.duration?.milliseconds ?? (typeof item?.duration === "number" ? item.duration : 0);

  function finish(now) {
    if (!cur) return;
    if (cur.playingSince != null) cur.entry.ms += now - cur.playingSince;
    cur.playingSince = null;
    // A suspended PC keeps "playing" time running; a single listen can't sensibly exceed the track.
    if (cur.durationMs) cur.entry.ms = Math.min(cur.entry.ms, cur.durationMs);
    cur.entry.ms = Math.round(cur.entry.ms);
    const min = cur.durationMs ? Math.min(MIN_MS, cur.durationMs / 2) : MIN_MS;
    if (cur.entry.ms >= min) pending.push(cur.entry);
    cur = null;
  }

  function onState(state) {
    try {
      const now = Date.now();
      const item = state?.item;
      const valid = item && item.uri && item.type !== "ad";
      if (cur && valid && item.uri === cur.entry.uri) {
        // Same track: play/pause toggle.
        if (cur.playingSince != null) cur.entry.ms += now - cur.playingSince;
        cur.playingSince = state.isPaused ? null : now;
        return;
      }
      finish(now);
      if (!valid) return;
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
        playingSince: state.isPaused ? null : now,
        durationMs: durationOf(item),
      };
    } catch (e) {
      console.error("[history]", e);
    }
  }

  function flush() {
    if (!pending.length) return;
    let plays = store.get("plays", []);
    if (!Array.isArray(plays)) plays = [];
    plays = plays.concat(pending);
    if (plays.length > CAP) plays = plays.slice(-CAP);
    // localStorage is ~5 M chars per origin, shared with Spotify: on quota errors drop the oldest fifth and retry.
    for (;;) {
      try {
        store.set("plays", plays);
        pending = [];
        return;
      } catch (e) {
        if (plays.length <= 1) {
          console.error("[history] can't save", e);
          return;
        }
        plays = plays.slice(Math.ceil(plays.length / 5));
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

  solstice.player.onChange(onState);
  setInterval(() => {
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
    run: () => {
      flush();
      const plays = store.get("plays", []);
      const blob = new Blob([JSON.stringify(plays)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `spotify-history-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      solstice.ui.toast(`History: exported ${plays.length} plays`);
    },
  });

  solstice.commands.register({
    id: "history.clear",
    title: "History: clear",
    keywords: "delete reset scrobble",
    run: () => {
      const n = store.get("plays", []).length + pending.length;
      solstice.ui.dialog({
        title: "Clear listening history?",
        body: `This deletes all ${n} recorded plays from this PC. Stats, Wrapped and streaks start over. Export first if you want a copy.`,
        buttons: [
          { label: "Cancel" },
          {
            label: "Delete history",
            primary: true,
            onClick: (close) => {
              pending = [];
              store.set("plays", []);
              close();
              solstice.ui.toast("History: cleared");
            },
          },
        ],
      });
    },
  });
})();
