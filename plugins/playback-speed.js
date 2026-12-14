// Playback Speed: play at 0.5x to 2x.
// Palette: "Playback Speed: 0.5x" ... "Playback Speed: 2x" (1x is normal).
(async () => {
  await solstice.ready;
  const toast = (t) => solstice.ui.toast(`Playback Speed: ${t}`);

  for (const speed of [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]) {
    solstice.commands.register({
      id: `playback-speed.${speed}`,
      title: `Playback Speed: ${speed}x`,
      keywords: "tempo rate faster slower",
      async run() {
        const api = solstice.player.api;
        if (typeof api.setSpeed !== "function") return toast("setSpeed is missing (Spotify changed?)");
        try {
          await api.setSpeed(speed);
        } catch (e) {
          // Checked live: Spotify only allows speed on podcasts and audiobooks.
          if (/not_supported_by_content_type/.test(e?.message)) return toast("Spotify only allows speed changes on podcasts and audiobooks");
          throw e;
        }
        setTimeout(() => {
          const now = solstice.player.state()?.speed;
          if (now === speed) return toast(`${speed}x`);
          console.warn("[playback-speed] asked for", speed, "state.speed is", now);
          toast(`asked for ${speed}x, Spotify reports ${now ?? "nothing"} (some tracks don't support speed)`);
        }, 800);
      },
    });
  }
})();
