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

  const saved = (id) => {
    const name = id && store.get(`device:${id}`, null);
    return Object.hasOwn(PRESETS, name) ? name : "";
  };

  // Returns the id of the device the preset was remembered for, null if Spotify named none.
  async function apply(name) {
    const gains = PRESETS[name][1];
    const filters = await eq.getFilters();
    if (!Array.isArray(filters) || filters.length !== gains.length) {
      console.warn("[eq-presets] unexpected filters", filters);
      throw new Error("Spotify's equalizer changed shape, preset not applied");
    }
    await eq.setEnabledState(true);
    await Promise.all(filters.map((f, i) => eq.setFilterGain(f.key, gains[i])));
    const id = await deviceId();
    if (id) store.set(`device:${id}`, name);
    return id;
  }

  async function off() {
    await eq.setEnabledState(false);
    const id = await deviceId();
    if (id) store.remove(`device:${id}`); // otherwise the preset comes back on the next switch to this device
  }

  for (const [name, [title]] of Object.entries(PRESETS)) {
    solstice.commands.register({
      id: `eq-presets.${name}`,
      title,
      keywords: "equalizer",
      run: async () => {
        await apply(name);
        page?.refresh();
        toast(title.replace("EQ: ", "EQ set to "));
      },
    });
  }
  solstice.commands.register({
    id: "eq-presets.off",
    title: "EQ: turn off",
    keywords: "equalizer",
    run: async () => {
      await off();
      page?.refresh();
      toast("EQ off");
    },
  });

  const page = solstice.settings?.register?.({
    file: "eq-presets.js",
    fields: [
      {
        type: "select",
        label: "Preset for this output device",
        help: "Comes back when you switch to this device again. No preset turns Spotify's equalizer off.",
        options: [
          { value: "", label: "No preset" },
          { value: "flat", label: "Flat" },
          { value: "bass", label: "Bass boost" },
          { value: "treble", label: "Treble boost" },
          { value: "vocal", label: "Vocal" },
        ],
        get: async () => saved(await deviceId()),
        set: async (name) => {
          if (!name) return off();
          if (!Object.hasOwn(PRESETS, name)) throw new Error("There is no such preset.");
          if (!(await apply(name))) throw new Error("The preset is on, but Spotify didn't name the output device to remember it for.");
        },
      },
    ],
    hideCommands: [...Object.keys(PRESETS), "off"].map((name) => `eq-presets.${name}`),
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
    page?.refresh();
    const name = saved(id);
    if (name) apply(name).catch((e) => toast(`EQ: ${e.message}`));
  };
  check();
  setInterval(check, 10000);
})();
