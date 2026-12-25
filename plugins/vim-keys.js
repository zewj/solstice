// Vim keys: j/k move through track rows, Enter plays, g g / G jump to first / last, / focuses search.
//   "Vim keys: turn on / off"   (off by default, because it takes over bare letter keys)
// Keys are ignored while you type in a text field or a dialog or menu is open.
(async () => {
  await solstice.ready;

  const store = solstice.storage("vim-keys");
  let on = store.get("on", false);
  let lastG = 0;

  const style = document.createElement("style");
  style.textContent =
    "[data-solstice-vim]{outline:2px solid var(--essential-bright-accent,#1ed760);outline-offset:-2px;border-radius:4px}";
  document.head.appendChild(style);

  // Track rows in the main view; the header row holds columnheaders, skip it.
  const rows = () =>
    [...(document.querySelector("main") || document).querySelectorAll('[role="row"]')].filter(
      (r) => !r.querySelector('[role="columnheader"]') && r.offsetParent !== null,
    );

  function focusRow(row) {
    if (!row) return;
    document.querySelector("[data-solstice-vim]")?.removeAttribute("data-solstice-vim");
    row.setAttribute("data-solstice-vim", "");
    if (!row.hasAttribute("tabindex")) row.tabIndex = -1;
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: "nearest" });
  }

  function move(delta) {
    const list = rows();
    if (!list.length) return;
    const cur = document.querySelector("[data-solstice-vim]");
    const i = list.indexOf(cur); // -1 when nothing is marked yet: j lands on the first row
    focusRow(list[Math.max(0, Math.min(list.length - 1, i + delta))]);
  }

  function play() {
    const row = document.querySelector("[data-solstice-vim]");
    const active = document.activeElement;
    // Enter on a link or button inside the row (artist, like, ...) belongs to that control.
    if (!row || !row.contains(active) || active.closest('a,button,input,[role="button"]')) return false;
    const btn = row.querySelector('button[aria-label^="Play"]');
    if (btn) btn.click();
    // Events bubble up only, so fire on a cell in case Spotify listens below the row.
    else (row.firstElementChild || row).dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    return true;
  }

  const SEARCH = '[data-testid="search-input"], form[role="search"] input, input[type="search"]';
  function focusSearch() {
    const input = document.querySelector(SEARCH);
    if (input) return input.focus();
    try {
      solstice.platform.getHistory().push("/search");
    } catch {}
    setTimeout(() => document.querySelector(SEARCH)?.focus(), 400);
  }

  // A checkbox takes no letters, and a ticked Bulk actions box keeps the focus.
  const typing = (t) => t && t.type !== "checkbox" && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

  // Spotify's own dialogs and menus aren't <dialog> elements.
  const busy = (t) =>
    typing(t) || t?.closest?.('[role="dialog"],[role="menu"],[role="listbox"]') || document.querySelector('dialog[open],[aria-modal="true"]');

  // Cyrillic, Greek, Hebrew... layouts have no j/k/g: use the key's position there.
  function keyOf(e) {
    const pos = /^[^\x00-\x7f]$/.test(e.key) && /^Key([GJK])$/.exec(e.code);
    return pos ? (e.shiftKey ? pos[1] : pos[1].toLowerCase()) : e.key;
  }

  document.addEventListener(
    "keydown",
    (e) => {
      try {
        const prevG = lastG;
        lastG = 0; // any key in between breaks up "g g"
        if (!on || e.ctrlKey || e.altKey || e.metaKey || busy(e.target)) return;
        const key = keyOf(e);
        let handled = true;
        if (key === "j") move(1);
        else if (key === "k") move(-1);
        else if (key === "G") move(Infinity);
        else if (key === "g") {
          if (Date.now() - prevG < 600) move(-Infinity);
          else lastG = Date.now();
        } else if (key === "/") focusSearch();
        else if (key === "Enter") handled = !e.repeat && play(); // a held Enter would restart the track over and over
        else handled = false;
        if (handled) {
          e.preventDefault();
          e.stopPropagation();
        }
      } catch (err) {
        console.error("[vim-keys]", err);
      }
    },
    true,
  );

  function setOn(value) {
    store.set("on", value);
    on = value;
    if (!on) document.querySelector("[data-solstice-vim]")?.removeAttribute("data-solstice-vim");
  }

  const settings = solstice.settings?.register?.({
    file: "vim-keys.js",
    fields: [
      {
        type: "toggle",
        label: "Use Vim keys",
        help: "j and k move through track rows, Enter plays, gg and G jump to the first and last row, / goes to search. Ignored while you type or a dialog or menu is open.",
        get: () => on,
        set: setOn,
      },
    ],
    hideCommands: ["vim-keys.toggle"],
  });

  solstice.commands.register({
    id: "vim-keys.toggle",
    title: "Vim keys: turn on / off",
    keywords: "keyboard j k navigation",
    run: () => {
      setOn(!on);
      settings?.refresh();
      solstice.ui.toast(on ? "Vim keys on: j/k move, Enter plays, gg/G jump, / searches" : "Vim keys off");
    },
  });
})();
