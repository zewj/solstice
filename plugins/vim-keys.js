// Vim keys: j/k move through track rows, Enter plays, g g / G jump to first / last, / focuses search.
//   "Vim keys: turn on / off"   (off by default, because it takes over bare letter keys)
// Keys are ignored while you type in a text field or a dialog is open.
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
    if (!row || !row.contains(document.activeElement)) return false;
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

  const typing = (t) => t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

  document.addEventListener(
    "keydown",
    (e) => {
      try {
        if (!on || e.ctrlKey || e.altKey || e.metaKey || typing(e.target) || document.querySelector("dialog[open]")) return;
        let handled = true;
        if (e.key === "j") move(1);
        else if (e.key === "k") move(-1);
        else if (e.key === "G") move(Infinity);
        else if (e.key === "g") {
          if (Date.now() - lastG < 600) move(-Infinity), (lastG = 0);
          else lastG = Date.now();
        } else if (e.key === "/") focusSearch();
        else if (e.key === "Enter") handled = play();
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

  solstice.commands.register({
    id: "vim-keys.toggle",
    title: "Vim keys: turn on / off",
    keywords: "keyboard j k navigation",
    run: () => {
      on = !on;
      store.set("on", on);
      if (!on) document.querySelector("[data-solstice-vim]")?.removeAttribute("data-solstice-vim");
      solstice.ui.toast(on ? "Vim keys on: j/k move, Enter plays, gg/G jump, / searches" : "Vim keys off");
    },
  });
})();
