// Listening stats, kept only in Spotify's localStorage on this PC.
//   Alt+Shift+T  show top tracks and artists
// shortcut: counts a play when a track starts, not when it finishes; track listen time if that matters.
(async () => {
  await solstice.ready;

  const KEY = "solstice.stats";
  const load = () => {
    try {
      return JSON.parse(localStorage.getItem(KEY)) || null;
    } catch {
      return null;
    }
  };
  const fresh = () => ({ since: Date.now(), total: 0, tracks: {}, artists: {} });
  let stats = load() || fresh();
  let lastUri = null;

  solstice.player.onChange((state) => {
    const item = state?.item;
    if (!item || state.isPaused || item.uri === lastUri || item.type === "ad") return;
    lastUri = item.uri;
    const artists = (item.artists || []).map((a) => a.name);
    const t = (stats.tracks[item.uri] ||= { name: item.name, artists: artists.join(", "), count: 0 });
    t.count++;
    for (const a of artists) stats.artists[a] = (stats.artists[a] || 0) + 1;
    stats.total++;
    localStorage.setItem(KEY, JSON.stringify(stats));
  });

  function top(entries, n) {
    return entries.sort((a, b) => b[1] - a[1]).slice(0, n);
  }

  function show() {
    document.getElementById("solstice-stats")?.remove();
    const d = document.createElement("dialog");
    d.id = "solstice-stats";
    d.setAttribute("aria-labelledby", "solstice-stats-title");
    d.style.cssText =
      "width:min(560px,90vw);max-height:80vh;padding:20px 24px;border:0;border-radius:12px;" +
      "background:var(--background-elevated-base,#1f1f1f);color:var(--text-base,#fff);font:14px system-ui,sans-serif;box-shadow:0 12px 40px #000c";

    const h = document.createElement("h2");
    h.id = "solstice-stats-title";
    h.textContent = "Your listening";
    h.style.cssText = "margin:0 0 4px;font-size:20px";
    const sub = document.createElement("p");
    sub.textContent = `${stats.total} plays since ${new Date(stats.since).toLocaleDateString()}`;
    sub.style.cssText = "margin:0 0 16px;color:var(--text-subdued,#b3b3b3)";
    d.append(h, sub);

    const section = (title, rows) => {
      const h3 = document.createElement("h3");
      h3.textContent = title;
      h3.style.cssText = "margin:12px 0 6px;font-size:15px";
      const ol = document.createElement("ol");
      ol.style.cssText = "margin:0;padding-left:24px;display:grid;gap:4px";
      if (!rows.length) {
        const li = document.createElement("li");
        li.textContent = "Nothing yet. Play some music.";
        li.style.listStyle = "none";
        ol.appendChild(li);
      }
      for (const [label, count] of rows) {
        const li = document.createElement("li");
        li.textContent = `${label} `;
        const c = document.createElement("span");
        c.textContent = `· ${count}`;
        c.style.color = "var(--text-subdued,#b3b3b3)";
        li.appendChild(c);
        ol.appendChild(li);
      }
      d.append(h3, ol);
    };
    section("Top tracks", top(Object.values(stats.tracks).map((t) => [`${t.name} · ${t.artists}`, t.count]), 10));
    section("Top artists", top(Object.entries(stats.artists), 10));

    const row = document.createElement("div");
    row.style.cssText = "display:flex;gap:8px;justify-content:flex-end;margin-top:20px";
    const btn = (label, primary, fn) => {
      const b = document.createElement("button");
      b.textContent = label;
      b.style.cssText =
        "padding:8px 18px;border-radius:999px;font:700 14px system-ui,sans-serif;cursor:pointer;" +
        (primary
          ? "border:0;background:var(--essential-bright-accent,#1ed760);color:#000"
          : "border:1px solid var(--essential-subdued,#7c7c7c);background:transparent;color:inherit");
      b.onclick = fn;
      row.appendChild(b);
    };
    btn("Reset", false, () => {
      if (!confirm("Clear all listening stats?")) return;
      stats = fresh();
      localStorage.setItem(KEY, JSON.stringify(stats));
      d.close();
    });
    btn("Close", true, () => d.close());
    d.appendChild(row);
    d.addEventListener("close", () => d.remove());
    document.body.appendChild(d);
    d.showModal();
  }

  document.addEventListener("keydown", (e) => {
    if (e.altKey && e.shiftKey && !e.ctrlKey && e.code === "KeyT") {
      e.preventDefault();
      show();
    }
  });
})();
