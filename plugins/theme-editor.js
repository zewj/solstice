// Theme editor: write CSS that applies to Spotify as you type; saved between restarts.
//   Palette: "Theme editor: edit CSS", "Theme editor: turn off" / "Theme editor: turn on"
(async () => {
  await solstice.ready;

  const store = solstice.storage("theme-editor");
  const STYLE_ID = "solstice-theme-editor";
  const STARTER = `/* Example: Spotify's variables, see examples/solstice-theme.css for more.
.encore-dark-theme, .encore-dark-theme .encore-base-set {
  --background-base: #101418;
}
*/
`;
  let on = store.get("on", true);

  function apply() {
    let style = document.getElementById(STYLE_ID);
    if (!on) return style?.remove();
    if (!style) {
      style = document.createElement("style");
      style.id = STYLE_ID;
      document.documentElement.appendChild(style); // after body, where themes and other plugins add styles at any time, so it wins ties
    }
    style.textContent = store.get("css", "");
  }

  function setOn(next) {
    on = next;
    store.set("on", on);
    apply();
    register();
  }

  function edit() {
    if (!on) setOn(true);
    const body = document.createElement("div");
    body.innerHTML = `
<style>#solstice-theme-css:focus-visible { outline: 2px solid var(--text-base, #fff); outline-offset: 2px; }</style>
<label for="solstice-theme-css" style="display:block;margin-bottom:6px">CSS (applies as you type)</label>
<textarea id="solstice-theme-css" spellcheck="false" rows="18"
  style="width:100%;box-sizing:border-box;padding:10px;border-radius:6px;border:1px solid var(--essential-subdued,#7c7c7c);background:var(--background-base,#121212);color:var(--text-base,#fff);font:13px/1.5 Consolas,'Cascadia Code',monospace;resize:vertical"></textarea>
<p style="margin:8px 0 0;color:var(--text-subdued,#b3b3b3)">Saved automatically. Tab moves focus out of the editor.</p>`;
    const area = body.querySelector("textarea");
    area.value = store.get("css", "") || STARTER;
    area.addEventListener("input", () => {
      try {
        store.set("css", area.value);
        apply();
      } catch (e) {
        solstice.ui.toast(`Theme editor: couldn't save (${e.message})`);
      }
    });
    solstice.ui.dialog({ title: "Theme editor", body, width: "min(720px,92vw)" });
    area.focus();
  }

  function register() {
    solstice.commands.register({ id: "theme-editor.edit", title: "Theme editor: edit CSS", keywords: "style css custom live", run: edit });
    solstice.commands.register({
      id: "theme-editor.toggle",
      title: on ? "Theme editor: turn off" : "Theme editor: turn on",
      keywords: "style css custom",
      run: () => {
        setOn(!on);
        solstice.ui.toast(on ? "Theme editor CSS on" : "Theme editor CSS off");
      },
    });
  }

  apply();
  register();
})();
