// Stats dashboard: top tracks, artists and albums from the local play history (history.js).
//   Stats: top tracks, artists and albums
// Pick a range (7 days to all time) and rank by plays or by minutes listened.
(async () => {
  await solstice.ready;

  const RANGES = [["Last 7 days", 7], ["Last 4 weeks", 28], ["Last 6 months", 182], ["All time", 0]];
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
  const SUBDUED = "color:var(--text-subdued,#b3b3b3)";
  const fmtMin = (ms) => `${Math.round(ms / 60000).toLocaleString()} min`;

  function select(label, options, value, onChange) {
    const wrap = el("label", "display:grid;gap:4px;font-size:13px;" + SUBDUED, label);
    const s = el(
      "select",
      "padding:6px 8px;border-radius:6px;border:1px solid var(--essential-subdued,#7c7c7c);background:var(--background-base,#121212);color:var(--text-base,#fff);font:14px system-ui,sans-serif;cursor:pointer",
    );
    for (const [text, v] of options) s.append(Object.assign(document.createElement("option"), { textContent: text, value: String(v) }));
    s.value = String(value);
    s.onchange = () => onChange(s.value);
    wrap.append(s);
    return wrap;
  }

  // Group plays by key; returns [{ label, plays, ms }] sorted by the chosen metric.
  function top(plays, keyOf, by, n = 10) {
    const m = new Map();
    for (const p of plays) {
      for (const k of keyOf(p)) {
        if (!k) continue;
        const e = m.get(k[0]) || { label: k[1], plays: 0, ms: 0 };
        e.plays++;
        e.ms += p.ms || 0;
        m.set(k[0], e);
      }
    }
    return [...m.values()].sort((a, b) => b[by] - a[by] || b.plays - a.plays || b.ms - a.ms).slice(0, n);
  }

  function list(title, rows, by) {
    const sec = el("section", "margin-top:16px");
    sec.append(el("h3", "margin:0 0 8px;font-size:15px", title));
    if (!rows.length) {
      sec.append(el("p", "margin:0;" + SUBDUED, "No plays in this range."));
      return sec;
    }
    const max = rows[0][by] || 1;
    const ol = el("ol", "margin:0;padding:0;list-style:none;display:grid;gap:6px");
    rows.forEach((r, i) => {
      const li = el("li", "display:grid;grid-template-columns:24px 1fr auto;gap:2px 8px;align-items:baseline");
      const value = by === "ms" ? fmtMin(r.ms) : `${r.plays.toLocaleString()} ${r.plays === 1 ? "play" : "plays"}`;
      li.append(
        el("span", SUBDUED + ";text-align:right;font-variant-numeric:tabular-nums", `${i + 1}`),
        el("span", "overflow:hidden;text-overflow:ellipsis;white-space:nowrap", r.label),
        el("span", SUBDUED + ";font-variant-numeric:tabular-nums", value),
      );
      // Bar mirrors the number beside it, so it's hidden from screen readers.
      const bar = el("span", `grid-column:2/4;height:4px;border-radius:0 2px 2px 0;background:var(--essential-bright-accent,#1ed760);width:${Math.max(2, (r[by] / max) * 100)}%`);
      bar.setAttribute("aria-hidden", "true");
      li.append(bar);
      ol.append(li);
    });
    sec.append(ol);
    return sec;
  }

  async function show() {
    const all = await loadPlays();
    let days = 28;
    let by = "plays";
    const body = el("div");
    const controls = el("div", "display:flex;gap:12px;flex-wrap:wrap");
    const summary = el("p", "margin:12px 0 0;" + SUBDUED);
    summary.setAttribute("aria-live", "polite");
    const results = el("div");
    controls.append(
      select("Range", RANGES, days, (v) => ((days = +v), render())),
      select("Rank by", [["Plays", "plays"], ["Minutes listened", "ms"]], by, (v) => ((by = v), render())),
    );
    body.append(controls, summary, results);

    function render() {
      const from = days ? Date.now() - days * 864e5 : 0;
      const plays = all.filter((p) => p.ts >= from);
      if (!all.length) {
        summary.textContent = "No history yet. Turn on the History plugin and play some music; plays show up here within a minute.";
        results.replaceChildren();
        return;
      }
      const totalMs = plays.reduce((s, p) => s + (p.ms || 0), 0);
      summary.textContent = `${plays.length.toLocaleString()} plays, ${fmtMin(totalMs)}. History since ${new Date(all[0].ts).toLocaleDateString()}.`;
      results.replaceChildren(
        list("Top tracks", top(plays, (p) => [[p.uri, [p.name, ...(p.artists?.length ? [p.artists.join(", ")] : [])].join(" · ")]], by), by),
        list("Top artists", top(plays, (p) => (p.artists || []).map((a, i) => [p.artistUris?.[i] || a, a]), by), by),
        list("Top albums", top(plays, (p) => [p.album && [p.albumUri || p.album, p.album]], by), by),
      );
    }
    render();
    solstice.ui.dialog({ title: "Your top music", body, width: "min(600px,92vw)" });
  }

  solstice.commands.register({
    id: "stats.dashboard",
    title: "Stats: top tracks, artists and albums",
    keywords: "history top charts listening",
    run: show,
  });
})();
