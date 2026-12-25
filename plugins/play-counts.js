// Play counts: how often you've played what's on now, from the local play history (history.js).
//   Play counts: current track, artist and album    Play counts: show or hide badge
// The badge sits after the now-playing title and updates on track change and when a play is saved.
(async () => {
  await solstice.ready;

  // Needs a live check: where the badge goes. Falls back to no badge if it isn't found.
  const NOW_PLAYING = '[data-testid="now-playing-widget"]';

  const prefs = solstice.storage("play-counts");
  // Counts per track, artist and album uri: built from the stored history on first use, then kept
  // current from history.js's "solstice:history" events instead of re-reading everything per track change.
  let idx = null;
  let building = null;
  let events = 0;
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
  const bump = (m, k, d) => m.set(k, (m.get(k) || 0) + d);
  function tally(p, d) {
    if (!p) return;
    bump(idx.track, p.uri, d);
    for (const a of new Set(Array.isArray(p.artistUris) ? p.artistUris : [])) bump(idx.artist, a, d); // a play counts once per artist
    bump(idx.album, p.albumUri, d);
  }
  function index() {
    building ??= (async () => {
      let plays, seen;
      do {
        seen = events;
        plays = await loadPlays();
      } while (seen !== events); // the history changed meanwhile: this read may or may not have it
      idx = { track: new Map(), artist: new Map(), album: new Map() };
      for (const p of plays) tally(p, 1);
    })().finally(() => (building = null));
    return building;
  }
  window.addEventListener("solstice:history", (e) => {
    events++;
    // Not built yet: the first build reads the saved plays.
    if (e.detail?.cleared) idx = null;
    else if (idx) {
      for (const p of e.detail?.removed || []) tally(p, -1);
      for (const p of e.detail?.added || []) tally(p, 1);
    }
    badge();
  });

  function counts() {
    const item = solstice.player.state()?.item;
    if (!item?.uri || item.type === "ad") return null;
    const artistUri = item.artists?.[0]?.uri;
    const albumUri = item.album?.uri;
    const { track, artist, album } = idx;
    return {
      item,
      track: track.get(item.uri) || 0,
      artist: (artistUri && artist.get(artistUri)) || 0,
      album: (albumUri && album.get(albumUri)) || 0,
    };
  }
  function setBadge(on) {
    prefs.set("badge", on);
    badge();
  }
  const times = (n) => `${n.toLocaleString()} ${n === 1 ? "play" : "plays"}`;

  function badge() {
    try {
      document.getElementById("solstice-play-count")?.remove();
      if (!prefs.get("badge", false)) return;
      if (!idx) return void index().then(badge, (e) => console.error("[play-counts]", e));
      const c = counts();
      const host = document.querySelector(NOW_PLAYING);
      if (!c || !host) return;
      const b = document.createElement("span");
      b.id = "solstice-play-count";
      b.textContent = times(c.track);
      b.title = `You've played this track ${times(c.track)}`;
      b.style.cssText =
        "display:inline-block;margin:4px 0 0;padding:1px 8px;border-radius:4px;font:600 11px system-ui,sans-serif;" +
        "color:var(--text-subdued,#b3b3b3);border:1px solid var(--essential-subdued,#7c7c7c);white-space:nowrap;width:max-content";
      host.append(b);
    } catch (e) {
      console.error("[play-counts]", e);
    }
  }

  solstice.player.onChange(badge);

  solstice.commands.register({
    id: "play-counts.show",
    title: "Play counts: current track, artist and album",
    keywords: "history how many times",
    run: async () => {
      while (!idx) await index();
      const c = counts();
      if (!c) return solstice.ui.toast("Play counts: nothing playing");
      const lines = [
        `${c.item.name}: ${times(c.track)}`,
        `${c.item.artists?.[0]?.name ?? "Artist"}: ${times(c.artist)}`,
        `${c.item.album?.name ?? "Album"}: ${times(c.album)}`,
      ];
      const body = document.createElement("ul");
      body.style.cssText = "margin:0;padding-left:20px;display:grid;gap:6px";
      for (const l of lines) body.append(Object.assign(document.createElement("li"), { textContent: l }));
      const note = Object.assign(document.createElement("p"), {
        textContent: "Counted from your local history. The track playing now is added when it ends.",
      });
      note.style.cssText = "margin:12px 0 0;color:var(--text-subdued,#b3b3b3);font-size:13px";
      const wrap = document.createElement("div");
      wrap.append(body, note);
      solstice.ui.dialog({ title: "Play counts", body: wrap });
    },
  });

  const page = solstice.settings?.register?.({
    file: "play-counts.js",
    fields: [
      {
        type: "toggle",
        label: "Badge next to the playing track",
        help: "Shows how often you've played it. The counts come from the History plugin.",
        get: () => !!prefs.get("badge", false),
        set: setBadge,
      },
    ],
    hideCommands: ["play-counts.badge"],
  });

  solstice.commands.register({
    id: "play-counts.badge",
    title: "Play counts: show or hide badge",
    keywords: "now playing label",
    run: () => {
      const on = !prefs.get("badge", false);
      setBadge(on);
      page?.refresh?.();
      solstice.ui.toast(on ? "Play counts: badge on" : "Play counts: badge off");
    },
  });
})();
