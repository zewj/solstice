// Seasonal themes: Spotify's accent color changes with the season and a few holidays.
//   Palette: "Seasonal themes: pick by date", "Seasonal themes: use <season or holiday>", "Seasonal themes: turn off"
// Seasons follow the hemisphere of the PC's time zone. Writes the same variables as dynamic-accent.js; run one or the other.
(async () => {
  await solstice.ready;

  // Every accent passes 4.5:1 both on #121212 (as text) and under black icons (as a button fill).
  const PALETTES = {
    winter: { name: "winter", accent: "#8ecae6", hi: "#a9d7ec", press: "#71a2b8" },
    spring: { name: "spring", accent: "#b5e48c", hi: "#c6eba5", press: "#91b670" },
    summer: { name: "summer", accent: "#ffd166", hi: "#ffdb85", press: "#cca752" },
    autumn: { name: "autumn", accent: "#f4a261", hi: "#f6b47f", press: "#c3824e" },
    valentine: { name: "Valentine's Day", accent: "#ff8fab", hi: "#ffa5bc", press: "#cc7289" },
    halloween: { name: "Halloween", accent: "#ff8c1a", hi: "#ffa148", press: "#cc7015" },
    christmas: { name: "Christmas", accent: "#ff7b7b", hi: "#ff9595", press: "#cc6262" },
    newyear: { name: "New Year", accent: "#f2c14e", hi: "#f5cd71", press: "#c29a3e" },
  };

  // Southern time zones, where the seasons are six months apart from the north.
  const SOUTH = /^(Australia|Antarctica)\/|^America\/(Argentina|Buenos_Aires|Catamarca|Cordoba|Jujuy|Mendoza|Rosario|Santiago|Punta_Arenas|Coyhaique|Montevideo|Asuncion|La_Paz|Lima|Sao_Paulo|Campo_Grande|Cuiaba|Bahia)\b|^Africa\/(Johannesburg|Maseru|Mbabane|Windhoek|Gaborone|Harare|Lusaka|Maputo|Blantyre)$|^Indian\/(Antananarivo|Mauritius|Reunion)$|^Pacific\/(Auckland|Chatham|Norfolk|Noumea|Fiji|Tongatapu|Easter)$|^Atlantic\/(Stanley|South_Georgia)$/;

  function byDate(d = new Date()) {
    const m = d.getMonth() + 1;
    const day = d.getDate();
    if ((m === 12 && day === 31) || (m === 1 && day === 1)) return "newyear";
    if (m === 12 && day >= 20 && day <= 26) return "christmas";
    if (m === 10 && day >= 24) return "halloween";
    if (m === 2 && day === 14) return "valentine";
    const south = SOUTH.test(Intl.DateTimeFormat().resolvedOptions().timeZone);
    const s = south ? ((m + 5) % 12) + 1 : m;
    if (s === 12 || s <= 2) return "winter";
    if (s <= 5) return "spring";
    if (s <= 8) return "summer";
    return "autumn";
  }

  const store = solstice.storage("seasonal-themes");
  const STYLE_ID = "solstice-seasonal-themes";
  let mode = store.get("mode", "off"); // "auto", "off", or a PALETTES key; opt-in

  function apply() {
    try {
      const old = document.getElementById(STYLE_ID);
      const p = PALETTES[mode === "auto" ? byDate() : mode];
      if (!p) return old?.remove();
      // Updated in place: re-adding it every hour would put it after, and so over, dynamic-accent and theme-editor.
      const style = old || document.createElement("style");
      style.id = STYLE_ID;
      style.textContent = `
.encore-dark-theme, .encore-dark-theme .encore-base-set {
  --essential-bright-accent: ${p.accent}; --text-bright-accent: ${p.accent};
}
.encore-dark-theme .encore-bright-accent-set {
  --background-base: ${p.accent}; --background-highlight: ${p.hi}; --background-press: ${p.press};
  --background-elevated-base: ${p.hi}; --background-elevated-highlight: ${p.hi}; --background-elevated-press: ${p.press};
  --background-tinted-base: ${p.accent}; --background-tinted-highlight: ${p.hi}; --background-tinted-press: ${p.press};
}`;
      if (!old) document.body.appendChild(style);
    } catch (e) {
      console.error("[seasonal-themes]", e);
    }
  }

  function set(next) {
    if (next !== "auto" && next !== "off" && !Object.hasOwn(PALETTES, next)) throw new Error("Pick one of the listed themes.");
    store.set("mode", next);
    mode = next;
    apply();
    register();
  }

  function choose(next) {
    set(next);
    settings?.refresh();
    const now = mode === "auto" ? `${PALETTES[byDate()].name} (by date)` : PALETTES[mode]?.name || "off";
    solstice.ui.toast(`Seasonal theme: ${now}`);
  }

  function register() {
    const mark = (m) => (m === mode ? " (current)" : "");
    const reg = (id, title, m) =>
      solstice.commands.register({ id: `seasonal-themes.${id}`, title: `Seasonal themes: ${title}${mark(m)}`, keywords: "accent color season holiday", run: () => choose(m) });
    reg("auto", "pick by date", "auto");
    reg("off", "turn off", "off");
    for (const [key, p] of Object.entries(PALETTES)) reg(key, `use ${p.name}`, key);
  }

  apply();
  register();
  const settings = solstice.settings?.register?.({
    file: "seasonal-themes.js",
    fields: [
      {
        type: "select",
        label: "Accent color",
        help: "Dynamic accent changes the same colors, so use only one of them.",
        options: [
          { value: "off", label: "Off" },
          { value: "auto", label: "By date" },
          ...Object.entries(PALETTES).map(([value, { name }]) => ({ value, label: name[0].toUpperCase() + name.slice(1) })),
        ],
        get: () => mode,
        set,
      },
    ],
    hideCommands: ["auto", "off", ...Object.keys(PALETTES)].map((id) => `seasonal-themes.${id}`),
  });
  setInterval(() => mode === "auto" && apply(), 60 * 60 * 1000); // picks up the date change if Spotify stays open
})();
