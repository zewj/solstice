// Sidebar customizer: hide and reorder Your Library's filter chips, and hide top-bar buttons.
//   Palette: "Sidebar customizer: settings" / "Sidebar customizer: turn on|off". Starts off.
(async () => {
  await solstice.ready;
  const NAME = "Sidebar customizer";
  const store = solstice.storage("sidebar-customizer");
  const STYLE_ID = "solstice-sidebar-customizer";
  const toast = (t) => solstice.ui.toast(`${NAME}: ${t}`);

  // Checked live in Spotify 1.3.13. Chips only carry their visible (localized) label, so rules are per language.
  const SEL = {
    chipList: 'nav[aria-label="Main"] [role="listbox"]',
    chip: (label) => `nav[aria-label="Main"] [role="listbox"] > [role="option"]:has([aria-label="${label.replace(/["\\]/g, "\\$&")}"])`,
    navBar: '[data-testid="global-nav-bar"]',
    nav: (id) => `[data-testid="global-nav-bar"] [data-testid="${id}"]`,
  };
  // The top bar's buttons sit in different containers, so they can be hidden but not reordered.
  const NAV = {
    "home-button": "Home",
    "browse-button": "Browse",
    "whats-new-feed-button": "What's New",
    "friend-activity-button": "Friend activity",
  };

  const cfg = () => store.get("cfg", { on: false, chips: [], hiddenNav: [] }); // chips: [{label, hidden}] in display order

  function apply() {
    document.getElementById(STYLE_ID)?.remove();
    const c = cfg();
    if (!c.on) return;
    const rules = c.chips.map(
      (chip, i) => `${SEL.chip(chip.label)}{order:${i};${chip.hidden ? "display:none !important" : ""}}`,
    );
    rules.push(`${SEL.chipList} > [role="option"]{order:100}`); // chips we haven't seen go last, in Spotify's order
    for (const id of c.hiddenNav) rules.push(`${SEL.nav(id)}{display:none !important}`);
    const style = Object.assign(document.createElement("style"), { id: STYLE_ID, textContent: rules.join("\n") });
    document.head.append(style);
  }

  // Saved chips first (keeping their order), then any chip on screen now that we haven't seen.
  function knownChips() {
    const saved = cfg().chips;
    const live = [...document.querySelectorAll(`${SEL.chipList} > [role="option"] [aria-label]`)].map((e) => e.getAttribute("aria-label"));
    return [...saved, ...live.filter((l) => !saved.some((s) => s.label === l)).map((label) => ({ label, hidden: false }))];
  }

  /** Stores, applies and shows a change everywhere. Throws when the storage is full. */
  function save(patch) {
    store.set("cfg", { ...cfg(), ...patch });
    apply();
    register();
    page?.refresh();
  }

  const check = (text, checked) => {
    const l = document.createElement("label");
    l.style.cssText = "display:flex;gap:8px;align-items:center;cursor:pointer";
    const i = Object.assign(document.createElement("input"), { type: "checkbox", checked });
    l.append(i, text);
    return [l, i];
  };

  /** The filter list and top-bar boxes, for the dialog and the Solstice page. `changed` gets { chips, hiddenNav } after every edit. */
  function editor(heading, changed) {
    const { hiddenNav } = cfg();
    const chips = knownChips();
    const h = (t) => Object.assign(document.createElement(heading), { textContent: t });
    const chipHead = h("Your Library filters");
    const navHead = h("Top bar");
    for (const x of [chipHead, navHead]) x.style.cssText = "margin:20px 0 8px;font-size:15px";
    const hint = document.createElement("p");
    hint.style.cssText = "color:var(--text-subdued,#b3b3b3);font-size:13px;margin:0 0 8px";
    hint.textContent = "Untick to hide. Filters that only appear after picking another filter show up here once you've seen them.";

    const list = document.createElement("ul");
    list.style.cssText = "list-style:none;margin:0;padding:0;display:grid;gap:4px";
    const small = (label, aria, onClick) => {
      const b = solstice.ui.button(label, false, onClick);
      b.setAttribute("aria-label", aria);
      b.style.padding = "4px 12px";
      return b;
    };
    const render = (focusLabel, focusDir) => {
      list.replaceChildren(
        ...chips.map((chip, i) => {
          const li = document.createElement("li");
          li.style.cssText = "display:flex;gap:8px;align-items:center";
          const [l, box] = check(chip.label, !chip.hidden);
          l.style.flex = "1";
          box.onchange = () => {
            chip.hidden = !box.checked;
            edited();
          };
          const move = (d) => () => {
            const j = i + d;
            if (j < 0 || j >= chips.length) return;
            [chips[i], chips[j]] = [chips[j], chips[i]];
            render(chip.label, d < 0 ? "up" : "down");
            edited();
          };
          const up = small("Up", `Move ${chip.label} up`, move(-1));
          const down = small("Down", `Move ${chip.label} down`, move(1));
          up.disabled = i === 0;
          down.disabled = i === chips.length - 1;
          for (const b of [up, down]) if (b.disabled) b.style.cssText += ";opacity:.4;cursor:not-allowed";
          li.append(l, up, down);
          if (chip.label === focusLabel) queueMicrotask(() => (focusDir === "up" && !up.disabled ? up : down.disabled ? up : down).focus());
          return li;
        }),
      );
      if (!chips.length) list.append(Object.assign(document.createElement("li"), { textContent: "No filters on screen. Open Your Library and try again." }));
    };
    const navBoxes = Object.entries(NAV).map(([id, text]) => {
      const [l, box] = check(text, !hiddenNav.includes(id));
      l.style.marginTop = "4px";
      box.onchange = () => edited();
      return [id, l, box];
    });
    const value = () => ({ chips, hiddenNav: navBoxes.filter(([, , b]) => !b.checked).map(([id]) => id) });
    const edited = () => changed?.(value());
    render();
    return { els: [chipHead, hint, list, navHead, ...navBoxes.map(([, l]) => l)], value };
  }

  function settings() {
    const body = document.createElement("div");
    const [onL, on] = check("Turned on", cfg().on);
    const { els, value } = editor("h3");
    body.append(onL, ...els);

    solstice.ui.dialog({
      title: "Sidebar customizer",
      body,
      buttons: [
        { label: "Cancel" },
        {
          label: "Save",
          primary: true,
          onClick: (close) => {
            save({ on: on.checked, ...value() });
            redraws.forEach((draw) => draw());
            close();
            toast(on.checked ? "saved and on" : "saved (off)");
          },
        },
      ],
    });
  }

  function register() {
    const on = cfg().on;
    solstice.commands.register({
      id: "sidebar-customizer.toggle",
      title: on ? "Sidebar customizer: turn off" : "Sidebar customizer: turn on",
      keywords: "hide reorder library filters chips nav",
      run() {
        save({ on: !on });
        toast(!on ? "on" : "off");
      },
    });
  }

  solstice.commands.register({ id: "sidebar-customizer.settings", title: "Sidebar customizer: settings", keywords: "hide reorder library filters chips nav", run: settings });
  register();
  apply();

  const redraws = new Set(); // the editors on open Solstice pages, for a dialog saved over them
  const page = solstice.settings?.register?.({
    file: "sidebar-customizer.js",
    fields: [
      {
        type: "toggle",
        label: "Turned on",
        help: "Your choices below only apply while this is on.",
        get: () => cfg().on,
        set: (on) => save({ on }),
      },
    ],
    render(container) {
      const draw = () =>
        container.replaceChildren(
          ...editor("h5", (value) => {
            try {
              save(value);
            } catch (e) {
              toast(`not saved: ${e?.message ?? e}`);
              draw(); // back to what is stored
            }
          }).els,
        );
      draw();
      redraws.add(draw);
      return () => redraws.delete(draw);
    },
    hideCommands: ["sidebar-customizer.toggle", "sidebar-customizer.settings"],
  });
})();
