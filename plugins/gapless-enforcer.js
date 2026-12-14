// Gapless Enforcer: force gapless on and crossfade and Automix off for chosen playlists, albums or "Live"/"Mix" albums.
// Your own settings come back elsewhere. Palette: "Gapless Enforcer: force for what's playing",
// "... stop forcing for what's playing", "... live and mix albums on/off", "... list". Does nothing until a rule exists.
(async () => {
  await solstice.ready;
  const NAME = "Gapless Enforcer";
  const store = solstice.storage("gapless-enforcer");
  const cross = solstice.storage("crossfade-per-playlist");
  const toast = (t) => solstice.ui.toast(`${NAME}: ${t}`);
  const pb = () => solstice.platform?.getSettingsAPI?.()?.playback;
  const FORCED = { gapless: true, audioCrossfade: false, autoMix: false };
  const LIVE = /\b(live|mix)\b/i;
  const ctxOf = (s) => s?.context?.uri || null;
  const ctxName = (s) => s?.context?.metadata?.context_description || s?.item?.album?.name || ctxOf(s);

  const wanted = (s) => {
    const uri = ctxOf(s);
    if (!uri) return false;
    if (store.get("contexts", {})[uri]) return true;
    // Album playback only: the playing track's album is the context.
    return store.get("liveMix", false) && uri.startsWith("spotify:album:") && s?.item?.album?.uri === uri && LIVE.test(s.item.album.name ?? "");
  };

  // "saved" holds your own values while forcing (stored, so a reload still restores them).
  async function sync(s) {
    const p = pb();
    if (!Object.keys(FORCED).every((k) => p?.[k]?.setValue)) {
      console.warn(`[${NAME}] playback settings`, p);
      return toast("can't reach the playback settings (Spotify changed?)");
    }
    const saved = store.get("saved", null);
    if (wanted(s) && !saved) {
      const own = {};
      for (const k of Object.keys(FORCED)) own[k] = await p[k].getValue();
      // Crossfade per Playlist may be overriding crossfade right now; its saved value is the real one.
      const cf = cross.get("base", null);
      if (cf) Object.assign(own, { audioCrossfade: cf.on, audioCrossfadeMs: cf.ms });
      store.set("saved", own);
      for (const [k, v] of Object.entries(FORCED)) await p[k].setValue(v);
    } else if (!wanted(s) && saved) {
      for (const [k, v] of Object.entries(saved)) await p[k].setValue(v);
      store.remove("saved");
    }
  }

  let last = "";
  const check = (s) => {
    const key = `${ctxOf(s)}|${wanted(s)}`;
    if (key === last) return;
    last = key;
    sync(s).catch((e) => console.warn(`[${NAME}]`, e));
  };
  solstice.player.onChange(check);
  const recheck = () => {
    last = "";
    check(solstice.player.state());
  };

  solstice.commands.register({
    id: "gapless-enforcer.add",
    title: "Gapless Enforcer: force for what's playing",
    keywords: "gapless crossfade automix album live mix",
    run() {
      const s = solstice.player.state();
      const uri = ctxOf(s);
      if (!uri) return toast("nothing playing from a playlist or album");
      store.set("contexts", { ...store.get("contexts", {}), [uri]: ctxName(s) });
      recheck();
      toast(`gapless, no crossfade for "${ctxName(s)}"`);
    },
  });

  solstice.commands.register({
    id: "gapless-enforcer.remove",
    title: "Gapless Enforcer: stop forcing for what's playing",
    run() {
      const uri = ctxOf(solstice.player.state());
      const contexts = store.get("contexts", {});
      if (!contexts[uri]) return toast("not forcing anything for what's playing");
      delete contexts[uri];
      store.set("contexts", contexts);
      recheck();
      toast("your own settings apply here again");
    },
  });

  solstice.commands.register({
    id: "gapless-enforcer.livemix",
    title: "Gapless Enforcer: live and mix albums on/off",
    run() {
      const on = !store.get("liveMix", false);
      store.set("liveMix", on);
      recheck();
      toast(on ? "forcing gapless on albums named Live or Mix" : "live and mix albums use your own settings");
    },
  });

  solstice.commands.register({
    id: "gapless-enforcer.list",
    title: "Gapless Enforcer: list",
    run() {
      const lines = Object.values(store.get("contexts", {}));
      if (store.get("liveMix", false)) lines.push('Any album named "Live" or "Mix"');
      if (!lines.length) return toast("no rules yet");
      const ul = document.createElement("ul");
      ul.style.cssText = "margin:0;padding-left:20px;display:grid;gap:4px;max-height:50vh;overflow:auto";
      for (const l of lines) ul.append(Object.assign(document.createElement("li"), { textContent: l }));
      solstice.ui.dialog({ title: "Gapless forced for", body: ul, buttons: [{ label: "Close", primary: true }] });
    },
  });
})();
