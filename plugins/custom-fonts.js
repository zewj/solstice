// Custom fonts: use any font installed on this PC for Spotify's interface.
//   Palette: "Custom fonts: choose font", "Custom fonts: use Spotify's font"
(async () => {
  await solstice.ready;

  const CURATED = [
    "Segoe UI", "Segoe UI Variable Text", "Bahnschrift", "Calibri", "Candara", "Arial", "Verdana",
    "Tahoma", "Trebuchet MS", "Georgia", "Cambria", "Cascadia Code", "Consolas", "Inter", "Roboto", "Noto Sans",
  ];
  const store = solstice.storage("custom-fonts");
  const STYLE_ID = "solstice-custom-fonts";

  // Font names only: blocks CSS injection through the free-text field.
  const clean = (name) => (/^[\p{L}\p{N} ._-]{1,64}$/u.test(name.trim()) ? name.trim() : null);

  // Installed check by measurement: an unknown family falls back, so its width matches the fallback's.
  function installed(name) {
    const ctx = document.createElement("canvas").getContext("2d");
    const text = "mmmmmmmmmlliWWwQ@#0123";
    return ["monospace", "serif", "sans-serif"].some((base) => {
      ctx.font = `32px ${base}`;
      const w = ctx.measureText(text).width;
      ctx.font = `32px "${name}", ${base}`;
      return ctx.measureText(text).width !== w;
    });
  }

  function apply(name) {
    document.getElementById(STYLE_ID)?.remove();
    if (!name) return;
    const stack = `"${name}", system-ui, sans-serif`;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    // Spotify's font variables: check names live (they have changed between versions).
    style.textContent = `
:root, .encore-dark-theme, .encore-dark-theme .encore-base-set, .encore-light-theme {
  --font-family: ${stack}; --encore-title-font-stack: ${stack}; --encore-body-font-stack: ${stack};
  --encore-variable-font-stack: ${stack};
}
body, body :where(button, input, textarea, select, h1, h2, h3, h4, p, span, a, div) { font-family: ${stack} !important; }`;
    document.body.appendChild(style);
  }

  // Returns what is wrong with the name, or "" once the font is saved and showing.
  function setFont(text) {
    const name = clean(text);
    if (!name) return "Use letters, digits, spaces, dots, dashes or underscores only.";
    if (!installed(name)) return `"${name}" isn't installed on this PC. Check the spelling or pick from the list.`;
    store.set("font", name);
    apply(name);
    return "";
  }

  function clearFont() {
    store.remove("font");
    apply(null);
  }

  const suggestions = () => CURATED.filter(installed);

  function choose() {
    const wrap = document.createElement("div");
    wrap.innerHTML = `
<style>.solstice-fonts :focus-visible { outline: 2px solid var(--text-base, #fff); outline-offset: 2px; }</style>
<label for="solstice-font-input" style="display:block;margin-bottom:6px">Font name</label>
<input id="solstice-font-input" list="solstice-font-list" autocomplete="off" spellcheck="false"
  style="width:100%;box-sizing:border-box;padding:8px 10px;border-radius:6px;border:1px solid var(--essential-subdued,#7c7c7c);background:var(--background-base,#121212);color:inherit;font:inherit">
<datalist id="solstice-font-list"></datalist>
<p id="solstice-font-note" aria-live="polite" style="margin:8px 0 0;color:var(--text-subdued,#b3b3b3)">Pick from the list or type the name of any installed font.</p>`;
    wrap.className = "solstice-fonts";
    const input = wrap.querySelector("input");
    const note = wrap.querySelector("#solstice-font-note");
    wrap.querySelector("datalist").append(...suggestions().map((f) => Object.assign(document.createElement("option"), { value: f })));
    input.value = store.get("font", "");

    const tryApply = (close) => {
      const problem = setFont(input.value);
      if (problem) {
        note.textContent = problem;
        return;
      }
      page?.refresh();
      solstice.ui.toast(`Font: ${store.get("font", "")}`);
      close();
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") tryApply(dlg.close);
    });
    const dlg = solstice.ui.dialog({
      title: "Interface font",
      body: wrap,
      buttons: [{ label: "Cancel" }, { label: "Apply", primary: true, onClick: tryApply }],
    });
    input.focus();
  }

  function reset() {
    clearFont();
    page?.refresh();
    solstice.ui.toast("Using Spotify's font");
  }

  apply(clean(store.get("font", "")));
  solstice.commands.register({ id: "custom-fonts.choose", title: "Custom fonts: choose font", keywords: "typeface typography", run: choose });
  solstice.commands.register({ id: "custom-fonts.reset", title: "Custom fonts: use Spotify's font", keywords: "typeface reset default", run: reset });
  const page = solstice.settings?.register?.({
    file: "custom-fonts.js",
    fields: [{
      type: "text",
      label: "Interface font",
      help: "The name of any font installed on this PC. Leave it empty for Spotify's font.",
      suggestions,
      get: () => store.get("font", ""),
      set(text) {
        if (!text.trim()) return clearFont();
        const problem = setFont(text);
        if (problem) throw new Error(problem);
      },
    }],
    hideCommands: ["custom-fonts.choose", "custom-fonts.reset"],
  });
})();
