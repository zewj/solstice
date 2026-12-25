// The Themes tab: Custom CSS and the theme files on the left, an editor for the selected one on the right.
import { codeBox, type CodeBox } from "./code-box";
import { cssProblem, customCss, customCssOn, setCustomCss, setCustomCssOn } from "./custom-css";
import { h, switchBox } from "./fields";
import { entry } from "./plugin-meta";
import { disabled, problems, setEnabled } from "./settings";
import { applyTheme, createTheme, openFolder, readTheme, refreshThemes, resolveConflict, saveTheme, theme, themeList, unsaved, watcherProblem } from "./themes";
import { button, dialog, toast } from "./ui";

/** What a tab does when something changed, a description or a plugin's values arrived, or it is left. */
export type View = { changed: () => void; described: (name: string) => void; reread: (file: string) => void; leave: () => void };
type Frame = {
  body: HTMLElement;
  /** Styles changed: keeps the page legible and switches off CSS that hides it. */
  check: () => void;
};

const CUSTOM = ""; // file names are never empty
let last = CUSTOM; // kept while Spotify runs
export const showCustomCss = () => void (last = CUSTOM);

const SNIPPETS: [string, string][] = [
  ["Colors", `/* Spotify's colors. Type -- to see every variable. */
.encore-dark-theme, .encore-dark-theme .encore-base-set {
  --background-base: #14110f;
  --background-highlight: #221d19;
  --background-elevated-base: #221d19;
  --background-elevated-highlight: #2d2620;
  --text-base: #f5efe6;
  --text-subdued: #b8ab9b;
  --essential-subdued: #8c8174;
}
`],
  ["Accent color", `/* The accent, in place of Spotify's green. */
.encore-dark-theme, .encore-dark-theme .encore-base-set {
  --text-bright-accent: #f5a623;
  --essential-bright-accent: #f5a623;
}
/* Filled buttons, such as Play. */
.encore-dark-theme .encore-bright-accent-set {
  --background-base: #f5a623;
  --background-highlight: #ffb84a;
  --background-press: #d98e12;
}
`],
  ["Font", `/* Any font installed on this PC. */
.encore-dark-theme {
  --encore-body-font-stack: "Segoe UI", sans-serif;
  --encore-title-font-stack: "Segoe UI", sans-serif;
}
`],
  ["Hide something", `/* Swap the name for what you want gone. This one is the Queue button. */
[data-testid="control-button-queue"] {
  display: none;
}
`],
];
const NEW_THEME = "/* New theme: say in one sentence what it changes. */\n";

/** A button that opens one of Solstice's folders, and the line that says why when it can't. */
export function folderButton(folder: "themes" | "plugins"): [HTMLButtonElement, HTMLElement] {
  const why = h("p", { className: "solp-error", role: "alert" });
  const b = h("button", { type: "button", className: "solp-link", textContent: `Open ${folder} folder` });
  b.onclick = () => openFolder(folder).then(() => (why.textContent = ""), (e) => (why.textContent = e.message));
  return [b, why];
}

/** Every CSS variable set on the page, for completion. */
function variables(): string[] {
  const names = new Set<string>();
  for (const el of [document.documentElement, document.body]) {
    for (const [name] of (el as any).computedStyleMap()) if (name.startsWith("--")) names.add(name);
  }
  return [...names].sort();
}

