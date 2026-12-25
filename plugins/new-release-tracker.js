// New releases: albums, singles and EPs from the artists you follow, released in the last N days, newest first.
//   Palette: "New releases: show feed"
(async () => {
  await solstice.ready;
  const NAME = "New releases";
  const toast = (t) => solstice.ui.toast(`${NAME}: ${t}`);
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const oops = (what, raw) =>Object.assign(new Error(what), { what, raw });
  const store = solstice.storage("new-release-tracker");
  const DAY = 864e5;
  const TTL = 12 * 3600e3; // per-artist cache lifetime
  const KEEP = 365; // days of releases kept in the cache, and the most the dialog accepts
  // shortcut: newest 20 releases per artist; an artist with more than 20 in the window loses the oldest, raise if that happens.
  const PER_ARTIST = 20;
  const POOL = 3; // artists read at once
  const PAGE = 50;
  const GIVE_UP = 10; // failures in a row before the remaining artists aren't asked (rate limit, or Spotify changed)

  const clampDays = (v) => Math.min(KEEP, Math.max(1, Math.round(Number(v) || 30)));
  const savedDays = () => clampDays(store.get("days", 30));
  const saveDays = (n) => store.set("days", n);
  const page = solstice.settings?.register?.({
    file: "new-release-tracker.js",
    fields: [
      {
        type: "number",
        label: "Days to look back",
        help: "Used the next time the feed opens.",
        min: 1,
        max: KEEP,
        step: 1,
        unit: "days",
        get: savedDays,
        set(n) {
          if (!Number.isInteger(n) || n < 1 || n > KEEP) throw new Error(`Enter a whole number of days from 1 to ${KEEP}.`);
          saveDays(n);
        },
      },
    ],
  });

  // Same guards as random-album's readAll: unexpected shape throws, an ignored offset stops the loop.
  async function readAll(fetchPage, what) {
    const out = [];
    let total = null;
    let firstUri;
    for (;;) {
      const r = await fetchPage(out.length, PAGE);
      const items = Array.isArray(r?.items) ? r.items : null;
      if (!items) throw oops(what, r);
      if (typeof r.totalLength === "number") total = r.totalLength;
      const first = items[0]?.uri;
      if (!items.length || (out.length && first && first === firstUri)) break;
      firstUri = first;
      out.push(...items);
      if (total != null && out.length >= total) break;
    }
    return out.filter(Boolean);
  }

  async function followedArtists() {
    const lib = solstice.library;
    if (typeof lib?.getContents !== "function") throw oops("read your library", lib);
    // Spotify's own "do you follow artists" check: getContentsPrimaryFilterId("artist"), then getContents({filters:[id]}).
    const f = lib.getContentsPrimaryFilterId?.("artist");
    if (!f) console.warn(`[${NAME}] no Artists filter id; reading the whole library instead`);
    const items = await readAll((offset, limit) => lib.getContents({ offset, limit, ...(f ? { filters: [f] } : {}) }), "read your artists");
    return items.filter((i) => typeof i.uri === "string" && i.uri.startsWith("spotify:artist:")).map((i) => ({ uri: i.uri, name: i.name ?? "" }));
  }

  // Day-precision dates only: a year-only "2024" can't be placed inside a 30-day window.
  // Spotify's discography items carry date { isoString, precision: DAY|MONTH|YEAR|... }; year/month/day is a fallback.
  function released(d) {
    if (d?.precision === "YEAR" || d?.precision === "MONTH") return null;
    const t = d?.isoString ? Date.parse(d.isoString) : d?.year && d.month && d.day ? Date.UTC(d.year, d.month - 1, d.day) : NaN;
    return Number.isFinite(t) ? t : null;
  }

  // Release dates are calendar days stored as UTC midnight, so compare them with the user's own calendar day, not the clock.
  function today() {
    const d = new Date();
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  }

  async function releases(artist, cache, stop) {
    const hit = cache[artist.uri];
    if (hit && Date.now() - hit.at < TTL && Array.isArray(hit.items)) return hit;
    if (stop) throw stop;
    const d = await solstice.graphql("queryArtistDiscographyAll", { uri: artist.uri, offset: 0, limit: PER_ARTIST, order: "DATE_DESC" });
    const u = d?.data?.artistUnion;
    if (u?.__typename !== "Artist" || !Array.isArray(u.discography?.all?.items)) throw oops(`read ${artist.name || artist.uri}`, d);
    const since = today() - KEEP * DAY;
    let undated = 0;
    let total = 0;
    const items = [];
    for (const r of u.discography.all.items.map((g) => g?.releases?.items?.[0])) {
      if (!r?.uri) continue;
      total++;
      const date = released(r.date);
      if (date == null) undated++;
      else if (date >= since) items.push({ uri: r.uri, name: r.name ?? "", type: r.type ?? "", date, artist: artist.name });
    }
    if (undated) console.warn(`[${NAME}] ${artist.name}: ${undated} releases without a day-precise date, left out`);
    return (cache[artist.uri] = { at: Date.now(), items, undated, total });
  }

  async function pool(list, n, fn) {
    let next = 0;
    const worker = async () => {
      while (next < list.length) await fn(list[next++]);
    };
    await Promise.all(Array.from({ length: Math.min(n, list.length) }, worker));
  }

  // One artist failing skips just that artist; only when every artist fails does the feed fail.
  async function feed(days, progress) {
    const artists = await followedArtists();
    if (!artists.length) return null;
    const old = store.get("cache", {});
    const cache = {}; // rebuilt from followed artists only, so unfollowed ones drop out
    for (const a of artists) if (old[a.uri]) cache[a.uri] = old[a.uri];
    const until = today() + DAY; // announced releases with a later date aren't out yet
    const since = today() - days * DAY;
    const found = new Map(); // by uri: a collaboration shows up under each artist
    let failed = 0;
    let streak = 0;
    let done = 0;
    let undated = 0;
    let total = 0;
    let lastErr;
    await pool(artists, POOL, async (a) => {
      try {
        const asked = cache[a.uri];
        const got = await releases(a, cache, streak >= GIVE_UP ? lastErr : null);
        if (got !== asked) streak = 0; // a cached answer says nothing about Spotify
        undated += got.undated ?? 0;
        total += got.total ?? got.items.length;
        for (const r of got.items) if (r.date >= since && r.date < until && !found.has(r.uri)) found.set(r.uri, r);
      } catch (e) {
        failed++;
        streak++;
        lastErr = e;
        console.warn(`[${NAME}] skipped ${a.uri}`, e?.raw ?? e);
      }
      progress(++done, artists.length);
    });
    try {
      store.set("cache", cache);
    } catch (e) {
      console.warn(`[${NAME}] cache not saved`, e); // storage full: the feed still shows
    }
    if (failed === artists.length) throw lastErr;
    // Every release undated means the response shape changed, not that nothing came out.
    if (total && undated === total) throw oops("read release dates", null);
    return { items: [...found.values()].sort((a, b) => b.date - a.date), failed, artists: artists.length };
  }

  async function albumTracks(uri) {
    const tracks = [];
    for (;;) {
      const a = await solstice.graphql("getAlbum", { uri, locale: "", offset: tracks.length, limit: 50 });
      const page = a?.data?.albumUnion?.tracksV2;
      if (!Array.isArray(page?.items)) throw oops("read the release's tracks", a);
      const items = page.items;
      if (!items.length || (tracks.length && items[0]?.track?.uri === tracks[0]?.track?.uri)) break; // offset ignored
      tracks.push(...items);
      if (typeof page.totalCount === "number" ? tracks.length >= page.totalCount : items.length < 50) break;
    }
    return tracks.map((t) => t?.track?.uri).filter(Boolean);
  }

  const act = (what, fn) => async () => {
    try {
      await fn();
    } catch (e) {
      console.warn(`[${NAME}]`, e?.what ?? what, e?.raw ?? e);
      toast(`couldn't ${e?.what ?? what} (Spotify changed?)`);
    }
  };

  function row(r, close) {
    const li = document.createElement("li");
    li.style.cssText = "display:flex;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid var(--background-elevated-highlight,#2a2a2a)";
    const text = document.createElement("div");
    text.style.cssText = "flex:1;min-width:0";
    const title = document.createElement("div");
    title.textContent = r.name;
    title.style.cssText = "font-weight:700;overflow-wrap:anywhere";
    const sub = document.createElement("div");
    const kind = r.type ? r.type.charAt(0) + r.type.slice(1).toLowerCase() : "Release";
    sub.textContent = `${r.artist} · ${kind} · ${new Date(r.date).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}`;
    sub.style.cssText = "color:var(--text-subdued,#a7a7a7);font-size:13px";
    text.append(title, sub);
    const id = r.uri.split(":")[2];
    const buttons = [
      ["Play", act("play it", () => solstice.player.play(r.uri))],
      [
        "Queue",
        act("queue it", async () => {
          const uris = await albumTracks(r.uri);
          await solstice.player.queue(...uris);
          toast(`queued ${r.name}`);
        }),
      ],
      [
        "Open",
        act("open it", () => {
          const history = solstice.platform?.getHistory?.();
          if (typeof history?.push !== "function") throw oops("open Spotify's album page", history);
          history.push(`/album/${id}`);
          close();
        }),
      ],
    ].map(([label, fn]) => {
      const b = solstice.ui.button(label, false, fn);
      b.setAttribute("aria-label", `${label} ${r.name}`);
      b.style.padding = "6px 12px";
      return b;
    });
    li.append(text, ...buttons);
    return li;
  }

  let busy = null; // the running read; a reopened dialog waits for it instead of getting stuck

  solstice.commands.register({
    id: "new-release-tracker.show",
    title: "New releases: show feed",
    keywords: "new releases albums singles followed artists feed radar",
    run() {
      const days = Object.assign(document.createElement("input"), { type: "number", min: 1, max: KEEP, value: savedDays() });
      days.style.cssText =
        "width:80px;padding:6px 8px;border-radius:6px;border:1px solid var(--essential-subdued,#7c7c7c);background:transparent;color:inherit;font:inherit";
      const label = document.createElement("label");
      label.style.cssText = "display:flex;align-items:center;gap:12px";
      label.append("Released in the last (days)", days);
      const status = document.createElement("p");
      status.setAttribute("role", "status");
      status.style.cssText = "margin:12px 0 4px;color:var(--text-subdued,#a7a7a7)";
      const list = document.createElement("ul");
      list.setAttribute("aria-label", "New releases");
      list.style.cssText = "list-style:none;margin:0;padding:0";
      const body = document.createElement("div");
      body.append(label, status, list);

      let open = true;
      let waiting = false; // one queued read per dialog, however often Show is pressed
      const load = async () => {
        if (waiting) return;
        while (busy) {
          status.textContent = "Already reading your artists, one moment.";
          waiting = true;
          await busy;
          waiting = false;
          if (!open) return;
        }
        let done;
        busy = new Promise((r) => (done = r));
        const n = clampDays(days.value);
        days.value = n;
        list.replaceChildren();
        status.textContent = "Reading the artists you follow…";
        try {
          try {
            saveDays(n);
            page?.refresh();
          } catch (e) {
            console.warn(`[${NAME}] range not saved`, e); // storage full: still show the feed
          }
          const res = await feed(n, (done, total) => open && (status.textContent = `Checking artists: ${done} of ${total}`));
          if (!open) return;
          if (!res) return (status.textContent = "You don't follow any artists yet. Follow some and their new releases show up here.");
          const skipped = res.failed ? ` ${res.failed} couldn't be read and were skipped.` : "";
          status.textContent = res.items.length
            ? `${plural(res.items.length, "release")} from ${plural(res.artists, "artist")} in the last ${plural(n, "day")}.${skipped}`
            : `Nothing new from your ${plural(res.artists, "artist")} in the last ${plural(n, "day")}. Try a longer range.${skipped}`;
          list.replaceChildren(...res.items.map((r) => row(r, close)));
        } catch (e) {
          console.warn(`[${NAME}]`, e?.what ?? "", e?.raw ?? e);
          if (open) status.textContent = `Couldn't ${e?.what ?? "read the releases"} (Spotify changed?). Try again later.`;
        } finally {
          busy = null;
          done();
        }
      };
      days.addEventListener("keydown", (e) => e.key === "Enter" && load());
      const { el, close } = solstice.ui.dialog({
        title: "New releases",
        body,
        width: "min(620px,92vw)",
        buttons: [{ label: "Close" }, { label: "Show", primary: true, onClick: () => load() }],
      });
      el.addEventListener("close", () => (open = false));
      load();
    },
  });
})();
