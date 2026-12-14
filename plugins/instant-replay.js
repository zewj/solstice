// Instant Replay: jump back in the current track.
// Palette: "Instant Replay: back 10 seconds", "Instant Replay: back 30 seconds".
(async () => {
  await solstice.ready;
  const pos = (s) => s.positionAsOfTimestamp + (s.isPaused ? 0 : (Date.now() - s.timestamp) * (s.speed || 1));

  for (const sec of [10, 30]) {
    solstice.commands.register({
      id: `instant-replay.back${sec}`,
      title: `Instant Replay: back ${sec} seconds`,
      keywords: "rewind seek",
      run() {
        const s = solstice.player.state();
        const p = s && pos(s);
        if (!Number.isFinite(p)) {
          console.warn("[instant-replay] unexpected state", s);
          return solstice.ui.toast("Instant Replay: couldn't read the position (Spotify changed?)");
        }
        return solstice.player.seek(Math.max(0, p - sec * 1000));
      },
    });
  }
})();
