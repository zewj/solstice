// Compact mode: denser layout with shorter track rows, tighter sidebar and smaller paddings.
//   Palette: "Compact mode: turn on" / "Compact mode: turn off"
(async () => {
  await solstice.ready;

  // Spotify's DOM, not a stable API: check these live after each Spotify update.
  // Track lists are virtualized; if rows overlap or leave gaps, drop the tracklist-row height rule.
  const CSS = `
[data-testid="tracklist-row"] { height: 44px !important; }
[data-testid="tracklist-row"] img { width: 32px !important; height: 32px !important; }
[data-testid="rootlist"] li [role="button"] { padding-block: 2px !important; min-block-size: 0 !important; }
[data-testid="rootlist"] [data-encore-id="listRow"] { padding-block: 4px !important; }
section[data-testid="component-shelf"] { margin-block-end: 8px !important; }
[data-encore-id="card"] { padding: 8px !important; }
.main-view-container__scroll-node-child > * { --content-spacing: 16px; }
`;

  const store = solstice.storage("compact-mode");
  const STYLE_ID = "solstice-compact-mode";
  let on = store.get("on", false); // opt-in: changes how Spotify looks

  function apply() {
    document.getElementById(STYLE_ID)?.remove();
    if (!on) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    document.body.appendChild(style);
  }

  function setOn(value) {
    store.set("on", value);
    on = value;
    apply();
    register();
  }

  function register() {
    solstice.commands.register({
      id: "compact-mode.toggle",
      title: on ? "Compact mode: turn off" : "Compact mode: turn on",
      keywords: "dense density rows padding layout",
      run: () => {
        setOn(!on);
        settings?.refresh();
        solstice.ui.toast(on ? "Compact mode on" : "Compact mode off");
      },
    });
  }

  apply();
  register();
  const settings = solstice.settings?.register?.({
    file: "compact-mode.js",
    fields: [{ type: "toggle", label: "Compact layout", help: "Shorter track rows, a tighter sidebar and less padding.", get: () => on, set: setOn }],
    hideCommands: ["compact-mode.toggle"],
  });
})();
