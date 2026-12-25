// EQ presets: presets for Spotify's own 6-band equalizer, remembered per audio output device.
// Palette: "EQ: flat" / "EQ: bass boost" / "EQ: treble boost" / "EQ: vocal" / "EQ: turn off".
// API (checked live in 1.3.13): getEqualizerAPI().getFilters() -> [{key, frequency, gain}],
// setFilterGain(key, dB), setEnabledState(bool); getAudioOutputDevicesAPI().getDefaultDevice() -> {id, name}.
(async () => {
  await solstice.ready;
  const { toast } = solstice.ui;
  const store = solstice.storage("eq-presets");

  // dB per band, low to high: 60 Hz shelf, 150, 400, 1k, 2.4k, 15k shelf.
  const PRESETS = {
    flat: ["EQ: flat", [0, 0, 0, 0, 0, 0]],
    bass: ["EQ: bass boost", [6, 4, 1, 0, 0, 0]],
    treble: ["EQ: treble boost", [0, 0, 0, 1, 4, 6]],
    vocal: ["EQ: vocal", [-2, -1, 2, 4, 3, 0]],
  };

  let eq, devices;
  try {
    eq = solstice.platform.getEqualizerAPI();
    devices = solstice.platform.getAudioOutputDevicesAPI();
  } catch (e) {
    return console.warn("[eq-presets] equalizer not available", e);
  }

  const deviceId = async () => {
    try {
      return (await devices.getDefaultDevice())?.id ?? null;
    } catch {
      return null;
    }
  };

  async function apply(name, quiet) {
    const [title, gains] = PRESETS[name];
    const filters = await eq.getFilters();
    if (!Array.isArray(filters) || filters.length !== gains.length) {
      console.warn("[eq-presets] unexpected filters", filters);
      return toast("EQ: Spotify's equalizer changed shape, preset not applied");
    }
    eq.setEnabledState(true);
    filters.forEach((f, i) => eq.setFilterGain(f.key, gains[i]));
    const id = await deviceId();
    if (id) store.set(`device:${id}`, name);
    if (!quiet) toast(`${title.replace("EQ: ", "EQ set to ")}`);
  }

  for (const [name, [title]] of Object.entries(PRESETS)) {
    solstice.commands.register({ id: `eq-presets.${name}`, title, keywords: "equalizer", run: () => apply(name) });
  }
  solstice.commands.register({
    id: "eq-presets.off",
    title: "EQ: turn off",
    keywords: "equalizer",
    run: async () => {
      eq.setEnabledState(false);
      const id = await deviceId();
      if (id) store.remove(`device:${id}`); // otherwise the preset comes back on the next switch to this device
      toast("EQ off");
    },
  });

  // On a device change after load, switch to the preset remembered for the new default device (headphones, speakers...).
  // The first device seen is the baseline: Spotify already restores its own EQ at startup. No remembered preset: EQ left alone.
  let last = null;
  const check = async () => {
    const id = await deviceId();
    if (!id || id === last) return;
    const first = last === null;
    last = id;
    if (first) return;
    const saved = store.get(`device:${id}`, null);
    if (saved && PRESETS[saved]) apply(saved, true).catch((e) => console.warn("[eq-presets]", e));
  };
  check();
  setInterval(check, 10000);
})();
