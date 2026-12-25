// Floating lyrics: an always-on-top window with the current lyric line big and the next one dimmed (uses lyrics.js).
//   Palette: "Floating lyrics: open window"
(async () => {
  await solstice.ready;
  const NAME = "Floating lyrics";
  const toast = (t) => solstice.ui.toast(`${NAME}: ${t}`);
  let pip = null; // our window while it's open

  function position(s) {
    const base = s?.positionAsOfTimestamp ?? 0;
    if (s?.isPaused || !s?.timestamp) return base;
    return base + (Date.now() - s.timestamp) * (s.speed || 1);
  }

  const who = (item) => `${item.name} - ${(item.artists || []).map((a) => a.name).join(", ")}`;

  function setup(win) {
    pip = win;
    const doc = win.document;
    doc.title = "Lyrics";
    const lang = document.documentElement.getAttribute("lang");
    if (lang) doc.documentElement.setAttribute("lang", lang);
    // The window starts blank: Spotify's stylesheets and CSS variables aren't there, so the colours are literal.
    const style = doc.createElement("style");
    style.textContent =
      `body{margin:0;height:100vh;box-sizing:border-box;padding:16px 20px;display:flex;flex-direction:column;justify-content:center;` +
      `gap:10px;overflow:hidden;background:#121212;color:#fff;font-family:${getComputedStyle(document.body).fontFamily || "sans-serif"}}` +
      "p{margin:0}.cur{font-size:clamp(18px,8vw,34px);font-weight:800;line-height:1.25}" +
      ".next{font-size:clamp(14px,5vw,20px);font-weight:600;line-height:1.3;color:#a7a7a7}.note{font-size:14px;color:#a7a7a7}";
    const cur = Object.assign(doc.createElement("p"), { className: "cur" });
    const next = Object.assign(doc.createElement("p"), { className: "next" });
    const note = Object.assign(doc.createElement("p"), { className: "note" });
    doc.head.append(style);
    doc.body.append(cur, next, note);
    const reduce = !!win.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    let uri = null; // not undefined: "nothing playing" must still count as a change
    let lyrics = null;
    let at = null; // index of the line shown big; -1 = before the first line
    let gen = 0;
    const show = (a, b, n) => {
      cur.textContent = a;
      next.textContent = b;
      note.textContent = n;
    };

    async function load(item) {
      const mine = ++gen;
      lyrics = null;
      at = null;
      if (!item) return show("", "", "Nothing playing.");
      const get = window.solsticeLyrics?.get;
      if (typeof get !== "function") return show("", "", "Turn on the Lyrics plugin to see lyrics here.");
      show("", "", `${who(item)}: loading lyrics`);
      try {
        const res = await get(item);
        if (mine !== gen) return;
        if (!res || typeof res !== "object") {
          console.warn(`[${NAME}] unexpected answer from the Lyrics plugin`, res);
          return show("", "", "The Lyrics plugin answered something unexpected.");
        }
        if (Array.isArray(res.synced) && res.synced.length) {
          lyrics = res;
          return tick();
        }
        show(
          "",
          "",
          res.plain
            ? `${who(item)}: these lyrics aren't synced, so there's no line to follow. "Lyrics: show lyrics" has the words.`
            : res.instrumental
              ? `${who(item)}: instrumental, no lyrics.`
              : `${who(item)}: no lyrics found for this track.`,
        );
      } catch (e) {
        if (mine !== gen) return;
        console.warn(`[${NAME}]`, e);
        show("", "", `Couldn't load lyrics (${e?.message ?? e}). They'll load again on the next track.`);
      }
    }

    function tick() {
      let s;
      try {
        s = solstice.player.state();
      } catch (e) {
        console.warn(`[${NAME}] player state`, e);
        return;
      }
      if (s?.item?.uri !== uri) {
        uri = s?.item?.uri;
        load(s?.item);
        return;
      }
      const lines = lyrics?.synced;
      if (!lines) return;
      const pos = position(s);
      let i = -1;
      while (i + 1 < lines.length && lines[i + 1].ms <= pos) i++;
      if (i === at) return;
      at = i;
      // An empty line is a gap in the singing; keep the space so the next line doesn't jump up.
      show(lines[i]?.text || " ", lines[i + 1]?.text ?? "", "");
      if (!reduce) cur.animate?.([{ opacity: 0.4 }, { opacity: 1 }], { duration: 200, easing: "ease-out" });
    }

    const off = solstice.player.onChange(() => tick());
    // The floating window's own timer: Spotify's page is throttled (to once a minute at worst) while it is minimized.
    const timer = win.setInterval(tick, 250);
    tick();
    win.addEventListener("pagehide", () => {
      win.clearInterval(timer);
      off();
      gen++;
      if (pip === win) pip = null;
    });
  }

  function open() {
    const dpip = window.documentPictureInPicture;
    if (typeof dpip?.requestWindow !== "function") {
      console.warn(`[${NAME}] no documentPictureInPicture.requestWindow`, dpip);
      return toast("this Spotify version can't open floating windows");
    }
    if (typeof window.solsticeLyrics?.get !== "function") return toast("turn on the Lyrics plugin first");
    if (pip && !pip.closed) return pip.focus();
    // Called before any await: the browser only allows it during the click or key press that ran the command.
    let req;
    try {
      req = dpip.requestWindow({ width: 360, height: 220 });
    } catch (e) {
      req = Promise.reject(e);
    }
    return Promise.resolve(req).then(setup, (e) => {
      console.warn(`[${NAME}] requestWindow`, e);
      toast(
        e?.name === "NotAllowedError"
          ? "Spotify only opens it straight from a click or Enter in the command palette; run the command again"
          : `couldn't open the window (${e?.message ?? e})`,
      );
    });
  }

  solstice.commands.register({
    id: "floating-lyrics.open",
    title: "Floating lyrics: open window",
    keywords: "lyrics pip picture in picture always on top mini karaoke",
    run: open,
  });
})();
