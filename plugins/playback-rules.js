// Playback rules: per playlist or album, a crossfade length or forced gapless (crossfade and Automix off); your own settings come back elsewhere.
// Turn rules off before disabling this plugin, otherwise your own settings come back only when it runs again.
// Palette: "Playback rules: set crossfade / clear crossfade / force gapless / stop forcing gapless (for what's playing)",
// "... live and mix albums on/off", "... list". The plugin's page edits and removes rules. Does nothing until a rule exists.
(async () => {
  await solstice.ready;
  const NAME = "Playback rules";
  const store = solstice.storage("playback-rules");
  const toast = (t) => solstice.ui.toast(`${NAME}: ${t}`);
  const pb = () => solstice.platform?.getSettingsAPI?.()?.playback;
  const KEYS = ["audioCrossfadeMs", "audioCrossfade", "gapless", "autoMix"]; // length before the on/off switch
  const GAPLESS = { gapless: true, audioCrossfade: false, autoMix: false };
  const LIVE = /\b(live|mix)\b/i;
  const ctxOf = (s) => s?.context?.uri || null;
  const ctxName = (s) => s?.context?.metadata?.context_description || s?.item?.album?.name || ctxOf(s);

  // One-time move from Crossfade per Playlist and Gapless Enforcer (gapless wins where both had a rule, as before).
  if (!store.get("migrated", false)) {
    const cross = solstice.storage("crossfade-per-playlist");
    const gap = solstice.storage("gapless-enforcer");
    const rules = store.get("rules", {});
    for (const [uri, r] of Object.entries(cross.get("rules", {}))) rules[uri] = { ms: r.ms, name: r.name };
    for (const [uri, name] of Object.entries(gap.get("contexts", {}))) rules[uri] = { gapless: true, name };
    store.set("rules", rules);
    if (gap.get("liveMix", false)) store.set("liveMix", true);
    const base = cross.get("base", null);
    const saved = { ...(base && { audioCrossfade: base.on, audioCrossfadeMs: base.ms }), ...gap.get("saved", null) };
    if (Object.keys(saved).length) store.set("saved", saved); // missing keys are filled from live values in sync()
    ["rules", "base"].forEach((k) => cross.remove(k));
    ["contexts", "liveMix", "saved"].forEach((k) => gap.remove(k));
    store.set("migrated", true);
  }

  // rules: { [contextUri]: { name, ms } | { name, gapless: true } }
  const ruleFor = (s) => {
    const uri = ctxOf(s);
    if (!uri) return null;
    const r = store.get("rules", {})[uri];
    if (r) return r;
    // Album playback only: the playing track's album is the context.
    const live = store.get("liveMix", false) && uri.startsWith("spotify:album:") && s?.item?.album?.uri === uri && LIVE.test(s.item.album.name ?? "");
    return live ? { gapless: true } : null;
  };
  const override = (r) => (r.gapless ? GAPLESS : { audioCrossfade: r.ms > 0, ...(r.ms > 0 && { audioCrossfadeMs: r.ms }) });

  // "saved" is your own four values, stored before the first override and removed after restoring, so a reload or crash still restores them.
  async function step() {
    const rule = ruleFor(solstice.player.state());
    let saved = store.get("saved", null);
    if (!rule && !saved) return;
    const p = pb();
    if (!KEYS.every((k) => p?.[k]?.setValue && p[k].getValue)) {
      console.warn(`[${NAME}] playback settings`, p);
      return toast("can't reach the playback settings (Spotify changed?)");
    }
    // Capture once; also fills keys a migrated copy lacks (the old plugins never changed those).
    if (!saved || KEYS.some((k) => !(k in saved))) {
      const own = {};
      for (const k of KEYS) own[k] = await p[k].getValue();
      saved = { ...own, ...saved };
      store.set("saved", saved);
    }
    const applied = store.get("applied", {});
    const changed = async (k) => k in applied && (await p[k].getValue()) !== applied[k];
    if (rule) {
      // A setting you changed while the last rule was on is your own value now.
      for (const k of KEYS) if (await changed(k)) saved[k] = await p[k].getValue();
      store.set("saved", saved);
      // Stopped halfway, some keys would differ from "applied" and pass for your own changes, so forget it first.
      store.remove("applied");
      // Apply over your own values, so switching from a gapless rule to a crossfade rule un-forces gapless and Automix.
      const want = { ...saved, ...override(rule) };
      for (const k of KEYS) await p[k].setValue(want[k]);
      store.set("applied", want);
    } else {
      // Put back only what still holds the rule's value: a setting you changed meanwhile is yours to keep.
      for (const k of KEYS) if (!(await changed(k))) await p[k].setValue(saved[k]);
      store.remove("saved");
      store.remove("applied");
    }
  }

  let chain = Promise.resolve();
  const sync = () => (chain = chain.then(step).catch((e) => {
    last = null; // try again on the next track
    console.warn(`[${NAME}]`, e);
  }));
  let last = null;
  solstice.player.onChange((s) => {
    const key = `${ctxOf(s)}|${JSON.stringify(ruleFor(s))}`;
    if (key === last) return;
    last = key;
    sync();
  });
  const resync = () => {
    last = null;
    sync();
  };
  sync(); // restores your settings after a reload or crash if nothing playing has a rule

  const setRule = (uri, r) => {
    const rules = store.get("rules", {});
    if (r) rules[uri] = r;
    else delete rules[uri];
    store.set("rules", rules);
    resync();
    lists.forEach((draw) => draw());
  };
  const setLiveMix = (on) => {
    store.set("liveMix", on);
    resync();
  };
  const readMs = (input) => {
    const sec = Number(input.value);
    return input.value.trim() === "" || !(sec >= 0 && sec <= 12) ? null : Math.round(sec) * 1000;
  };

  const lists = new Set(); // redraws of the rule lists on screen

  function ruleList(container) {
    const el = (tag, props, css = "", ...children) => {
      const e = Object.assign(document.createElement(tag), props);
      e.style.cssText = css;
      e.append(...children);
      return e;
    };
    const subdued = "color:var(--text-subdued,#b3b3b3);font-size:13px";
    const ul = el("ul", {}, "list-style:none;margin:0;padding:0");
    const empty = el("p", { tabIndex: -1, textContent: "No rules yet. Play a playlist or album, then set a crossfade or force gapless with the actions on this page." }, subdued);
    container.append(el("h5", { textContent: "Playlists and albums" }), ul, empty);
    const rows = new Map(); // context uri -> row

    function addRow(uri, name) {
      const mode = el("select", {}, "", el("option", { value: "crossfade", textContent: "Crossfade" }), el("option", { value: "gapless", textContent: "Gapless" }));
      mode.setAttribute("aria-label", `Rule for ${name}`);
      const secs = el("input", { type: "number", min: "0", max: "12", step: "1", title: "0 turns crossfade off" }, "width:72px");
      secs.setAttribute("aria-label", `Crossfade for ${name}, in seconds (0 turns it off)`);
      const length = el("span", {}, "", secs, el("span", { textContent: "seconds" }, subdued));
      const status = el("p", {}, "flex-basis:100%;margin:0;font-size:13px;color:var(--text-negative,#f3727f)");
      status.setAttribute("role", "status");
      const change = (rule) => {
        row.shown = null; // show the stored value again, also when the new one is refused
        status.textContent = "";
        try {
          if (rule && rule.ms === null) throw new Error("Pick 0 to 12 seconds.");
          setRule(uri, rule);
        } catch (e) {
          status.textContent = e.message;
          draw();
        }
      };
      mode.onchange = () => change(mode.value === "gapless" ? { gapless: true, name } : { ms: 5000, name });
      secs.onchange = () => change({ ms: readMs(secs), name });
      const remove = solstice.ui.button("Remove", false, () => change(null));
      remove.setAttribute("aria-label", `Remove rule for ${name}`);
      const li = el("li", {}, "display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;padding:10px 0;border-bottom:1px solid var(--decorative-subdued,#292929)",
        el("span", { textContent: name }, "flex:1 1 180px;min-width:0;overflow-wrap:anywhere"), mode, length, remove, status);
      const row = { li, mode, secs, length, remove, shown: null };
      rows.set(uri, row);
      ul.append(li);
      return row;
    }

    // Rows stay in place: replacing them would drop keyboard focus and swallow a click that also commits a number.
    function draw() {
      const rules = store.get("rules", {});
      const before = [...rows.keys()];
      for (const [i, uri] of before.entries()) {
        if (rules[uri]) continue;
        const { li } = rows.get(uri);
        const focused = li.contains(document.activeElement);
        li.remove();
        rows.delete(uri);
        const near = before.slice(i + 1).find((u) => rules[u]) ?? before.slice(0, i).reverse().find((u) => rules[u]);
        empty.style.display = near ? "none" : "";
        if (focused) (near ? rows.get(near).remove : empty).focus();
      }
      for (const [uri, r] of Object.entries(rules)) {
        const row = rows.get(uri) ?? addRow(uri, r.name || uri);
        const now = JSON.stringify(r);
        if (row.shown === now) continue; // keeps a number being typed
        row.shown = now;
        row.mode.value = r.gapless ? "gapless" : "crossfade";
        row.secs.value = r.gapless ? "" : String(r.ms / 1000);
        row.length.style.cssText = `display:${r.gapless ? "none" : "flex"};align-items:center;gap:8px`;
      }
      empty.style.display = rows.size ? "none" : "";
    }
    draw();
    lists.add(draw);
    return () => lists.delete(draw);
  }

  const page = solstice.settings?.register?.({
    file: "playback-rules.js",
    fields: [{
      type: "toggle",
      label: "Gapless for live and mix albums",
      help: 'Albums with "Live" or "Mix" in the name play without crossfade or Automix, unless they have their own rule.',
      get: () => store.get("liveMix", false),
      set: setLiveMix,
    }],
    render: ruleList,
    hideCommands: ["playback-rules.livemix", "playback-rules.list"],
  });

  solstice.commands.register({
    id: "playback-rules.crossfade",
    title: "Playback rules: set crossfade for what's playing",
    keywords: "fade transition seconds album playlist",
    run() {
      const s = solstice.player.state();
      const uri = ctxOf(s);
      if (!uri) return toast("nothing playing from a playlist or album");
      const cur = store.get("rules", {})[uri];
      const input = Object.assign(document.createElement("input"), {
        type: "number", min: "0", max: "12", step: "1", value: String(Math.round((cur?.ms ?? 5000) / 1000)),
      });
      input.style.cssText =
        "width:6em;padding:8px;border-radius:4px;font:14px system-ui,sans-serif;color:var(--text-base,#fff);" +
        "background:var(--background-tinted-base,#2a2a2a);border:1px solid var(--essential-subdued,#7c7c7c)";
      const label = document.createElement("label");
      label.style.cssText = "display:grid;gap:4px;font-size:13px;color:var(--text-subdued,#b3b3b3)";
      label.append(`Crossfade for "${ctxName(s)}", in seconds (0 turns it off here)`, input);
      const ok = (close) => {
        const ms = readMs(input);
        if (ms === null) return toast("pick 0 to 12 seconds");
        close();
        setRule(uri, { ms, name: ctxName(s) });
        toast(`${ms / 1000} s for "${ctxName(s)}"`);
      };
      input.addEventListener("keydown", (e) => e.key === "Enter" && ok(d.close));
      const d = solstice.ui.dialog({ title: "Crossfade for this playlist", body: label, buttons: [{ label: "Cancel" }, { label: "Save", primary: true, onClick: ok }] });
      input.focus();
    },
  });

  solstice.commands.register({
    id: "playback-rules.clear-crossfade",
    title: "Playback rules: clear crossfade for what's playing",
    run() {
      const uri = ctxOf(solstice.player.state());
      const r = uri && store.get("rules", {})[uri];
      if (!r || r.gapless) return toast("no crossfade rule for what's playing");
      setRule(uri, null);
      toast("cleared; your own crossfade setting applies here");
    },
  });

  solstice.commands.register({
    id: "playback-rules.gapless",
    title: "Playback rules: force gapless for what's playing",
    keywords: "gapless crossfade automix album live mix",
    run() {
      const s = solstice.player.state();
      const uri = ctxOf(s);
      if (!uri) return toast("nothing playing from a playlist or album");
      setRule(uri, { gapless: true, name: ctxName(s) });
      toast(`gapless, no crossfade for "${ctxName(s)}"`);
    },
  });

  solstice.commands.register({
    id: "playback-rules.stop-gapless",
    title: "Playback rules: stop forcing gapless for what's playing",
    run() {
      const uri = ctxOf(solstice.player.state());
      const r = uri && store.get("rules", {})[uri];
      if (!r?.gapless) return toast("not forcing gapless for what's playing");
      setRule(uri, null);
      toast("your own settings apply here again");
    },
  });

  solstice.commands.register({
    id: "playback-rules.livemix",
    title: "Playback rules: live and mix albums on/off",
    run() {
      const on = !store.get("liveMix", false);
      setLiveMix(on);
      page?.refresh();
      toast(on ? "forcing gapless on albums named Live or Mix" : "live and mix albums use your own settings");
    },
  });

  solstice.commands.register({
    id: "playback-rules.list",
    title: "Playback rules: list",
    run() {
      const lines = Object.values(store.get("rules", {})).map((r) => `${r.name}: ${r.gapless ? "gapless" : r.ms ? `${r.ms / 1000} s crossfade` : "crossfade off"}`);
      if (store.get("liveMix", false)) lines.push('Any album named "Live" or "Mix": gapless');
      if (!lines.length) return toast("no rules yet");
      const ul = document.createElement("ul");
      ul.style.cssText = "margin:0;padding-left:20px;display:grid;gap:4px;max-height:50vh;overflow:auto";
      for (const l of lines) ul.append(Object.assign(document.createElement("li"), { textContent: l }));
      solstice.ui.dialog({ title: "Playback rules", body: ul, buttons: [{ label: "Close", primary: true }] });
    },
  });
})();
