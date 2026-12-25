// Mono Audio: switch Spotify's own mono downmix on or off.
// No left/right balance: Solstice runs in the page and never touches the audio, which Spotify plays outside it.
// Palette: "Mono Audio: on/off".
(async () => {
  await solstice.ready;
  const toast = (t) => solstice.ui.toast(`Mono Audio: ${t}`);
  const setting = () => solstice.platform?.getSettingsAPI?.()?.playback?.monoAudio;
  // Undefined when Spotify's setting can't be reached, so that never passes for "off".
  async function read() {
    const s = setting();
    const on = await s?.getValue?.();
    if (typeof on === "boolean") return on;
    console.warn("[mono-audio] monoAudio", s, on);
  }
  const readOrThrow = async () => {
    const on = await read();
    if (on === undefined) throw new Error("Spotify's mono setting can't be reached.");
    return on;
  };
  solstice.commands.register({
    id: "mono-audio.toggle",
    title: "Mono Audio: on/off",
    keywords: "stereo downmix one ear hearing",
    async run() {
      try {
        const on = await read();
        if (on === undefined) return toast("can't reach the mono setting (Spotify changed?)");
        await setting().setValue(!on);
        page?.refresh();
        toast(!on ? "on (both ears get the same sound)" : "off (stereo)");
      } catch (e) {
        console.warn("[mono-audio]", e);
        toast("couldn't switch (Spotify changed?)");
      }
    },
  });
  const page = solstice.settings?.register?.({
    file: "mono-audio.js",
    fields: [{
      type: "toggle",
      label: "Mono audio",
      help: "Both ears get the same sound. This is Spotify's own setting.",
      get: readOrThrow,
      async set(on) {
        await readOrThrow();
        await setting().setValue(on);
      },
    }],
    hideCommands: ["mono-audio.toggle"],
  });
})();
