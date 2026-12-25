// Discovery: how much of your listening in a range was new to you, from the local play history (history.js).
//   Discovery: new vs repeat listening
// "New" means the first play of that track or artist since your history began.
(async () => {
  await solstice.ready;

  const RANGES = [["Last 7 days", 7], ["Last 4 weeks", 28], ["Last 6 months", 182], ["All time", 0]];
  const SUBDUED = "color:var(--text-subdued,#b3b3b3)";
  const loadPlays = () => {
    const p = solstice.storage("history").get("plays", []);
    return Array.isArray(p) ? p : [];
  };
  const el = (tag, css = "", text = "") => Object.assign(document.createElement(tag), { textContent: text, style: css });
  const pct = (n, d) => (d ? Math.round((n / d) * 100) : 0);

  function score(all, from) {
    const seenT = new Set();
    const seenA = new Set();
    const r = { plays: 0, newTracks: 0, newArtists: 0 };
    for (const p of [...all].sort((a, b) => a.ts - b.ts)) {
      const freshT = !seenT.has(p.uri);
      seenT.add(p.uri);
      let freshA = false;
      (p.artists || []).map((name, i) => p.artistUris?.[i] || name).forEach((a) => {
        if (!seenA.has(a)) freshA = true;
        seenA.add(a);
      });
      if (p.ts < from) continue;
      r.plays++;
      if (freshT) r.newTracks++;
      if (freshA) r.newArtists++;
    }
    return r;
  }

  function show() {
    let days = 28;
    const body = el("div");
    const label = el("label", "display:grid;gap:4px;font-size:13px;width:max-content;" + SUBDUED, "Range");
    const range = el(
      "select",
      "padding:6px 8px;border-radius:6px;border:1px solid var(--essential-subdued,#7c7c7c);background:var(--background-base,#121212);color:var(--text-base,#fff);font:14px system-ui,sans-serif;cursor:pointer",
    );
    for (const [t, v] of RANGES) range.append(Object.assign(document.createElement("option"), { textContent: t, value: String(v) }));
    range.value = String(days);
    range.onchange = () => ((days = +range.value), render());
    label.append(range);
    const out = el("div", "margin-top:16px");
    out.setAttribute("aria-live", "polite");
    body.append(label, out);

    const row = (title, n, total) => {
      const wrap = el("div", "margin-bottom:16px");
      const top = el("div", "display:flex;justify-content:space-between;gap:12px");
      top.append(el("span", "font-weight:700", title), el("span", "font-variant-numeric:tabular-nums", `${pct(n, total)}%`));
      // Bar repeats the percentage beside it.
      const track = el("div", "height:6px;margin:6px 0 4px;border-radius:3px;background:var(--background-elevated-highlight,#2a2a2a)");
      track.setAttribute("aria-hidden", "true");
      track.append(el("div", `height:100%;border-radius:3px;background:var(--essential-bright-accent,#1ed760);width:${pct(n, total)}%`));
      wrap.append(top, track, el("div", "font-size:13px;" + SUBDUED, `${n.toLocaleString()} of ${total.toLocaleString()} plays`));
      return wrap;
    };

    function render() {
      const all = loadPlays();
      if (!all.length) {
        out.replaceChildren(el("p", "margin:0;" + SUBDUED, "No history yet. Turn on the History plugin and play some music."));
        return;
      }
      const r = score(all, days ? Date.now() - days * 864e5 : 0);
      if (!r.plays) {
        out.replaceChildren(el("p", "margin:0;" + SUBDUED, "No plays in this range."));
        return;
      }
      out.replaceChildren(
        row("First-ever plays of a track", r.newTracks, r.plays),
        row("Plays of an artist new to you", r.newArtists, r.plays),
        row("Repeats", r.plays - r.newTracks, r.plays),
        el("p", "margin:0;font-size:13px;" + SUBDUED, `"First-ever" counts from when your history starts, ${new Date(all.reduce((m, p) => Math.min(m, p.ts), Infinity)).toLocaleDateString()}. Anything you played before that looks new.`),
      );
    }
    render();
    solstice.ui.dialog({ title: "Discovery score", body });
  }

  solstice.commands.register({ id: "discovery.show", title: "Discovery: new vs repeat listening", keywords: "history new music explore", run: show });
})();
