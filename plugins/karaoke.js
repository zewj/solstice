// Karaoke: fullscreen synced lyrics, the current line large with the next one below it.
//   Palette: "Karaoke: open"   (Esc or the Close button closes it)
// Lines change as LRCLIB times them; LRCLIB has no per-word timing, so none is faked.
(async () => {
  await solstice.ready;

  const memo = new Map(); // fallback only, when lyrics.js is disabled: one request per track, last 20 tracks
  function getLyrics(item) {
    if (window.solsticeLyrics) return window.solsticeLyrics.get(item);
    const custom = solstice.storage("lyrics").get(`custom:${item.uri}`, null);
    if (custom?.synced?.length) return Promise.resolve(custom);
    if (!memo.has(item.uri)) {
      const q = new URLSearchParams({ track_name: item.name, artist_name: item.artists?.[0]?.name || "" });
      const dur = (item.duration?.milliseconds || 0) / 1000;
      const p = fetch(`https://lrclib.net/api/search?${q}`)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`LRCLIB answered ${r.status}`))))
        .then((list) => {
          const all = Array.isArray(list) ? list : [];
          // More than 5 s off is a different cut: its timing would be wrong.
          const hit = all
            .filter((x) => x.syncedLyrics && (!dur || Math.abs(x.duration - dur) <= 5))
            .sort((a, b) => Math.abs(a.duration - dur) - Math.abs(b.duration - dur))[0];
          const synced = [];
          for (const line of String(hit?.syncedLyrics || "").split(/\r?\n/)) {
            const text = line.replace(/\[\d+:\d+(?:\.\d+)?\]/g, "").trim();
            for (const m of line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)) synced.push({ ms: (+m[1] * 60 + +m[2]) * 1000, text });
          }
          return { synced: synced.length ? synced.sort((a, b) => a.ms - b.ms) : null, plain: (hit ?? all.find((x) => x.plainLyrics))?.plainLyrics ?? null };
        });
      p.catch(() => memo.delete(item.uri)); // a network error may be retried next time
      memo.set(item.uri, p);
      if (memo.size > 20) memo.delete(memo.keys().next().value); // oldest first
    }
    return memo.get(item.uri);
  }

  function position(s) {
    const base = s?.positionAsOfTimestamp ?? 0;
    if (s?.isPaused || !s?.timestamp) return base;
    return base + (Date.now() - s.timestamp) * (s.speed || 1);
  }

  function open() {
    if (document.getElementById("solstice-karaoke")) return;
    const d = document.createElement("dialog");
    d.id = "solstice-karaoke";
    d.setAttribute("aria-label", "Karaoke");
    d.style.cssText =
      "width:100vw;height:100vh;max-width:none;max-height:none;margin:0;padding:0;border:0;" +
      "background:var(--background-base,#121212);color:var(--text-base,#fff);font-family:inherit";
    const style = document.createElement("style");
    style.textContent = `
#solstice-karaoke::backdrop{background:#000}
#solstice-karaoke .k{height:100%;box-sizing:border-box;padding:8vh 8vw;display:flex;flex-direction:column;justify-content:center;gap:4vh;text-align:center}
#solstice-karaoke .title{position:absolute;top:20px;left:24px;right:120px;text-align:left;margin:0;font-size:16px;color:var(--text-subdued,#b3b3b3)}
#solstice-karaoke .cur{margin:0;font-size:clamp(32px,6vw,88px);line-height:1.15;font-weight:800;overflow-wrap:anywhere}
#solstice-karaoke .next{margin:0;font-size:clamp(20px,3vw,44px);line-height:1.2;font-weight:700;color:var(--text-subdued,#b3b3b3);overflow-wrap:anywhere}
#solstice-karaoke .rom{display:block;font-size:.5em;font-weight:500;margin-top:.3em}
#solstice-karaoke .close{position:absolute;top:16px;right:16px}
#solstice-karaoke :focus-visible{outline:2px solid var(--text-base,#fff);outline-offset:3px}
@media (prefers-reduced-motion:no-preference){#solstice-karaoke .cur.in{animation:sol-k-in .25s ease-out}}
@keyframes sol-k-in{from{opacity:.4;transform:translateY(12px)}to{opacity:1;transform:none}}`;
    const wrap = document.createElement("div");
    wrap.className = "k";
    const title = Object.assign(document.createElement("p"), { className: "title" });
    const cur = Object.assign(document.createElement("p"), { className: "cur" });
    const next = Object.assign(document.createElement("p"), { className: "next" });
    wrap.append(cur, next);
    const close = solstice.ui.button("Close", false, () => d.close());
    close.className = "close";
    d.append(style, title, wrap, close);

    let uri = null;
    let synced = null;
    let rom = null;
    let idx = -2;
    let gen = 0;

    const setLine = (el, i) => {
      el.textContent = synced?.[i]?.text ?? "";
      const r = rom?.out?.[i];
      if (r && r !== synced[i].text) el.appendChild(Object.assign(document.createElement("span"), { className: "rom", textContent: r }));
    };
    const romanize = () => {
      rom = synced && window.solsticeRomanize?.on?.() ? window.solsticeRomanize.lines(synced.map((l) => l.text)) : null;
      idx = -2; // redraw
    };

    async function load(item) {
      const mine = ++gen;
      synced = null;
      idx = -2;
      next.textContent = "";
      title.textContent = item ? `${item.name} - ${(item.artists || []).map((a) => a.name).join(", ")}` : "";
      cur.textContent = item ? "Loading lyrics" : "Nothing playing";
      if (!item) return;
      try {
        const res = await getLyrics(item);
        if (mine !== gen) return;
        synced = res?.synced || null;
        if (!synced) cur.textContent = res?.plain ? "These lyrics aren't synced" : "No lyrics for this track";
        romanize();
      } catch (e) {
        if (mine !== gen) return;
        console.warn("[karaoke]", e);
        cur.textContent = "Couldn't reach LRCLIB";
      }
    }

    const tick = () => {
      try {
        const s = solstice.player.state();
        if (s?.item?.uri !== uri) {
          uri = s?.item?.uri;
          load(s?.item);
        }
        if (!synced) return;
        const pos = position(s);
        let i = -1;
        while (i + 1 < synced.length && synced[i + 1].ms <= pos) i++;
        if (i === idx) return;
        idx = i;
        setLine(cur, i);
        setLine(next, i + 1);
        cur.classList.remove("in");
        void cur.offsetWidth; // restart the entrance animation
        cur.classList.add("in");
      } catch (e) {
        console.error("[karaoke]", e);
      }
    };

    const opener = document.activeElement;
    window.addEventListener("solstice:romanize", romanize);
    const timer = setInterval(tick, 200);
    d.addEventListener("close", () => {
      clearInterval(timer);
      window.removeEventListener("solstice:romanize", romanize);
      gen++;
      d.remove();
      opener?.focus?.();
    });
    document.body.appendChild(d);
    d.showModal();
    close.focus();
    tick();
  }

  solstice.commands.register({ id: "karaoke.open", title: "Karaoke: open", keywords: "lyrics sing fullscreen karaoke", run: open });
})();
