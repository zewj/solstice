// Crossfade per Playlist: remember a crossfade length for a playlist or album and use it whenever that plays; your own setting comes back elsewhere.
// Palette: "Crossfade per Playlist: set for what's playing", "... clear for what's playing", "... list rules". Does nothing until a rule exists.
(async () => {
  await solstice.ready;
  const NAME = "Crossfade per Playlist";
  const store = solstice.storage("crossfade-per-playlist");
  const gapless = solstice.storage("gapless-enforcer"); // that plugin wins while it holds the settings
  const toast = (t) => solstice.ui.toast(`${NAME}: ${t}`);
  const pb = () => solstice.platform?.getSettingsAPI?.()?.playback;
  const ctxOf = (s) => s?.context?.uri || null;
  const ctxName = (s) => s?.context?.metadata?.context_description || s?.item?.album?.name || ctxOf(s);

  // rules: { [contextUri]: { ms, name } }. "base" is your own {on, ms}, kept while a rule is applied so a reload can restore it.
  async function sync() {
    const p = pb();
    if (!p?.audioCrossfade?.setValue || !p?.audioCrossfadeMs?.setValue) {
      console.warn(`[${NAME}] playback settings`, p);
      return toast("can't reach the crossfade setting (Spotify changed?)");
    }
    const base = store.get("base", null);
    if (gapless.get("saved", null)) {
      // Gapless Enforcer already saved your real setting and will restore it; hand ownership over.
      if (base) store.remove("base");
      return;
    }
    const rule = store.get("rules", {})[ctxOf(solstice.player.state())];
    if (rule) {
      if (!base) store.set("base", { on: await p.audioCrossfade.getValue(), ms: await p.audioCrossfadeMs.getValue() });
      await p.audioCrossfade.setValue(rule.ms > 0);
      if (rule.ms > 0) await p.audioCrossfadeMs.setValue(rule.ms);
    } else if (base) {
      await p.audioCrossfadeMs.setValue(base.ms);
      await p.audioCrossfade.setValue(base.on);
      store.remove("base");
    }
  }

  // Own poll (not onChange): we also react when Gapless Enforcer lets go, which isn't a track change.
  let last = "";
  setInterval(() => {
    try {
      if (!Object.keys(store.get("rules", {})).length && !store.get("base", null)) return;
      const key = `${ctxOf(solstice.player.state())}|${!!gapless.get("saved", null)}`;
      if (key === last) return;
      last = key;
      sync().catch((e) => console.warn(`[${NAME}]`, e));
    } catch (e) {
      console.warn(`[${NAME}]`, e);
    }
  }, 1000);

  const resync = () => {
    last = "";
  };

  solstice.commands.register({
    id: "crossfade-per-playlist.set",
    title: "Crossfade per Playlist: set for what's playing",
    keywords: "fade transition seconds album",
    run() {
      const s = solstice.player.state();
      const uri = ctxOf(s);
      if (!uri) return toast("nothing playing from a playlist or album");
      const rules = store.get("rules", {});
      const input = Object.assign(document.createElement("input"), {
        type: "number", min: "0", max: "12", step: "1", value: String(Math.round((rules[uri]?.ms ?? 5000) / 1000)),
      });
      input.style.cssText =
        "width:6em;padding:8px;border-radius:4px;font:14px system-ui,sans-serif;color:var(--text-base,#fff);" +
        "background:var(--background-tinted-base,#2a2a2a);border:1px solid var(--essential-subdued,#7c7c7c)";
      const label = document.createElement("label");
      label.style.cssText = "display:grid;gap:4px;font-size:13px;color:var(--text-subdued,#b3b3b3)";
      label.append(`Crossfade for "${ctxName(s)}", in seconds (0 turns it off here)`, input);
      const ok = (close) => {
        const sec = Number(input.value);
        if (!(sec >= 0 && sec <= 12)) return toast("pick 0 to 12 seconds");
        rules[uri] = { ms: Math.round(sec) * 1000, name: ctxName(s) };
        store.set("rules", rules);
        close();
        resync();
        toast(`${Math.round(sec)} s for "${rules[uri].name}"`);
      };
      input.addEventListener("keydown", (e) => e.key === "Enter" && ok(d.close));
      const d = solstice.ui.dialog({ title: "Crossfade for this playlist", body: label, buttons: [{ label: "Cancel" }, { label: "Save", primary: true, onClick: ok }] });
      input.focus();
    },
  });

  solstice.commands.register({
    id: "crossfade-per-playlist.clear",
    title: "Crossfade per Playlist: clear for what's playing",
    run() {
      const uri = ctxOf(solstice.player.state());
      const rules = store.get("rules", {});
      if (!uri || !rules[uri]) return toast("no rule for what's playing");
      delete rules[uri];
      store.set("rules", rules);
      resync();
      toast("cleared; your own crossfade setting applies here");
    },
  });

  solstice.commands.register({
    id: "crossfade-per-playlist.list",
    title: "Crossfade per Playlist: list rules",
    run() {
      const rules = Object.values(store.get("rules", {}));
      if (!rules.length) return toast("no rules yet");
      const ul = document.createElement("ul");
      ul.style.cssText = "margin:0;padding-left:20px;display:grid;gap:4px;max-height:50vh;overflow:auto";
      for (const r of rules)
        ul.append(Object.assign(document.createElement("li"), { textContent: `${r.name}: ${r.ms ? `${r.ms / 1000} s` : "off"}` }));
      solstice.ui.dialog({ title: "Crossfade rules", body: ul, buttons: [{ label: "Close", primary: true }] });
    },
  });
})();
