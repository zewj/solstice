// Artist stats: your history with the artist playing now, from the local play history (history.js).
//   Artist stats: current artist
// Counts only what you've played; Spotify's full catalog size isn't known here.
(async () => {
  await solstice.ready;

  const SUBDUED = "color:var(--text-subdued,#b3b3b3)";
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
  const el = (tag, css = "", text = "") => Object.assign(document.createElement(tag), { textContent: text, style: css });
  const date = (ts) => new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

  async function show() {
    const item = solstice.player.state()?.item;
    const artist = item?.type !== "ad" && item?.artists?.[0];
    if (!artist) return solstice.ui.toast("Artist stats: nothing playing");
    const mine = (await loadPlays()).filter((p) => (artist.uri ? p.artistUris?.includes(artist.uri) : p.artists?.includes(artist.name)));
    const body = el("div");
    if (!mine.length) {
      body.append(el("p", "margin:0;" + SUBDUED, `No plays of ${artist.name} in your history yet. The track playing now is added when it ends.`));
      solstice.ui.dialog({ title: artist.name, body });
      return;
    }
    const tracks = new Map();
    const albums = new Set();
    let ms = 0, first = Infinity, last = 0;
    for (const p of mine) {
      const t = tracks.get(p.uri) || { name: p.name, plays: 0 };
      t.plays++;
      tracks.set(p.uri, t);
      if (p.albumUri || p.album) albums.add(p.albumUri || p.album);
      ms += p.ms || 0;
      first = Math.min(first, p.ts);
      last = Math.max(last, p.ts);
    }

    const dl = el("dl", "display:grid;grid-template-columns:auto 1fr;gap:6px 16px;margin:0");
    const row = (k, v) => dl.append(el("dt", SUBDUED, k), el("dd", "margin:0;font-variant-numeric:tabular-nums", v));
    row("Plays", mine.length.toLocaleString());
    row("Minutes listened", Math.round(ms / 60000).toLocaleString());
    row("Different tracks", tracks.size.toLocaleString());
    row("Different albums", albums.size.toLocaleString());
    row("First listen", date(first));
    row("Latest listen", date(last));
    body.append(dl);

    body.append(el("h3", "margin:20px 0 8px;font-size:15px", "Your most played"));
    const ol = el("ol", "margin:0;padding-left:24px;display:grid;gap:4px");
    for (const t of [...tracks.values()].sort((a, b) => b.plays - a.plays).slice(0, 5)) {
      const li = el("li", "", t.name);
      li.append(el("span", SUBDUED, ` · ${t.plays} ${t.plays === 1 ? "play" : "plays"}`));
      ol.append(li);
    }
    body.append(ol, el("p", "margin:16px 0 0;font-size:13px;" + SUBDUED, "From your local history only. The track playing now is added when it ends."));
    solstice.ui.dialog({ title: artist.name, body });
  }

  solstice.commands.register({ id: "artist-stats.show", title: "Artist stats: current artist", keywords: "history deep dive band", run: show });
})();
