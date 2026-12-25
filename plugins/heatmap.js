// Heatmap: when you listen, by hour of day and day of week, from the local play history (history.js).
//   Heatmap: listening by hour and weekday
// The chart is a real table: screen readers read minutes per cell; "Show numbers" prints them.
(async () => {
  await solstice.ready;

  const RANGES = [["Last 7 days", 7], ["Last 4 weeks", 28], ["Last 6 months", 182], ["All time", 0]];
  const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  // Sequential blue ramp, dark surface: near zero recedes, busiest is lightest.
  const EMPTY = "var(--background-elevated-highlight,#2a2a2a)";
  const RAMP = ["#0f4a96", "#2370cd", "#519ced", "#9dc8f7", "#cce3fd"];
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
  const srOnly = (text) => el("span", "position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap", text);

  function grid(plays) {
    const g = DAYS.map(() => new Array(24).fill(0));
    // shortcut: a whole play counts toward the hour it started in; split across hours if long mixes matter.
    for (const p of plays) {
      const d = new Date(p.ts);
      g[(d.getDay() + 6) % 7][d.getHours()] += (p.ms || 0) / 60000;
    }
    return g;
  }

  async function show() {
    const all = await loadPlays();
    let days = 28;
    let numbers = false;
    const body = el("div");
    const controls = el("div", "display:flex;gap:16px;align-items:end;flex-wrap:wrap;margin-bottom:12px");
    const rangeLabel = el("label", "display:grid;gap:4px;font-size:13px;" + SUBDUED, "Range");
    const range = el(
      "select",
      "padding:6px 8px;border-radius:6px;border:1px solid var(--essential-subdued,#7c7c7c);background:var(--background-base,#121212);color:var(--text-base,#fff);font:14px system-ui,sans-serif;cursor:pointer",
    );
    for (const [t, v] of RANGES) range.append(Object.assign(document.createElement("option"), { textContent: t, value: String(v) }));
    range.value = String(days);
    range.onchange = () => ((days = +range.value), render());
    rangeLabel.append(range);
    const numLabel = el("label", "display:flex;gap:6px;align-items:center;cursor:pointer;padding-bottom:6px");
    const num = Object.assign(document.createElement("input"), { type: "checkbox" });
    num.style.cursor = "pointer";
    num.onchange = () => ((numbers = num.checked), render());
    numLabel.append(num, "Show numbers");
    controls.append(rangeLabel, numLabel);
    const summary = el("p", "margin:0 0 12px;" + SUBDUED);
    summary.setAttribute("aria-live", "polite");
    const chart = el("div", "overflow-x:auto");
    body.append(controls, summary, chart);

    function render() {
      const from = days ? Date.now() - days * 864e5 : 0;
      const plays = all.filter((p) => p.ts >= from);
      if (!plays.length) {
        summary.textContent = "No plays in this range yet. The History plugin logs what you play; check back after some listening.";
        chart.replaceChildren();
        return;
      }
      const g = grid(plays);
      let max = 0, at = [0, 0];
      g.forEach((row, d) => row.forEach((v, h) => v > max && ((max = v), (at = [d, h]))));
      summary.textContent = `Busiest hour: ${DAYS[at[0]]} ${at[1]}:00, ${Math.round(max)} min. Times are local; each play counts toward the hour it started.`;
      const step = (v) => (v <= 0 ? EMPTY : RAMP[Math.min(RAMP.length - 1, Math.floor((v / max) * RAMP.length))]);

      const label = RANGES.find(([, v]) => v === days)?.[0] ?? "";
      const table = el("table", "border-collapse:separate;border-spacing:2px;font-size:11px");
      const cap = el("caption", "text-align:left;font-weight:700;font-size:14px;margin-bottom:6px", `Minutes listened by weekday and hour, ${label.toLowerCase()}`);
      const head = el("tr");
      head.append(el("td"));
      for (let h = 0; h < 24; h++) {
        const th = el("th", `font-weight:400;${SUBDUED};padding:0;min-width:${numbers ? 26 : 16}px`, h % 3 === 0 ? String(h) : "");
        th.scope = "col";
        if (h % 3) th.append(srOnly(String(h)));
        head.append(th);
      }
      table.append(cap, el("thead"));
      table.tHead.append(head);
      const tbody = el("tbody");
      g.forEach((row, d) => {
        const tr = el("tr");
        const th = el("th", `font-weight:400;${SUBDUED};text-align:right;padding-right:6px`, DAYS[d]);
        th.scope = "row";
        tr.append(th);
        row.forEach((v, h) => {
          const m = Math.round(v);
          const bg = step(v);
          const td = el("td", `height:${numbers ? 22 : 16}px;padding:0 2px;border-radius:2px;text-align:center;background:${bg};color:${RAMP.indexOf(bg) >= 2 ? "#000" : "#fff"}`);
          td.title = `${DAYS[d]} ${h}:00 · ${m} min`;
          if (numbers) td.textContent = m ? String(m) : "";
          else td.append(srOnly(`${m} min`));
          tr.append(td);
        });
        tbody.append(tr);
      });
      table.append(tbody);

      const legend = el("div", `display:flex;gap:4px;align-items:center;margin-top:10px;font-size:12px;${SUBDUED}`);
      legend.append("0 min");
      for (const c of [EMPTY, ...RAMP]) {
        const sw = el("span", `width:14px;height:14px;border-radius:2px;background:${c}`);
        sw.setAttribute("aria-hidden", "true");
        legend.append(sw);
      }
      legend.append(`${Math.round(max)} min`);
      chart.replaceChildren(table, legend);
    }
    render();
    solstice.ui.dialog({ title: "When you listen", body, width: "min(620px,94vw)" });
  }

  solstice.commands.register({ id: "heatmap.show", title: "Heatmap: listening by hour and weekday", keywords: "history chart time of day", run: show });
})();
