// Volume per Track: remember "a bit louder/quieter" for specific tracks; applied whenever they play and undone
// after. Palette: "Volume per Track: louder for this track", "... quieter for this track", "... reset this track".
(async () => {
  await solstice.ready;
  const store = solstice.storage("volume-per-track");
  const toast = (t) => solstice.ui.toast(`Volume per Track: ${t}`);
  const STEP = 0.05;
  const clamp = (v) => Math.min(1, Math.max(0, v));
  let lastUri = null;
  let silent = false; // a track change was left alone because the volume was at 0
  let chain = Promise.resolve(); // one apply at a time: a fast skip must not read the volume mid-set
  const queue = (uri) => (chain = chain.then(() => apply(uri)).catch((e) => console.warn("[volume-per-track]", e)));

  // While these keys are stored, that plugin is moving the volume and will put it back. A fade takes 60 s: a key that
  // stays much longer was left by a crash and its plugin is off, so it is ignored.
  const FADE_MAX_MS = 150000;
  const fades = [["sleep-timer-plus", "restoreVolume"], ["alarm-clock", "rampTarget"]].map(([ns, key]) => ({ store: solstice.storage(ns), key, since: 0 }));
  const fading = () =>
    fades.filter((f) => {
      if (f.store.get(f.key, null) == null) return void (f.since = 0);
      f.since ||= Date.now();
      return Date.now() - f.since < FADE_MAX_MS;
    }).length > 0;
  let waiting = false; // a fade is on: the current track's volume is set once it is over
  const afterFade = () =>
    setTimeout(() => {
      if (fading()) return afterFade();
      // One more second: alarm-clock drops its key just before its last volume change lands.
      setTimeout(() => ((waiting = false), queue(lastUri)), 1000);
    }, 1000);

  // "base" is your normal volume, kept while an offset track plays so it can be put back. Stored, so a reload doesn't lose it.
  async function apply(uri) {
    const off = store.get("offsets", {})[uri] ?? 0;
    let base = store.get("base", null);
    if (base == null && !off) return;
    const now = Number(await solstice.playback.getVolume());
    if (waiting) return;
    if (fading()) return (waiting = true), void afterFade();
    if (!(now >= 0 && now <= 1)) {
      console.warn("[volume-per-track] getVolume returned", now);
      return toast("couldn't read the volume (Spotify changed?)");
    }
    const applied = store.get("applied", null);
    // Muted by you: an offset must not make sound. Base stays stored, since unmuting brings back the volume we set.
    if (now === 0 && applied !== 0) return void (silent = true);
    const fresh = silent && applied != null && Math.abs(now - applied) > 0.005; // a new level instead of an unmute
    silent = false;
    // You changed the volume yourself since we set it: shift your normal by the same amount, keep the offset undoable.
    if (base != null && !fresh) base = clamp(base + now - (applied ?? now));
    else base = now;
    const vol = clamp(base + off);
    // Stored first (a full storage must not leave an offset nobody undoes); put back if the volume didn't take,
    // so a failed set can't shift your normal by the offset.
    const prev = { base: store.get("base", null), applied };
    const put = (b, a) => (b == null ? (store.remove("base"), store.remove("applied")) : (store.set("base", b), store.set("applied", a)));
    put(off ? base : null, vol);
    try {
      await solstice.playback.setVolume(vol);
    } catch (e) {
      put(prev.base, prev.applied);
      throw e;
    }
  }

  solstice.player.onChange((s) => {
    const uri = s?.item?.uri;
    if (!uri || uri === lastUri) return;
    lastUri = uri;
    queue(uri);
  });

  function adjust(delta) {
    const uri = solstice.player.state()?.item?.uri;
    if (!uri) return toast("nothing playing");
    const offsets = store.get("offsets", {});
    const off = delta ? Math.round(((offsets[uri] ?? 0) + delta) * 100) / 100 : 0;
    if (off) offsets[uri] = off;
    else delete offsets[uri];
    store.set("offsets", offsets);
    toast(off ? `this track plays ${off > 0 ? "+" : ""}${Math.round(off * 100)}%` : "this track plays at your normal volume");
    return queue(uri);
  }

  solstice.commands.register({ id: "volume-per-track.up", title: "Volume per Track: louder for this track", run: () => adjust(STEP) });
  solstice.commands.register({ id: "volume-per-track.down", title: "Volume per Track: quieter for this track", run: () => adjust(-STEP) });
  solstice.commands.register({ id: "volume-per-track.reset", title: "Volume per Track: reset this track", run: () => adjust(0) });
})();
