// Streaks: days in a row you've listened, overall and per artist, from the local play history (history.js).
//   Streaks: daily listening streaks
// A streak stays alive until the end of the day after your last listen.
(async () => {
  await solstice.ready;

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
  // Local calendar day as an integer, immune to DST shifts.
  const dayNum = (ts) => {
    const d = new Date(ts);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5;
  };
  const dayName = (n) => new Date(n * 864e5).toLocaleDateString(undefined, { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
  const daysLabel = (n) => `${n} ${n === 1 ? "day" : "days"}`;

  // { current, best, bestEnd, lastDay } for a set of day numbers.
  function streak(set, today) {
    const days = [...set].sort((a, b) => a - b);
    let best = 0, bestEnd = 0, run = 0;
    days.forEach((d, i) => {
      run = i && d === days[i - 1] + 1 ? run + 1 : 1;
      if (run >= best) (best = run), (bestEnd = d);
    });
    const last = days.at(-1);
    return { current: last >= today - 1 ? run : 0, best, bestEnd, lastDay: last };
  }

  async function show() {
    const plays = await loadPlays();
    const body = el("div");
    if (!plays.length) {
      body.append(el("p", "margin:0;" + SUBDUED, "No history yet. Turn on the History plugin and play some music."));
      solstice.ui.dialog({ title: "Listening streaks", body });
      return;
    }
    const today = dayNum(Date.now());
    const all = new Set();
    const byArtist = new Map();
    for (const p of plays) {
      const d = dayNum(p.ts);
      all.add(d);
      (p.artists || []).forEach((name, i) => {
        const k = p.artistUris?.[i] || name;
        const e = byArtist.get(k) || { name, days: new Set() };
        e.days.add(d);
        byArtist.set(k, e);
      });
    }

    const s = streak(all, today);
    const stats = el("dl", "display:grid;grid-template-columns:repeat(2,1fr);gap:4px 16px;margin:0");
    const stat = (label, value, note) => {
      const wrap = el("div");
      wrap.append(el("dt", "font-size:13px;" + SUBDUED, label), el("dd", "margin:0;font:800 32px/1.2 system-ui,sans-serif;font-variant-numeric:tabular-nums", value));
      if (note) wrap.append(el("dd", "margin:0;font-size:13px;" + SUBDUED, note));
      stats.append(wrap);
    };
    const pending = s.current && s.lastDay === today - 1 ? "Listen today to keep it going" : "";
    stat("Current streak", daysLabel(s.current), pending || (s.current ? "" : `Last listened ${dayName(s.lastDay)}`));
    stat("Best streak", daysLabel(s.best), s.current && s.best === s.current ? "That's this one" : `Ended ${dayName(s.bestEnd)}`);
    body.append(stats);

    const artists = [...byArtist.values()].map((a) => ({ name: a.name, ...streak(a.days, today) }));
    const table = (caption, rows, key) => {
      const sec = el("section", "margin-top:20px");
      sec.append(el("h3", "margin:0 0 8px;font-size:15px", caption));
      if (!rows.length) {
        sec.append(el("p", "margin:0;" + SUBDUED, key === "current" ? "No artist streaks of 2+ days running right now." : "No artist streaks of 2+ days yet."));
        return sec;
      }
      const ol = el("ol", "margin:0;padding-left:24px;display:grid;gap:4px");
      for (const a of rows) {
        const li = el("li", "", a.name);
        li.append(el("span", SUBDUED, ` · ${daysLabel(a[key])}`));
        ol.append(li);
      }
      sec.append(ol);
      return sec;
    };
    const ranked = (key) => artists.filter((a) => a[key] >= 2).sort((a, b) => b[key] - a[key] || b.best - a.best).slice(0, 8);
    body.append(table("Artist streaks running now", ranked("current"), "current"), table("Longest artist streaks ever", ranked("best"), "best"));
    solstice.ui.dialog({ title: "Listening streaks", body });
  }

  solstice.commands.register({ id: "streaks.show", title: "Streaks: daily listening streaks", keywords: "history days in a row", run: show });
})();
