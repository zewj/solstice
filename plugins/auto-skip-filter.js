// Auto-Skip Filter: skips tracks whose title or artist contains a keyword, explicit tracks, or tracks
// shorter/longer than set bounds. Palette: "Auto-Skip Filter: edit rules", "Auto-Skip Filter: turn on/off".
(async () => {
  await solstice.ready;
  const store = solstice.storage("auto-skip-filter");
  const toast = (t) => solstice.ui.toast(`Auto-Skip Filter: ${t}`);
  const DEFAULT = { on: true, title: "", artist: "", explicit: false, minSec: 0, maxSec: 0 };
  const rules = () => ({ ...DEFAULT, ...store.get("rules", {}) });
  const words = (s) => s.toLowerCase().split(",").map((w) => w.trim()).filter(Boolean);
  const ms = (d) => (typeof d === "number" ? d : d?.milliseconds);

  function reason(item, r) {
    const title = (item.name ?? "").toLowerCase();
    const artists = (item.artists ?? []).map((a) => a.name).join(", ").toLowerCase();
    const len = ms(item.duration);
    const w = words(r.title).find((k) => title.includes(k)) ?? words(r.artist).find((k) => artists.includes(k));
    if (w) return `"${w}"`;
    if (r.explicit && item.isExplicit) return "explicit";
    if (len && r.minSec && len < r.minSec * 1000) return "too short";
    if (len && r.maxSec && len > r.maxSec * 1000) return "too long";
  }

  let lastUri = null;
  let page; // this plugin's settings on the Solstice page
  /** Every change goes through here. Throws a message for the user when the limits can't work together. */
  function save(patch) {
    const r = { ...rules(), ...patch };
    if ("minSec" in patch || "maxSec" in patch) {
      if (![r.minSec, r.maxSec].every((n) => Number.isFinite(n) && n >= 0)) throw new Error("Enter 0 or more seconds.");
      if (r.minSec && r.maxSec && r.maxSec < r.minSec) throw new Error("The longest length can't be below the shortest: every track would be skipped.");
    }
    store.set("rules", r);
    lastUri = null; // re-check the current track against the new rules on the next change
    page?.refresh?.();
  }
  let streak = 0; // consecutive skips; stops a match-everything rule from burning through the whole playlist
  solstice.player.onChange((s) => {
    try {
      const item = s?.item;
      if (!item?.uri || s.isPaused || item.uri === lastUri) return;
      lastUri = item.uri;
      const r = rules();
      // Tracks only: never skip podcast episodes or ads.
      const why = r.on && item.uri.startsWith("spotify:track:") && reason(item, r);
      if (!why) return void (streak = 0);
      if (++streak > 10) {
        streak = 0;
        return toast("10 skips in a row, letting this one play. Check your rules");
      }
      solstice.player.next();
      toast(`skipped ${item.name} (${why})`);
    } catch (e) {
      console.warn("[auto-skip-filter]", e);
    }
  });

  solstice.commands.register({
    id: "auto-skip-filter.toggle",
    title: "Auto-Skip Filter: turn on/off",
    run() {
      const on = !rules().on;
      save({ on });
      toast(on ? "on" : "off");
    },
  });

  solstice.commands.register({
    id: "auto-skip-filter.edit",
    title: "Auto-Skip Filter: edit rules",
    keywords: "block keyword explicit duration",
    run() {
      const r = rules();
      const body = document.createElement("div");
      body.style.cssText = "display:grid;gap:12px";
      const field = (label, props) => {
        const wrap = document.createElement("label");
        wrap.style.cssText = props.type === "checkbox" ? "display:flex;gap:8px;align-items:center" : "display:grid;gap:4px";
        const input = Object.assign(document.createElement("input"), props);
        if (props.type !== "checkbox")
          input.style.cssText =
            "padding:8px 10px;border-radius:6px;border:1px solid var(--essential-subdued,#7c7c7c);" +
            "background:var(--background-base,#121212);color:var(--text-base,#fff);font:inherit";
        props.type === "checkbox" ? wrap.append(input, label) : wrap.append(label, input);
        body.append(wrap);
        return input;
      };
      const title = field("Title keywords (comma-separated)", { type: "text", value: r.title });
      const artist = field("Artist keywords (comma-separated)", { type: "text", value: r.artist });
      const explicit = field("Skip explicit tracks", { type: "checkbox", checked: r.explicit });
      const min = field("Skip tracks shorter than (seconds, 0 = off)", { type: "number", min: 0, value: r.minSec });
      const max = field("Skip tracks longer than (seconds, 0 = off)", { type: "number", min: 0, value: r.maxSec });
      solstice.ui.dialog({
        title: "Auto-skip rules",
        body,
        buttons: [
          { label: "Cancel" },
          {
            label: "Save",
            primary: true,
            onClick(close) {
              try {
                save({
                  title: title.value,
                  artist: artist.value,
                  explicit: explicit.checked,
                  minSec: Math.max(0, Number(min.value) || 0),
                  maxSec: Math.max(0, Number(max.value) || 0),
                });
              } catch (e) {
                return toast(`not saved. ${e.message}`);
              }
              close();
              toast(`rules saved, filter ${rules().on ? "on" : "off"}`);
            },
          },
        ],
      });
      title.focus();
    },
  });

  const field = (key, type, label, more) => ({ type, label, ...more, get: () => rules()[key], set: (v) => save({ [key]: v }) });
  const keywords = { placeholder: "remix, live", help: "Separate with commas. A match anywhere in the text counts." };
  page = solstice.settings?.register?.({
    file: "auto-skip-filter.js",
    fields: [
      field("on", "toggle", "Skip matching tracks"),
      field("title", "text", "Title keywords", keywords),
      field("artist", "text", "Artist keywords", { help: "Separate with commas." }),
      field("explicit", "toggle", "Skip explicit tracks"),
      field("minSec", "number", "Skip tracks shorter than", { min: 0, unit: "seconds", help: "0 turns this off." }),
      field("maxSec", "number", "Skip tracks longer than", { min: 0, unit: "seconds", help: "0 turns this off." }),
    ],
    hideCommands: ["auto-skip-filter.toggle", "auto-skip-filter.edit"],
  });
})();