export function themesView({ body, check }: Frame): View {
  const [folder, folderWhy] = folderButton("themes");
  const list = h("div", { className: "solp-list solp-scroll" });
  const detail = h("div", { className: "solp-detail solp-edit solp-scroll", role: "region", "aria-label": "Editor" });
  const create = button("New theme", false, () => newTheme());
  body.append(h("div", { className: "solp-left" }, h("div", { className: "solp-tools" }, create, folder, folderWhy), list), detail);
  body.dataset.view = "list";

  type Row = { el: HTMLElement; pick: HTMLButtonElement; box: HTMLInputElement; title: HTMLElement; sub: HTMLElement };
  const rows = new Map<string, Row>();
  const custom = h("ul");
  const files = h("ul");
  const tally = h("span", { className: "solp-sub" });
  const share = h("span", { className: "solp-day", "aria-hidden": "true" });
  const empty = h("div", { className: "solp-empty" },
    h("p", { textContent: "No themes installed." }),
    h("p", { className: "solp-sub", textContent: "Make one with New theme, or put .css files in the themes folder." }));
  list.append(
    h("section", {}, h("div", { className: "solp-group" }, h("h3", { textContent: "Your CSS" })), custom),
    h("section", {}, h("div", { className: "solp-group" }, h("div", {}, h("h3", { textContent: "Theme files" }), tally), share), files),
    empty,
  );

  const titleOf = (name: string) => (name === CUSTOM ? "Custom CSS" : entry(name, theme(name)?.css ?? "").title);
  const isOn = (name: string) => (name === CUSTOM ? customCssOn() : !disabled().has(name));

  function flip(name: string, on: boolean, box: HTMLInputElement) {
    try {
      name === CUSTOM ? setCustomCssOn(on) : setEnabled(name, on);
    } catch (e) {
      console.error("[solstice] saving switches", e);
      box.checked = isOn(name);
      toast("Couldn't save the switch: Spotify's local storage is full or blocked.", 6000);
    }
    check();
  }

  function drawList() {
    const names = [CUSTOM, ...themeList().map((t) => t.name)];
    for (const [name, row] of rows) if (!names.includes(name)) row.el.remove(), rows.delete(name);
    names.forEach((name, i) => {
      let row = rows.get(name);
      if (!row) {
        const title = h("strong");
        const sub = h("span", { className: "solp-sub" });
        const pick = h("button", { type: "button", className: "solp-pick", onclick: () => open(name) }, title, sub);
        const sw = switchBox(true, name, (on, box) => flip(name, on, box));
        row = { el: h("li", { className: "solp-row solp-theme" }, pick, sw), pick, box: sw.querySelector("input")!, title, sub };
        rows.set(name, row);
        const parent = name === CUSTOM ? custom : files;
        parent.insertBefore(row.el, parent.children[i - 1] ?? null);
      }
      const t = theme(name);
      const trouble = t?.conflict ? "Changed in two places" : t?.error ? "Not saved" : t?.failed ?? problems.get(name);
      const about = t && entry(name, t.css ?? "").description;
      row.title.textContent = titleOf(name);
      row.box.setAttribute("aria-label", titleOf(name));
      row.box.checked = isOn(name);
      row.sub.textContent = !t ? "Wins over every theme." : trouble || (about ? about.charAt(0).toUpperCase() + about.slice(1) : name);
      row.sub.classList.toggle("solp-error", !!trouble);
      if (name === last) (row.el.dataset.current = ""), row.pick.setAttribute("aria-current", "true");
      else delete row.el.dataset.current, row.pick.removeAttribute("aria-current");
    });
    const all = names.slice(1);
    const on = all.filter(isOn).length;
    empty.hidden = all.length > 0;
    share.hidden = !all.length;
    tally.textContent = all.length ? `${on} of ${all.length} on` : "";
    share.style.setProperty("--share", `${(100 * on) / (all.length || 1)}%`);
  }

  let editing: { name: string; update: () => void; focus: () => void; leave: () => void } | undefined;
  function select(name: string) {
    if (editing?.name === name) return;
    editing?.leave();
    last = name;
    detail.replaceChildren();
    detail.scrollTop = 0;
    editing = edit(name);
    drawList();
  }
  function open(name: string) {
    const narrow = getComputedStyle(detail).display === "none";
    select(name);
    body.dataset.view = "detail";
    if (narrow) detail.querySelector<HTMLElement>("h3")!.focus();
  }

  function edit(name: string): NonNullable<typeof editing> {
    const title = h("h3", { tabIndex: -1 });
    const about = h("p", { className: "solp-sub" });
    const state = h("span", { "aria-hidden": "true" });
    const sw = switchBox(true, name, (on, box) => flip(name, on, box));
    const box = sw.querySelector("input")!;
    const alert = h("div", { className: "solp-alert", role: "alert", hidden: true });
    const status = h("p", { className: "solp-status", role: "status" });
    const problem = h("p", { className: "solp-status solp-error" });
    const frame = h("div", { className: "solp-code" });
    const hint = h("p", { id: "solp-code-hint", className: "solp-sub", textContent: "Tab leaves the text box." });
    const snippet = h("select", { "aria-label": "Snippet" }, ...SNIPPETS.map(([label], i) => h("option", { value: String(i), textContent: label })));
    const insert = button("Insert", false, () => insert.getAttribute("aria-disabled") !== "true" && code?.insert(SNIPPETS[Number(snippet.value)][1]));
    const back = button("Back to all themes", false, () => {
      body.dataset.view = "list";
      rows.get(name)?.pick.focus();
    });
    back.classList.add("solp-back");
    detail.append(
      back,
      h("div", { className: "solp-title" }, title, h("div", { className: "solp-state" }, state, sw)),
      about,
      alert,
      h("div", { className: "solp-bar" }, h("div", { className: "solp-insert" }, h("span", { className: "solp-sub", "aria-hidden": "true", textContent: "Snippet" }), snippet, insert), status),
      problem, frame, hint,
    );

    let code: CodeBox | undefined;
    let failure = ""; // Custom CSS: why it isn't saved
    let applying: ReturnType<typeof setTimeout> | undefined;
    let saving: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      if (applying === undefined) return;
      clearTimeout(applying);
      applying = undefined;
      const t = theme(name);
      if (t) applyTheme(t);
      else if (name === CUSTOM) {
        try {
          setCustomCss(code!.get());
          failure = "";
        } catch (e) {
          console.error("[solstice] saving custom CSS", e);
          failure = "Not saved: Spotify's local storage is full or blocked. Copy your text before you reload.";
        }
      }
      check();
    };
    const save = () => {
      clearTimeout(saving);
      saving = undefined;
      const t = theme(name);
      if (t) void saveTheme(t);
    };
    function typed(text: string) {
      const t = theme(name);
      if (t) t.css = text; // at once, so a file change arriving now counts as a conflict instead of replacing this
      clearTimeout(applying);
      applying = setTimeout(() => (flush(), update()), 300);
      if (t) {
        clearTimeout(saving);
        saving = setTimeout(() => (save(), update()), 800); // a running save may already have taken this text along
      }
      update();
    }

    let shownAlert = "";
    /** Rebuilt only when it says something else, so its buttons keep focus and it is announced once. */
    function showAlert(key: string, text = "", ...buttons: [string, () => void][]) {
      if (key === shownAlert) return;
      const had = alert.contains(document.activeElement);
      shownAlert = key;
      alert.hidden = !key;
      alert.replaceChildren(h("p", { textContent: text }), h("div", { className: "solp-insert" }, ...buttons.map(([label, run]) => button(label, false, run))));
      if (had) code?.focus();
    }

    function update() {
      const t = theme(name);
      const on = isOn(name);
      title.textContent = titleOf(name);
      box.setAttribute("aria-label", titleOf(name));
      box.checked = on;
      state.textContent = on ? "On" : "Off";
      if (t && !code && t.css !== null) start(t.css);
      const locked = !!t && t.disk === null;
      if (t && code && t.css !== null) code.set(t.css);
      code?.lock(locked);
      about.textContent = name === CUSTOM ? "Applies as you type and wins over every theme. Its rules skip this page."
        : `File: ${name}.${locked ? "" : " Applies as you type and saves to the file."}`;
      insert.setAttribute("aria-disabled", String(locked || !code));

      if (t?.conflict) {
        const gone = t.conflict.css === null;
        showAlert(
          `conflict${gone}`,
          gone ? "This file was deleted while you had unsaved changes here." : "This file was changed outside Spotify while you had unsaved changes here.",
          ["Keep mine", () => resolveConflict(t, "mine")],
          [gone ? "Discard mine" : "Load the file", () => resolveConflict(t, "file")],
        );
      } else if (t && watcherProblem()) showAlert(`watcher${watcherProblem()}`, watcherProblem(), ["Try again", () => void refreshThemes()]);
      else showAlert("");

      const bad = t ? t.error : failure;
      status.classList.toggle("solp-error", !!(t?.conflict || bad));
      const says = !code ? (t?.failed ?? "Reading the file…")
        : t?.conflict ? "Not saved"
        : bad ? (!t ? bad : watcherProblem() ? "Not saved" : `Not saved: ${bad}`)
        : locked ? (watcherProblem() ? "Read only" : "Opening…")
        : applying !== undefined || saving !== undefined || t?.saving || (t && unsaved(t)) ? "Saving…"
        : on ? "Saved" : "Saved, switched off";
      if (status.textContent !== says) status.textContent = says;
      if (applying === undefined) {
        const what = code ? cssProblem(code.get()) : "";
        if (problem.textContent !== what) problem.textContent = what;
      }
    }

    function start(value: string) {
      const readOnly = !!theme(name) && theme(name)!.disk === null;
      code = codeBox(frame, { value, label: `${titleOf(name)} text`, describedBy: hint.id, readOnly, onInput: typed, variables }, (ok) => {
        hint.textContent = ok
          ? "Tab indents; press Esc, then Tab to leave the editor. Ctrl+F finds, Ctrl+Space suggests, Ctrl+Z undoes."
          : "The code editor couldn't be loaded, so this is a plain text box. It saves the same way. Tab leaves it.";
      });
    }
    const finish = () => {
      flush();
      if (saving !== undefined) save();
    };
    window.addEventListener("pagehide", finish);
    if (name === CUSTOM) start(customCss());
    else void readTheme(theme(name)!);
    update();
    return {
      name,
      update,
      focus: () => code?.focus(),
      leave() {
        window.removeEventListener("pagehide", finish);
        finish();
        code?.destroy();
      },
    };
  }

  function newTheme() {
    const input = h("input", { id: "solp-new-name", type: "text", maxLength: 90, autocomplete: "off", spellcheck: false });
    input.style.cssText = "display:block;width:100%;box-sizing:border-box;min-height:40px;margin:6px 0;padding:8px 12px;border:1px solid var(--essential-subdued,#7c7c7c);border-radius:4px;background:var(--background-base,#121212);color:inherit;font:inherit";
    const note = h("p", { role: "status" });
    note.style.cssText = "margin:0;min-height:1.5em";
    // The patcher takes letters, digits, ".", "_" and "-".
    const stem = () => input.value.trim().replace(/\.css$/i, "").replace(/[^\w.-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "");
    input.oninput = () => (note.textContent = stem() && `File: ${stem()}.css`);
    let busy = false;
    const go = async (close: () => void) => {
      if (busy) return;
      const name = `${stem()}.css`;
      if (!stem()) return void (note.textContent = "Type a name with letters or digits.");
      if (themeList().some((t) => t.name.toLowerCase() === name.toLowerCase())) return void (note.textContent = `There is already a theme file called ${name}.`);
      busy = true;
      note.textContent = "Creating the file…";
      try {
        await createTheme(name, NEW_THEME);
        close();
        if (body.isConnected) open(name), editing?.focus();
      } catch (e: any) {
        note.textContent = e.message;
      }
      busy = false;
    };
    const d = dialog({
      title: "New theme",
      body: h("div", {}, h("label", { htmlFor: input.id, textContent: "Name" }), input, note),
      buttons: [{ label: "Cancel" }, { label: "Create", primary: true, onClick: go }],
    });
    input.onkeydown = (e) => {
      if (e.key === "Enter" && !e.isComposing) void go(d.close);
    };
    input.focus();
  }

  const changed = () => {
    if (editing && editing.name !== CUSTOM && !theme(editing.name)) select(CUSTOM); // the file is gone
    drawList();
    editing?.update();
  };
  if (last !== CUSTOM && !theme(last)) last = CUSTOM;
  select(last);
  void refreshThemes().then(() => themeList().forEach((t) => void readTheme(t)));
  return { changed, described() {}, reread() {}, leave: () => editing?.leave() };
}
