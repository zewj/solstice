// Play counts: how often you've played what's on now, from the local play history (history.js).
//   Play counts: current track, artist and album    Play counts: show or hide badge
// The badge sits after the now-playing title and updates on track change.
(async () => {
  await solstice.ready;

  // Needs a live check: where the badge goes. Falls back to no badge if it isn't found.
  const NOW_PLAYING = '[data-testid="now-playing-widget"]';

  const prefs = solstice.storage("play-counts");
  const loadPlays = () => {
    const p = solstice.storage("history").get("plays", []);
    return Array.isArray(p) ? p : [];
  };

  function counts() {
    const item = solstice.player.state()?.item;
    if (!item?.uri || item.type === "ad") return null;
    const artistUri = item.artists?.[0]?.uri;
    const albumUri = item.album?.uri;
    const c = { item, track: 0, artist: 0, album: 0 };
    for (const p of loadPlays()) {
      if (p.uri === item.uri) c.track++;
      if (artistUri && p.artistUris?.includes(artistUri)) c.artist++;
      if (albumUri && p.albumUri === albumUri) c.album++;
    }
    return c;
  }
  const times = (n) => `${n.toLocaleString()} ${n === 1 ? "play" : "plays"}`;

  function badge() {
    try {
      document.getElementById("solstice-play-count")?.remove();
      if (!prefs.get("badge", false)) return;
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

  // history.js logs a play when the next track starts and saves within 30 s, so refresh a bit after each change.
  solstice.player.onChange(() => {
    badge();
    setTimeout(badge, 31000);
  });

  solstice.commands.register({
    id: "play-counts.show",
    title: "Play counts: current track, artist and album",
    keywords: "history how many times",
    run: () => {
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

  solstice.commands.register({
    id: "play-counts.badge",
    title: "Play counts: show or hide badge",
    keywords: "now playing label",
    run: () => {
      const on = !prefs.get("badge", false);
      prefs.set("badge", on);
      badge();
      solstice.ui.toast(on ? "Play counts: badge on" : "Play counts: badge off");
    },
  });
})();
