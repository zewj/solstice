// Loop Section: A-B repeat inside the current track; changing track clears it.
// Palette: "Loop Section: set A", "Loop Section: set B", "Loop Section: clear".
(async () => {
  await solstice.ready;
  const toast = (t) => solstice.ui.toast(`Loop Section: ${t}`);
  const pos = (s) => s.positionAsOfTimestamp + (s.isPaused ? 0 : (Date.now() - s.timestamp) * (s.speed || 1));
  const fmt = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
  let a = null, b = null, uri = null, timer = null, seekedAt = 0;
  let last = 0, lastAt = 0, outside = false; // outside: you scrubbed past B, so playback is left alone until it is before B again

  // For skip-intros: an outro mark must not end a track while it loops.
  globalThis.solsticeLoopUri = () => (a != null && b != null && !outside ? uri : null);

  const clear = () => {
    clearInterval(timer);
    a = b = uri = timer = null;
  };

  function check() {
    try {
      const s = solstice.player.state();
      if (s?.item?.uri !== uri) return clear();
      if (a == null || b == null) return;
      const at = pos(s), now = Date.now();
      const dur = s.item.duration?.milliseconds ?? s.item.duration;
      // A B in the track's last moments would be missed between two checks: the next track starts first.
      const end = dur > 0 ? Math.max(a, Math.min(b, dur - 500)) : b;
      if (at < end) outside = false;
      else if (at - last > (now - lastAt) * (s.speed || 1) + 1500) outside = true;
      last = at;
      lastAt = now;
      // Give Spotify's state half a second to catch up after our own seek, or we'd seek twice.
      if (!outside && now - seekedAt > 500 && at >= end) {
        seekedAt = now;
        solstice.player.seek(a);
      }
    } catch (e) {
      console.warn("[loop-section]", e);
      clear();
    }
  }

  function mark(which) {
    const s = solstice.player.state();
    const p = s && pos(s);
    if (!s?.item?.uri || !Number.isFinite(p)) {
      console.warn("[loop-section] unexpected state", s);
      return toast("couldn't read the position (Spotify changed?)");
    }
    if (s.item.uri !== uri) {
      clear();
      uri = s.item.uri;
    }
    if (which === "A") a = p;
    else b = p;
    last = p;
    lastAt = Date.now();
    outside = false;
    if (a != null && b != null && b <= a) {
      if (which === "A") b = null;
      else a = null;
      clearInterval(timer);
      timer = null;
      return toast(`B must come after A; set ${which === "A" ? "B" : "A"} again`);
    }
    if (a != null && b != null && !timer) timer = setInterval(check, 250);
    toast(a != null && b != null ? `looping ${fmt(a)}–${fmt(b)}` : `${which} set at ${fmt(p)}`);
  }

  solstice.commands.register({ id: "loop-section.a", title: "Loop Section: set A", keywords: "repeat ab", run: () => mark("A") });
  solstice.commands.register({ id: "loop-section.b", title: "Loop Section: set B", keywords: "repeat ab", run: () => mark("B") });
  solstice.commands.register({
    id: "loop-section.clear",
    title: "Loop Section: clear",
    run() {
      clear();
      toast("off");
    },
  });
})();
