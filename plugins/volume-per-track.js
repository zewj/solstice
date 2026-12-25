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

  // "base" is your normal volume, kept while an offset track plays so it can be put back. Stored, so a reload doesn't lose it.
  async function apply(uri) {
    const off = store.get("offsets", {})[uri] ?? 0;
    let base = store.get("base", null);
    if (base == null && !off) return;
    const now = Number(await solstice.playback.getVolume());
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
