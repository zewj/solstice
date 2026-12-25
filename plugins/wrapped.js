// Wrapped: a full-screen recap of any range from the local play history (history.js).
//   Wrapped: show my recap
// Slides move with Next/Previous or the arrow keys; Esc closes.
(async () => {
  await solstice.ready;

  const RANGES = [["Last 7 days", 7], ["Last 4 weeks", 28], ["Last 6 months", 182], ["This year", "year"], ["All time", 0]];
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
  const dayKey = (ts) => {
    const d = new Date(ts);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const mins = (ms) => Math.round(ms / 60000).toLocaleString();

  function tally(plays, keysOf) {
    const m = new Map();
    for (const p of plays)
      for (const [k, label] of keysOf(p)) {
        const e = m.get(k) || { label, plays: 0, ms: 0 };
        e.plays++;
        e.ms += p.ms || 0;
        m.set(k, e);
      }
    return [...m.values()].sort((a, b) => b.ms - a.ms || b.plays - a.plays);
  }

  function recap(plays) {
    const totalMs = plays.reduce((s, p) => s + (p.ms || 0), 0);
    const tracks = tally(plays, (p) => [[p.uri, [p.name, ...(p.artists?.length ? [p.artists.join(", ")] : [])].join(" · ")]]);
    const artists = tally(plays, (p) => (p.artists || []).map((a, i) => [p.artistUris?.[i] || a, a]));
    const days = tally(plays, (p) => [[dayKey(p.ts), dayKey(p.ts)]]);
    // shortcut: "most looped" = most plays of one track in a single day, not plays back to back.
    const loops = tally(plays, (p) => [[`${dayKey(p.ts)}|${p.uri}`, p]]).sort((a, b) => b.plays - a.plays)[0];
    return { totalMs, plays: plays.length, tracks, artists, topDay: days[0], loop: loops };
  }

  function slides(r, rangeLabel) {
    const big = "font:800 clamp(48px,10vw,120px)/1 system-ui,sans-serif;margin:0;font-variant-numeric:tabular-nums";
    const h = (t) => el("h2", "font:700 clamp(22px,3vw,34px)/1.2 system-ui,sans-serif;margin:0 0 24px", t);
    const sub = (t) => el("p", "margin:16px 0 0;font-size:18px;color:var(--text-subdued,#b3b3b3)", t);
    const ranked = (rows) => {
      const ol = el("ol", "margin:0;padding:0 0 0 1.6em;display:grid;gap:12px;font-size:clamp(18px,2.4vw,28px);text-align:left");
      for (const t of rows.slice(0, 5)) {
        const li = el("li", "", t.label);
        li.append(el("span", "color:var(--text-subdued,#b3b3b3)", ` · ${mins(t.ms)} min`));
        ol.append(li);
      }
      return ol;
    };
    const s = [];
    s.push([h(rangeLabel), el("p", big, mins(r.totalMs)), sub(`minutes listened, across ${r.plays.toLocaleString()} plays`)]);
    if (r.artists.length) s.push([h("Your top artists"), ranked(r.artists)]);
    s.push([h("Your top tracks"), ranked(r.tracks)]);
    if (r.topDay) {
      const date = new Date(`${r.topDay.label}T12:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
      s.push([h("Your biggest day"), el("p", "font:800 clamp(28px,5vw,56px)/1.15 system-ui,sans-serif;margin:0", date), sub(`${mins(r.topDay.ms)} minutes, ${r.topDay.plays} plays`)]);
    }
    if (r.loop && r.loop.plays > 1) {
      const p = r.loop.label;
      s.push([
        h("On repeat"),
        el("p", "font:800 clamp(28px,5vw,56px)/1.15 system-ui,sans-serif;margin:0", p.name),
        sub(`${p.artists?.length ? `${p.artists.join(", ")}: ` : ""}${r.loop.plays} times on ${new Date(p.ts).toLocaleDateString()}`),
      ]);
    }
    return s;
  }

  function present(r, rangeLabel) {
    const pages = slides(r, rangeLabel);
    let i = 0;
    const d = document.createElement("dialog");
    d.setAttribute("aria-label", `Wrapped, ${rangeLabel}`);
    d.style.cssText =
      "width:100vw;height:100vh;max-width:none;max-height:none;margin:0;padding:0;border:0;" +
      "background:var(--background-base,#121212);color:var(--text-base,#fff);font:16px system-ui,sans-serif";
    const stage = el("section", "height:calc(100% - 88px);display:grid;place-content:center;text-align:center;padding:24px;box-sizing:border-box;overflow:auto");
    stage.setAttribute("aria-live", "polite");
    const nav = el("div", "height:88px;display:flex;align-items:center;justify-content:center;gap:16px");
    const pos = el("span", "min-width:64px;text-align:center;color:var(--text-subdued,#b3b3b3);font-variant-numeric:tabular-nums");
    const prev = solstice.ui.button("Previous", false, () => go(-1));
    const next = solstice.ui.button("Next", true, () => go(1));
    const close = solstice.ui.button("Close", false, () => d.close());
    nav.append(prev, pos, next, close);
    d.append(stage, nav);

    function go(step) {
      i = Math.max(0, Math.min(pages.length - 1, i + step));
      stage.replaceChildren(...pages[i]);
      pos.textContent = `${i + 1} of ${pages.length}`;
      prev.disabled = i === 0;
      next.disabled = i === pages.length - 1;
      prev.style.opacity = prev.disabled ? "0.4" : "";
      next.style.opacity = next.disabled ? "0.4" : "";
      prev.style.cursor = prev.disabled ? "not-allowed" : "pointer";
      next.style.cursor = next.disabled ? "not-allowed" : "pointer";
      // Keep focus on a usable control when the one pressed becomes disabled.
      if (document.activeElement?.disabled) (next.disabled ? close : next).focus();
    }
    d.addEventListener("keydown", (e) => {
      if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
      else return;
      e.preventDefault();
    });
    const opener = document.activeElement;
    d.addEventListener("close", () => {
      d.remove();
      opener?.focus?.();
    });
    document.body.appendChild(d);
    d.showModal();
    go(0);
    next.focus();
  }

  async function start() {
    const all = await loadPlays();
    if (!all.length) {
      solstice.ui.toast("Wrapped: no history yet. Turn on the History plugin and play some music.");
      return;
    }
    const pick = el("div", "display:grid;gap:8px");
    const { close } = solstice.ui.dialog({ title: "Wrapped: pick a range", body: pick, buttons: [{ label: "Cancel" }] });
    for (const [label, days] of RANGES) {
      const from =
        days === "year" ? new Date(new Date().getFullYear(), 0, 1).getTime() : days ? Date.now() - days * 864e5 : 0;
      const plays = all.filter((p) => p.ts >= from);
      const b = solstice.ui.button(`${label} (${plays.length.toLocaleString()} plays)`, false, () => {
        close();
        present(recap(plays), label);
      });
      if (!plays.length) {
        b.disabled = true;
        b.style.opacity = "0.4";
        b.style.cursor = "not-allowed";
      }
      pick.append(b);
    }
    pick.querySelector("button:not([disabled])")?.focus();
  }

  solstice.commands.register({ id: "wrapped.show", title: "Wrapped: show my recap", keywords: "year review summary history", run: start });
})();
