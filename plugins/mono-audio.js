// Mono Audio: switch Spotify's own mono downmix on or off.
// No left/right balance: Solstice runs in the page and never touches the audio, which Spotify plays outside it.
// Palette: "Mono Audio: on/off".
(async () => {
  await solstice.ready;
  const toast = (t) => solstice.ui.toast(`Mono Audio: ${t}`);
  solstice.commands.register({
    id: "mono-audio.toggle",
    title: "Mono Audio: on/off",
    keywords: "stereo downmix one ear hearing",
    async run() {
      try {
        const s = solstice.platform?.getSettingsAPI?.()?.playback?.monoAudio;
        const on = await s?.getValue?.();
        if (typeof on !== "boolean") {
          console.warn("[mono-audio] monoAudio", s, on);
          return toast("can't reach the mono setting (Spotify changed?)");
        }
        await s.setValue(!on);
        toast(!on ? "on (both ears get the same sound)" : "off (stereo)");
      } catch (e) {
        console.warn("[mono-audio]", e);
        toast("couldn't switch (Spotify changed?)");
      }
    },
  });
})();
