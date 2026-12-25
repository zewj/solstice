// Lyrics sync tool: time your own lyrics line by line while the song plays, save them for Lyrics and Karaoke, export .lrc.
//   Palette: "Lyrics sync tool: time lyrics for this track", "Lyrics sync tool: delete my timing for this track"
// Press Stamp (or Space anywhere in the dialog outside the text box and buttons) as each line starts.
(async () => {
  await solstice.ready;
  const store = solstice.storage("lyrics"); // same namespace lyrics.js reads "custom:<uri>" from
  const toast = (t) => solstice.ui.toast(`Lyrics sync tool: ${t}`);
  const el = (tag, props = {}, css = "") => Object.assign(document.createElement(tag), props, css ? { style: css } : {});

  function position(s) {
    const base = s?.positionAsOfTimestamp ?? 0;
    if (s?.isPaused || !s?.timestamp) return base;
    return base + (Date.now() - s.timestamp) * (s.speed || 1);
  }
  const stamp = (ms) => {
    const cs = Math.round(ms / 10);
    return `${String(Math.floor(cs / 6000)).padStart(2, "0")}:${String(Math.floor(cs / 100) % 60).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`;
  };

  const split = (s) => s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const drafts = new Map(); // uri -> { text, times } of a dialog closed without saving

  function open() {
    const item = solstice.player.state()?.item;
    if (!item?.uri) return toast("play the song you want to time first");
    const uri = item.uri;
    const artists = (item.artists || []).map((a) => a.name).join(", ");
    const existing = store.get(`custom:${uri}`, null);
    const draft = drafts.get(uri);
    let base = existing?.plain || "";

    const body = el("div");
    const intro = el("p", { textContent: `${item.name} - ${artists}` }, "margin:0 0 12px;color:var(--text-subdued,#b3b3b3)");
    const label = el("label", { textContent: "Lyrics, one line per row" }, "display:grid;gap:6px;font-weight:600");
    const text = el("textarea", { rows: 12, value: draft?.text ?? base },
      "width:100%;box-sizing:border-box;padding:8px 10px;border-radius:4px;border:1px solid var(--essential-subdued,#7c7c7c);background:var(--background-base,#121212);color:var(--text-base,#fff);font:inherit;resize:vertical");
    label.appendChild(text);
    const help = el("p", { textContent: "Blank rows are skipped. Start the song, then press Stamp (or Space) as each line begins." },
      "margin:8px 0 0;color:var(--text-subdued,#b3b3b3)");
    const list = el("ol", {}, "position:relative;list-style:none;margin:12px 0 0;padding:0;max-height:40vh;overflow:auto;line-height:1.5");
    list.setAttribute("aria-label", "Lines and their times");
    const status = el("p", {}, "margin:8px 0 0;font-weight:600");
    status.setAttribute("aria-live", "polite");
    const controls = el("div", {}, "display:flex;gap:8px;flex-wrap:wrap;margin-top:12px");
    body.append(intro, label, help, controls, status, list);

    let lines = split(text.value);
    let times = draft?.times ?? [];

    const draw = () => {
      const prev = lines;
      lines = split(text.value);
      let same = 0;
      while (same < Math.min(prev.length, lines.length) && lines[same] === prev[same]) same++;
      let tail = 0;
      while (tail < Math.min(prev.length, lines.length) - same && lines.at(-1 - tail) === prev.at(-1 - tail)) tail++;
      const removed = prev.length - same - tail;
      const added = lines.length - same - tail;
      // Deleted lines take their times with them and a reworded line keeps its own; after any other change the later times no longer fit.
      if (!added || (added === 1 && removed === 1)) times.splice(same, removed - added);
      else times = times.slice(0, same);
      list.replaceChildren(
        ...lines.map((l, i) => {
          const li = el("li", {}, `display:flex;gap:12px;padding:2px 0;color:${i === times.length ? "var(--text-base,#fff)" : "var(--text-subdued,#b3b3b3)"}`);
          if (i === times.length) li.setAttribute("aria-current", "step");
          li.append(el("span", { textContent: times[i] == null ? "--:--.--" : stamp(times[i]) }, "font-variant-numeric:tabular-nums"), el("span", { textContent: l }));
          return li;
        }),
      );
      const next = list.children[times.length];
      if (next) list.scrollTop = next.offsetTop - list.clientHeight / 2;
      status.textContent = !lines.length ? "" : times.length < lines.length ? `Next: line ${times.length + 1} of ${lines.length}` : "All lines timed. Save or export.";
    };

    const doStamp = () => {
      draw();
      const s = solstice.player.state();
      if (s?.item?.uri !== uri) return toast(`play "${item.name}" to stamp its lines`);
      if (times.length >= lines.length) return toast(lines.length ? "every line already has a time" : "paste the lyrics first");
      const ms = Math.round(position(s));
      if (times.length && ms < times[times.length - 1]) return toast("that's earlier than the previous line; undo it or seek forward");
      times.push(ms);
      draw();
    };
    const synced = () => lines.slice(0, times.length).map((t, i) => ({ ms: times[i], text: t }));

    const stampButton = solstice.ui.button("Stamp line", true, doStamp);
    controls.append(
      stampButton,
      solstice.ui.button("Undo", false, () => {
        times.pop();
        draw();
      }),
      solstice.ui.button("Start over", false, () => {
        times = [];
        draw();
      }),
    );
    text.addEventListener("input", draw);

    // Capture on window: Spotify's own Space (play/pause) handler must not see this key while the dialog has it.
    const onKey = (e) => {
      if (e.key !== " " || !dlg.el.contains(e.target)) return;
      // Space in the text box or on a button does its usual thing (a space, a click), just not play/pause.
      // The Stamp button is the exception: its click comes on key release, too late for the timing.
      if (e.target !== stampButton && e.target.matches?.("button, input, textarea")) return e.stopPropagation();
      e.preventDefault();
      e.stopPropagation();
      if (e.type === "keydown" && !e.repeat) doStamp();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKey, true);

    let saved = false;
    const dlg = solstice.ui.dialog({
      title: "Time your own lyrics",
      body,
      width: "min(620px,92vw)",
      buttons: [
        {
          label: "Export .lrc",
          onClick() {
            if (!times.length) return toast("stamp at least one line first");
            const head = `[ti:${item.name}]\n[ar:${artists}]\n[al:${item.album?.name || ""}]\n`;
            const lrc = head + synced().map((l) => `[${stamp(l.ms)}]${l.text}`).join("\n") + "\n";
            const a = el("a", { href: URL.createObjectURL(new Blob([lrc], { type: "text/plain" })), download: `${artists} - ${item.name}.lrc`.replace(/[\\/:*?"<>|]/g, "_") });
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 10000);
          },
        },
        {
          label: "Save for this track",
          primary: true,
          async onClick(close) {
            if (!times.length) return toast("stamp at least one line first");
            const old = store.get(`custom:${uri}`, null)?.synced?.length || 0;
            if (old > times.length && !(await solstice.ui.confirm("Replace saved timing?",
              `The saved timing for this track has ${old} timed lines; this one has ${times.length}.`, "Replace"))) return;
            try {
              store.set(`custom:${uri}`, { synced: synced(), plain: lines.join("\n") });
            } catch (e) {
              console.warn("[lyrics-sync-tool]", e);
              return toast("couldn't save: browser storage is full");
            }
            saved = true;
            toast(`saved ${times.length} timed line${times.length > 1 ? "s" : ""}; Lyrics and Karaoke now use them`);
            close();
          },
        },
        { label: "Close" },
      ],
    });
    dlg.el.tabIndex = -1; // a click on empty space keeps focus in the dialog, so Space still stamps
    stampButton.focus();
    dlg.el.addEventListener("close", () => {
      if (saved || (!times.length && text.value === base)) drafts.delete(uri);
      else {
        drafts.set(uri, { text: text.value, times });
        toast("not saved; open it again on this track to continue (kept until Spotify restarts)");
      }
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKey, true);
    });
    draw();
    if (!existing && window.solsticeLyrics) {
      // Start from LRCLIB's words (usually cached already) so only the timing is left to do.
      window.solsticeLyrics.get(item).then((r) => {
        const words = r?.plain || r?.synced?.map((l) => l.text).join("\n");
        if (words && !text.value) {
          text.value = base = words;
          draw();
        }
      }, (e) => console.warn("[lyrics-sync-tool]", e));
    }
  }

  solstice.commands.register({ id: "lyrics-sync-tool.open", title: "Lyrics sync tool: time lyrics for this track", keywords: "lrc lyrics sync timing karaoke", run: open });
  solstice.commands.register({
    id: "lyrics-sync-tool.delete",
    title: "Lyrics sync tool: delete my timing for this track",
    keywords: "lrc lyrics sync remove",
    async run() {
      const item = solstice.player.state()?.item;
      if (!item?.uri || !store.get(`custom:${item.uri}`, null)) return toast("no saved timing for this track");
      if (!(await solstice.ui.confirm("Delete your timing?", `Your timed lyrics for "${item.name}" will be removed. LRCLIB's lyrics are used again.`, "Delete"))) return;
      store.remove(`custom:${item.uri}`);
      toast("deleted");
    },
  });
})();
