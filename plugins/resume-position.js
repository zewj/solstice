// Resume Position: remembers where you were in tracks and episodes over 10 minutes (set on its page) and offers
// to jump back there when one starts again. Adds no palette commands.
(async () => {
  await solstice.ready;
  const store = solstice.storage("resume-position");
  const skipIntros = solstice.storage("skip-intros");
  const longOk = (n) => Number.isInteger(n) && n >= 1 && n <= 120;
  const longMin = () => {
    const n = store.get("longMin", 10);
    return longOk(n) ? n : 10;
  };
  const pos = (s) => s.positionAsOfTimestamp + (s.isPaused ? 0 : (Date.now() - s.timestamp) * (s.speed || 1));
  const len = (s) => [s.item?.duration, s.duration].map((d) => (typeof d === "number" ? d : d?.milliseconds)).find((d) => d > 0);
  const fmt = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
  let lastUri = null;
  let sampler = null;

  // Saves the position every 5 s while a long track is current; forgets it in the last 30 s (finished), or at an outro
  // marked in skip-intros. Well past that mark the track is still being played, so its position is saved again.
  function sample() {
    try {
      const s = solstice.player.state();
      const uri = s?.item?.uri;
      if (!uri || uri !== lastUri) return;
      const p = pos(s);
      if (!Number.isFinite(p)) return;
      const all = store.get("positions", {});
      delete all[uri]; // re-adding moves it to the newest end
      const outro = skipIntros.get("marks", {})[uri]?.outro;
      const atOutro = p > outro - 30000 && p < outro + 5000;
      if (!(p > len(s) - 30000) && !atOutro) all[uri] = Math.floor(p);
      for (const k of Object.keys(all).slice(0, -200)) delete all[k]; // keep the 200 newest
      store.set("positions", all);
    } catch (e) {
      console.warn("[resume-position]", e);
    }
  }

  let ask = null;
  solstice.player.onChange((s) => {
    try {
      const uri = s?.item?.uri;
      if (!uri || uri === lastUri) return;
      lastUri = uri;
      ask?.close(); // a stale question for the previous track
      ask = null;
      clearInterval(sampler);
      sampler = null;
      if (!(len(s) > longMin() * 60000)) return;
      const saved = store.get("positions", {})[uri];
      // Already there: Spotify itself reopens on the last track at its old position.
      if (!(saved > 30000) || Math.abs(pos(s) - saved) < 10000) return void (sampler = setInterval(sample, 5000));
      // Sampling starts only once the dialog closes, so the 0:00 start doesn't overwrite the saved spot.
      const { el, close } = solstice.ui.dialog({
        title: "Resume where you left off?",
        body: `${s.item.name ?? "This track"}: you stopped at ${fmt(saved)}.`,
        buttons: [
          { label: "Start over" },
          {
            label: `Resume at ${fmt(saved)}`,
            primary: true,
            onClick(close) {
              close();
              // lastUri trails a skip by up to 500 ms, so ask the player what is on now.
              if (solstice.player.state()?.item?.uri === uri) solstice.player.seek(saved);
            },
          },
        ],
      });
      ask = { close };
      el.addEventListener("close", () => {
        if (lastUri === uri && !sampler) sampler = setInterval(sample, 5000);
      });
    } catch (e) {
      console.warn("[resume-position]", e);
    }
  });

  solstice.settings?.register?.({
    file: "resume-position.js",
    fields: [
      {
        type: "number",
        label: "Ask for tracks longer than",
        help: "Tracks and episodes above this length are remembered. Applies from the next track.",
        min: 1,
        max: 120,
        step: 1,
        unit: "minutes",
        get: longMin,
        set(n) {
          if (!longOk(n)) throw new Error("Enter a whole number from 1 to 120.");
          store.set("longMin", n);
        },
      },
      {
        type: "button",
        label: "Saved positions",
        help: "If a long track is playing, its position is saved again within a few seconds.",
        button: "Forget saved positions",
        async run() {
          const sure = await solstice.ui.confirm("Forget saved positions?", "Long tracks and episodes will start from the beginning.", "Forget");
          if (!sure) return "";
          store.remove("positions");
          return "Forgotten.";
        },
      },
    ],
  });
})();
