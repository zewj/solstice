// Lyrics: synced lyrics from LRCLIB for the current track, the current line highlighted and kept in view.
//   Palette: "Lyrics: show lyrics", "Lyrics: clear cache"
// Other plugins reuse window.solsticeLyrics.get(item). Your own timing (Lyrics sync tool) wins over LRCLIB.
(async () => {
  await solstice.ready;
  const store = solstice.storage("lyrics");
  const toast = (t) => solstice.ui.toast(`Lyrics: ${t}`);
  const CAP = 50; // tracks kept in the LRCLIB cache, oldest dropped first

  // "[01:02.34]text", several stamps per line allowed; tags like [ar:...] are skipped.
  function parseLrc(lrc) {
    const out = [];
    for (const line of String(lrc || "").split(/\r?\n/)) {
      const stamps = [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
      const text = line.replace(/\[\d+:\d+(?:\.\d+)?\]/g, "").trim();
      for (const m of stamps) out.push({ ms: Math.round((+m[1] * 60 + +m[2]) * 1000), text });
    }
    return out.sort((a, b) => a.ms - b.ms);
  }

  const toResult = (hit) => {
    if (!hit || hit.instrumental) return { synced: null, plain: null, instrumental: !!hit?.instrumental };
    const synced = hit.syncedLyrics ? parseLrc(hit.syncedLyrics) : [];
    return {
      synced: synced.length ? synced : null,
      plain: hit.plainLyrics || (synced.length ? synced.map((l) => l.text).join("\n") : null),
    };
  };

  async function fetchLrclib(item) {
    const artist = item.artists?.[0]?.name || "";
    const dur = Math.round((item.duration?.milliseconds || 0) / 1000);
    const q = new URLSearchParams({ track_name: item.name, artist_name: artist, album_name: item.album?.name || "", duration: dur });
    const r = await fetch(`https://lrclib.net/api/get?${q}`);
    if (r.ok) return toResult(await r.json());
    if (r.status !== 404) throw new Error(`LRCLIB answered ${r.status}`);
    // No exact match (album or duration differ): search by name and take the closest length, synced first.
    const s = await fetch(`https://lrclib.net/api/search?${new URLSearchParams({ track_name: item.name, artist_name: artist })}`);
    if (!s.ok) throw new Error(`LRCLIB answered ${s.status}`);
    const list = await s.json();
    if (!Array.isArray(list)) {
      console.warn("[lyrics] LRCLIB search returned", list);
      return toResult(null);
    }
    const withText = list.filter((x) => x.syncedLyrics || x.plainLyrics);
    const near = withText.filter((x) => !dur || Math.abs((x.duration || 0) - dur) <= 5);
    const pool = near.length ? near : withText;
    pool.sort((a, b) => !a.syncedLyrics - !b.syncedLyrics || Math.abs(a.duration - dur) - Math.abs(b.duration - dur));
    const res = toResult(pool[0]);
    // A different length means a different cut: its timing would be wrong, so keep only the words.
    return near.length ? res : { ...res, synced: null };
  }

  const inflight = new Map();
  function get(item) {
    if (!item?.uri || !item.name) return Promise.resolve({ synced: null, plain: null });
    const custom = store.get(`custom:${item.uri}`, null);
    if (custom?.synced?.length) return Promise.resolve({ synced: custom.synced, plain: custom.plain ?? null, custom: true });
    const cached = store.get("cache", {})[item.uri];
    if (cached) return Promise.resolve(cached);
    if (!inflight.has(item.uri)) {
      const p = fetchLrclib(item)
        .then((res) => {
          const c = store.get("cache", {});
          c[item.uri] = res; // misses are cached too, so a track without lyrics is asked about once
          const keys = Object.keys(c);
          for (const k of keys.slice(0, Math.max(0, keys.length - CAP))) delete c[k];
          try {
            store.set("cache", c);
          } catch (e) {
            console.warn("[lyrics] cache not saved", e); // storage full: still return the lyrics
          }
          return res;
        })
        .finally(() => inflight.delete(item.uri));
      inflight.set(item.uri, p);
    }
    return inflight.get(item.uri);
  }

  window.solsticeLyrics = { get, parseLrc };

  function position(s) {
    const base = s?.positionAsOfTimestamp ?? 0;
    if (s?.isPaused || !s?.timestamp) return base;
    return base + (Date.now() - s.timestamp) * (s.speed || 1);
  }

  function show() {
    if (document.getElementById("solstice-lyrics-view")) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const body = document.createElement("div");
    const sub = document.createElement("p");
    sub.style.cssText = "margin:-6px 0 12px;color:var(--text-subdued,#b3b3b3)";
    const list = document.createElement("ol");
    list.id = "solstice-lyrics-view";
    list.setAttribute("aria-label", "Lyrics");
    list.style.cssText =
      "position:relative;list-style:none;margin:0;padding:0 4px;height:55vh;overflow:auto;font-size:18px;line-height:1.5;font-weight:500";
    body.append(sub, list);
    const dlg = solstice.ui.dialog({ title: "Lyrics", body, width: "min(560px,92vw)" });

    let uri = null;
    let lyrics = null;
    let cur = -1;
    let gen = 0;

    function render() {
      list.replaceChildren();
      cur = -1;
      const lines = lyrics?.synced ? lyrics.synced.map((l) => l.text) : lyrics?.plain ? lyrics.plain.split(/\r?\n/) : [];
      const rom = window.solsticeRomanize?.on?.() ? window.solsticeRomanize.lines(lines) : null;
      lines.forEach((text, i) => {
        const li = document.createElement("li");
        li.textContent = text || " ";
        li.style.cssText = `padding:4px 0;color:${lyrics.synced ? "var(--text-subdued,#b3b3b3)" : "var(--text-base,#fff)"}`;
        if (rom?.out?.[i] && rom.out[i] !== text) {
          const r = document.createElement("div");
          r.textContent = rom.out[i];
          r.style.cssText = "font-size:14px;font-weight:400";
          li.appendChild(r);
        }
        list.appendChild(li);
      });
      if (rom?.note) sub.textContent += ` ${rom.note}`;
    }

    async function load(item) {
      const mine = ++gen;
      lyrics = null;
      list.replaceChildren();
      sub.textContent = item ? `${item.name} - ${(item.artists || []).map((a) => a.name).join(", ")}: loading lyrics` : "Nothing playing.";
      if (!item) return;
      try {
        const res = await get(item);
        if (mine !== gen) return;
        lyrics = res;
        const who = `${item.name} - ${(item.artists || []).map((a) => a.name).join(", ")}`;
        sub.textContent = res.synced
          ? `${who}${res.custom ? " (your timing)" : ""}`
          : res.plain
            ? `${who}: these lyrics aren't synced, so no line follows along.`
            : res.instrumental
              ? `${who}: instrumental, no lyrics.`
              : `${who}: LRCLIB has no lyrics for this track. You can time your own with "Lyrics sync tool".`;
        render();
      } catch (e) {
        if (mine !== gen) return;
        console.warn("[lyrics]", e);
        sub.textContent = `Couldn't reach LRCLIB (${e.message}). Close and reopen to try again.`;
      }
    }

    const tick = () => {
      try {
        const s = solstice.player.state();
        if (s?.item?.uri !== uri) {
          uri = s?.item?.uri;
          load(s?.item);
        }
        if (!lyrics?.synced) return;
        const pos = position(s);
        let i = -1;
        while (i + 1 < lyrics.synced.length && lyrics.synced[i + 1].ms <= pos) i++;
        if (i === cur) return;
        const old = list.children[cur];
        if (old) {
          old.removeAttribute("aria-current");
          old.style.color = "var(--text-subdued,#b3b3b3)";
          old.style.fontWeight = "";
        }
        cur = i;
        const li = list.children[i];
        if (li) {
          li.setAttribute("aria-current", "true");
          li.style.color = "var(--text-base,#fff)";
          li.style.fontWeight = "800";
          // Scroll the list only (scrollIntoView would also scroll the dialog and the page behind it).
          const top = li.offsetTop - list.clientHeight / 2 + li.offsetHeight / 2;
          list.scrollTo({ top, behavior: reduce || !old ? "auto" : "smooth" }); // jump on open, glide line to line
        }
      } catch (e) {
        console.error("[lyrics]", e);
      }
    };
    const onRomanize = () => {
      if (lyrics) {
        load(solstice.player.state()?.item); // cheap: served from cache, rebuilds lines with or without romaji
      }
    };
    window.addEventListener("solstice:romanize", onRomanize);
    const timer = setInterval(tick, 250);
    tick();
    dlg.el.addEventListener("close", () => {
      clearInterval(timer);
      window.removeEventListener("solstice:romanize", onRomanize);
      gen++;
    });
  }

  solstice.commands.register({ id: "lyrics.show", title: "Lyrics: show lyrics", keywords: "lyrics lrc words sing", run: show });
  solstice.commands.register({
    id: "lyrics.clear-cache",
    title: "Lyrics: clear cache",
    keywords: "lyrics cache refresh",
    run() {
      store.remove("cache");
      toast("cache cleared (your own timings are kept)");
    },
  });
})();
