// The Solstice page: plugins with their actions and settings, themes, shortcuts. It covers Spotify's main area between the
// top bar and the now-playing bar, isn't modal, and gets out of the way when the user goes somewhere in Spotify.
import { categoryOf, CATEGORIES, WORKS_ON_SPOTIFY_PAGE, YOUR_FILES } from "./categories";
import { customCssOn, setCustomCssOn } from "./custom-css";
import { h, type Mounted, mountSection, switchBox } from "./fields";
import { PAGE_CSS } from "./page-css";
import { entry, type Filter, type PluginEntry, visible } from "./plugin-meta";
import { disabled, isRunning, isTheme, pendingReload, problems, rereads, sectionsOf, setEnabled, userFiles } from "./settings";
import { themeList } from "./themes";
import { folderButton, showCustomCss, themesView, type View } from "./themes-view";
import { button, type Command, commandsOf, luminance, onChanged, openPalette, runCommand, toast } from "./ui";

export type Tab = "plugins" | "themes" | "about";
export type Page = { el: HTMLElement; close: () => void };
type Host = { version: string; status: () => string; platform: () => any };

export const NAV_BAR = '[data-testid="global-nav-bar"]';
const PLAYER_BAR = '[data-testid="now-playing-bar"]';
export const NAV_BUTTON = "solstice-nav-plugins";
// Spotify's own buttons whose result shows in the area this page covers. Links and searches are caught by the history listener.
const LEAVES = ["home-button", "browse-button", "control-button-queue", "cover-art-button", "now-playing-view-cinema-button"]
  .map((id) => `[data-testid="${id}"]`).join();
const FOLDER = "%APPDATA%\\solstice\\extensions";

let host: Host;
export const setHost = (value: Host) => void (host = value);

let page: (Page & { show: (tab: Tab) => void }) | null = null;
// Kept while Spotify runs, so the page opens where it was left.
let lastTab: Tab = "plugins";
let lastPlugin = "";

const sources = new Map<string, Promise<string | null>>(); // file text, fetched once per session for its first comment; null = failed
function source(name: string): Promise<string | null> {
  let p = sources.get(name);
  if (!p) {
    p = fetch(`/solstice-ext/${name}`)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .catch((e) => {
        console.warn("[solstice] no description for", name, e);
        sources.delete(name); // try again the next time the page opens
        return null;
      });
    sources.set(name, p);
  }
  return p;
}

export const togglePage = () => (page ? page.close() : void openPage());

/** On one plugin's page, by file name with or without ".js"; an unknown name opens the list. */
export function openPlugin(name: string): Page {
  const file = name.endsWith(".js") ? name : `${name}.js`;
  const known = userFiles().includes(file);
  if (known) lastPlugin = file;
  const p = openPage("plugins");
  if (known) p.el.querySelector<HTMLElement>(".solp-body")!.dataset.view = "detail"; // narrow windows show one or the other
  return p;
}

export function openCustomCss(): Page {
  showCustomCss();
  const p = openPage("themes");
  p.el.querySelector<HTMLElement>(".solp-body")!.dataset.view = "detail";
  p.el.querySelector<HTMLElement>(".solp-code textarea,.solp-code [contenteditable]")?.focus();
  return p;
}

export function openPage(tab: Tab = lastTab): Page {
  if (page) {
    page.show(tab);
    return page;
  }
  if (!document.getElementById("solstice-page-styles")) {
    document.head.append(h("style", { id: "solstice-page-styles", textContent: PAGE_CSS }));
  }
  const opener = document.activeElement as HTMLElement | null;
  const undo: (() => void)[] = [];
  const entries = new Map<string, PluginEntry & { state: "loading" | "ready" | "failed" }>(
    userFiles().filter((n) => !isTheme(n)).map((n) => [n, { ...entry(n), state: "loading" }]),
  );

  const tabs = {} as Record<Tab, HTMLButtonElement>;
  const nav = h("nav", { className: "solp-tabs", "aria-label": "Solstice" });
  for (const [id, label] of [["plugins", "Plugins"], ["themes", "Themes"], ["about", "Shortcuts & about"]] as [Tab, string][]) {
    nav.append((tabs[id] = h("button", { type: "button", textContent: label, onclick: () => show(id) })));
  }
  const body = h("div", { className: "solp-body" });
  const reloadText = h("span", { role: "status" });
  const reload = h("div", { className: "solp-reload" }, reloadText, button("Reload Spotify", true, () => location.reload()));
  const root = h(
    "section",
    { className: "solp", "aria-label": "Solstice", "data-solstice-page": "", tabIndex: -1 },
    h(
      "div",
      { className: "solp-panel" },
      h("header", { className: "solp-head" }, h("h2", { textContent: "Solstice" }), nav, button("Close", false, () => close())),
      body,
      reload, // at the bottom, so the list doesn't move under the pointer when it appears
    ),
  );

  const nothing: View = { changed() {}, described() {}, reread() {}, leave() {} };
  let view = nothing;

  const renderReload = () => {
    const n = pendingReload().length;
    reload.hidden = !n;
    reloadText.textContent = n ? `${n} ${n === 1 ? "change needs" : "changes need"} a reload` : "";
  };

  function flip(name: string, on: boolean, box: HTMLInputElement) {
    try {
      setEnabled(name, on);
    } catch (e) {
      console.error("[solstice] saving switches", e);
      box.checked = !on;
      toast("Couldn't save the switch: Spotify's local storage is full or blocked.", 6000);
    }
  }

  function show(tab: Tab) {
    commitTyping();
    view.leave();
    view = nothing;
    lastTab = tab;
    for (const id of Object.keys(tabs) as Tab[]) id === tab ? tabs[id].setAttribute("aria-current", "page") : tabs[id].removeAttribute("aria-current");
    body.replaceChildren();
    delete body.dataset.view;
    try {
      view = tab === "plugins" ? pluginsView() : tab === "themes" ? themesView({ body, check }) : aboutView();
    } catch (e: any) {
      console.error("[solstice] page", e);
      delete body.dataset.view;
      body.replaceChildren(h("p", { className: "solp-wide solp-error", textContent: `This tab couldn't be shown: ${e?.message ?? e}` }));
    }
  }

  /** A text field saves on blur, and removing a focused field from the page doesn't reliably count as one. */
  function commitTyping() {
    const el = document.activeElement as HTMLElement | null;
    if (el && el !== root && root.contains(el) && el.matches("input,textarea,select")) el.blur();
  }

  // ---------------------------------------------------------------- Plugins

  function pluginsView(): View {
    const names = userFiles().filter((n) => !isTheme(n));
    if (!names.length) {
      body.append(
        h("div", { className: "solp-wide" }, h("div", { className: "solp-empty" },
          h("p", { textContent: "No plugins installed." }),
          h("p", { className: "solp-sub", textContent: `Put .js files in ${FOLDER}, then quit Spotify from its tray icon and open it again.` }))),
      );
      return nothing;
    }

    const search = h("input", { type: "search", oninput: () => render() });
    const filter = h("select", { onchange: () => render() },
      ...[["all", "All"], ["on", "On"], ["off", "Off"]].map(([value, textContent]) => h("option", { value, textContent })));
    const count = h("p", { className: "solp-sub", role: "status" });
    const empty = h("div", { className: "solp-empty" }, h("p", { textContent: "" }), button("Show all plugins", false, () => {
      search.value = "";
      filter.value = "all";
      render();
      search.focus();
    }));
    const [folder, folderWhy] = folderButton("plugins");
    const list = h("div", { className: "solp-list solp-scroll" });
    const detail = h("div", { className: "solp-detail solp-scroll", role: "region", "aria-label": "Selected plugin" });
    body.append(
      h("div", { className: "solp-left" },
        h("div", { className: "solp-find" }, h("label", {}, "Search plugins and actions", search), h("label", {}, "Show", filter),
          h("div", { className: "solp-count" }, count, folder), folderWhy),
        list),
      detail,
    );
    body.dataset.view = "list";
    const narrow = () => getComputedStyle(detail).display === "none" || getComputedStyle(list.parentElement!).display === "none";

    type Row = { el: HTMLLIElement; pick: HTMLButtonElement; box: HTMLInputElement; title: HTMLElement; sub: HTMLElement };
    const rows = new Map<string, Row>();
    const groups: { el: HTMLElement; names: string[]; share: HTMLElement; tally: HTMLElement }[] = [];
    const byTitle = (a: string, b: string) => entries.get(a)!.title.localeCompare(entries.get(b)!.title);
    for (const group of [...CATEGORIES.map(([g]) => g), YOUR_FILES]) {
      const members = names.filter((n) => categoryOf(n) === group).sort(byTitle);
      if (!members.length) continue;
      const ul = h("ul");
      for (const name of members) {
        const title = h("strong");
        const sub = h("span", { className: "solp-sub" });
        const pick = h("button", { type: "button", className: "solp-pick", tabIndex: -1, onclick: () => open(name) }, title, sub);
        const sw = switchBox(true, name, (on, box) => flip(name, on, box));
        const box = sw.querySelector("input")!;
        box.tabIndex = -1;
        const el = h("li", { className: "solp-row" }, pick, sw);
        ul.append(el);
        rows.set(name, { el, pick, box, title, sub });
      }
      const share = h("span", { className: "solp-day", "aria-hidden": "true" });
      const tally = h("span", { className: "solp-sub" });
      const el = h("section", {}, h("div", { className: "solp-group" }, h("div", {}, h("h3", { textContent: group }), tally), share), ul);
      list.append(el);
      groups.push({ el, names: members, share, tally });
    }
    list.append(empty);
    const order = groups.flatMap((g) => g.names);
    const shown = () => order.filter((n) => !rows.get(n)!.el.hidden);

    function describe(name: string) {
      const e = entries.get(name)!;
      const row = rows.get(name)!;
      row.title.textContent = e.title;
      row.box.setAttribute("aria-label", e.title);
      row.sub.textContent = problems.has(name) ? "Reported an error" : describeText(e);
      row.sub.classList.toggle("solp-error", problems.has(name));
    }

    /** `keepRows`: a switch was flipped. Hiding its row under an On/Off filter would drop focus and the way to undo. */
    function render(keepRows = false) {
      const off = disabled();
      for (const name of order) {
        const row = rows.get(name)!;
        row.box.checked = !off.has(name);
        if (!keepRows) {
          row.el.hidden = !visible(entries.get(name)!, search.value, filter.value as Filter, off, commandsOf(name).map((c) => c.title));
        }
      }
      for (const g of groups) {
        const on = g.names.filter((n) => !off.has(n)).length;
        g.el.hidden = g.names.every((n) => rows.get(n)!.el.hidden);
        g.tally.textContent = `${on} of ${g.names.length} on`;
        g.share.style.setProperty("--share", `${(100 * on) / g.names.length}%`);
      }
      const n = shown().length;
      const on = order.filter((x) => !off.has(x)).length;
      const text = n === order.length ? `${n} ${n === 1 ? "plugin" : "plugins"}, ${on} on` : `${n} of ${order.length} shown`;
      if (count.textContent !== text) count.textContent = text; // a live region: rewriting it can announce it again
      empty.hidden = n > 0;
      empty.firstElementChild!.textContent = search.value.trim()
        ? `Nothing matches “${search.value.trim()}”${filter.value === "all" ? "" : ` among plugins that are ${filter.value}`}.`
        : `No plugins are ${filter.value}.`;
      rove();
    }

    /** One row at a time is in the Tab order; the arrow keys move between rows. */
    function rove(name = shown().includes(lastPlugin) ? lastPlugin : shown()[0]) {
      for (const [n, row] of rows) row.pick.tabIndex = row.box.tabIndex = n === name ? 0 : -1;
    }
    list.addEventListener("focusin", (e) => {
      const hit = order.find((n) => rows.get(n)!.el.contains(e.target as Node));
      if (hit) rove(hit);
    });
    list.addEventListener("keydown", (e) => {
      const all = shown();
      const at = all.findIndex((n) => rows.get(n)!.el.contains(e.target as Node));
      const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[e.key];
      if (at < 0 || to === undefined) return;
      e.preventDefault();
      const next = all[Math.max(0, Math.min(to, all.length - 1))];
      const row = rows.get(next)!;
      ((e.target as HTMLElement).matches("input") ? row.box : row.pick).focus();
      if (!narrow()) select(next);
    });
    search.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowDown" || !shown().length) return;
      e.preventDefault();
      rove(shown()[0]);
      rows.get(shown()[0])!.pick.focus();
    });

    let current: ReturnType<typeof pluginDetail> | undefined;
    function select(name: string) {
      if (current?.name === name) return;
      commitTyping();
      current?.leave();
      if (rows.has(lastPlugin)) {
        delete rows.get(lastPlugin)!.el.dataset.current;
        rows.get(lastPlugin)!.pick.removeAttribute("aria-current");
      }
      lastPlugin = name;
      rows.get(name)!.el.dataset.current = "";
      rows.get(name)!.pick.setAttribute("aria-current", "true");
      detail.replaceChildren();
      detail.scrollTop = 0;
      current = pluginDetail(name, detail, () => {
        body.dataset.view = "list";
        rows.get(name)!.pick.focus();
      });
    }
    function open(name: string) {
      const wasNarrow = narrow();
      select(name);
      body.dataset.view = "detail";
      if (wasNarrow) detail.querySelector<HTMLElement>("h3")!.focus();
    }

    order.forEach(describe);
    render();
    if (order.length) select(rows.has(lastPlugin) ? lastPlugin : order[0]);
    queueMicrotask(() => rows.get(lastPlugin)?.el.scrollIntoView({ block: "center" }));
    for (const n of order) load(n);
    return {
      changed() {
        order.forEach(describe);
        render(true);
        current!.changed();
      },
      described(name) {
        if (!rows.has(name)) return;
        describe(name);
        if (search.value) render();
        if (current?.name === name) current.described();
      },
      reread: (file) => file === current?.name && current.reread(),
      leave: () => current?.leave(),
    };
  }

  function describeText(e: { state: string; description: string }) {
    if (e.state === "loading") return "Reading description…";
    return e.state === "failed" ? "The description couldn't be read." : e.description.charAt(0).toUpperCase() + e.description.slice(1) || "No description in the file.";
  }

  function load(name: string) {
    source(name).then((src) => {
      entries.set(name, { ...entry(name, src ?? ""), state: src === null ? "failed" : "ready" });
      if (page) view.described(name);
    });
  }

  function pluginDetail(name: string, into: HTMLElement, back: () => void) {
    const title = h("h3", { tabIndex: -1 });
    const stateText = h("span", { "aria-hidden": "true" });
    const sw = switchBox(true, name, (on, box) => flip(name, on, box));
    const box = sw.querySelector("input")!;
    const desc = h("p", { className: "solp-desc" });
    const note = h("p", { className: "solp-note solp-sub" });
    const error = h("p", { className: "solp-note solp-error" });
    const actionsHead = h("h4", { textContent: "Actions" });
    const actions = h("div", { className: "solp-actions" });
    const settingsHead = h("h4", { textContent: "Settings" });
    const settings = h("div");
    const backButton = button("Back to all plugins", false, back);
    backButton.classList.add("solp-back");
    backButton.style.removeProperty("display");
    into.append(
      backButton, h("div", { className: "solp-title" }, title, h("div", { className: "solp-state" }, stateText, sw)), desc, error, note, actionsHead, actions, settingsHead, settings,
      h("p", { className: "solp-file solp-sub", textContent: `File: ${name}` }),
    );

    const described = () => {
      const e = entries.get(name)!;
      title.textContent = e.title;
      box.setAttribute("aria-label", e.title);
      desc.textContent = describeText(e);
      drawActions(true);
    };

    let drawn: Command[] = [];
    let hidden = "";
    function drawActions(force = false) {
      const skip = new Set(sectionsOf(name).flatMap((s) => s.hideCommands ?? []));
      const cmds = commandsOf(name).filter((c) => !skip.has(c.id));
      const key = [...skip].join();
      if (!force && key === hidden && cmds.length === drawn.length && cmds.every((c, i) => c === drawn[i])) return;
      const focused = drawn[[...actions.children].indexOf(document.activeElement!)]?.id;
      drawn = cmds;
      hidden = key;
      const prefix = `${entries.get(name)!.title}: `.toLowerCase();
      actions.replaceChildren(
        ...cmds.map((c) => {
          // "Alarm clock: stop" is just "Stop" under the heading "Alarm clock".
          const rest = c.title.toLowerCase().startsWith(prefix) ? c.title.slice(prefix.length) : c.title;
          return button(rest.charAt(0).toUpperCase() + rest.slice(1), false, () => run(c));
        }),
      );
      actionsHead.hidden = !cmds.length;
      if (focused) ((actions.children[cmds.findIndex((c) => c.id === focused)] ?? title) as HTMLElement).focus();
    }
    async function run(c: Command) {
      if (WORKS_ON_SPOTIFY_PAGE.has(name)) close();
      await runCommand(c);
      reread();
      onAnyChange(); // the action may have flipped switches (Profile switcher)
    }

    let mounted: Mounted[] = [];
    let drawnSections: unknown[] = [];
    const reread = () => mounted.forEach((m) => m.refresh());
    const unmount = () => mounted.splice(0).forEach((m) => m.cleanup());
    function drawSettings() {
      const now = sectionsOf(name);
      settingsHead.hidden = !now.length;
      if (now.length === drawnSections.length && now.every((s, i) => s === drawnSections[i])) return;
      // Registered again while the user is in one of the controls: put them back in the same one, with what they had typed.
      const controls = () => [...settings.querySelectorAll<HTMLInputElement>("input,select,textarea,button")];
      const at = controls().indexOf(document.activeElement as HTMLInputElement);
      const typed = at >= 0 && controls()[at].matches("input:not([type=checkbox]),textarea") ? controls()[at].value : null;
      unmount();
      drawnSections = now;
      mounted = now.map((s) => mountSection(s, reread));
      settings.replaceChildren(...mounted.map((m) => m.el));
      if (at < 0) return;
      // The new control is off until its first read is done.
      const restore = (tries: number) => {
        const el = controls()[at];
        if (!el || (document.activeElement !== document.body && document.activeElement !== root)) return;
        if (el.disabled && tries) return void setTimeout(restore, 20, tries - 1);
        el.focus();
        if (typed !== null) el.value = typed;
      };
      restore(50);
    }

    function changed() {
      const on = !disabled().has(name);
      const running = isRunning(name);
      box.checked = on;
      stateText.textContent = on ? "On" : "Off";
      drawActions();
      drawSettings();
      error.hidden = !problems.has(name);
      error.textContent = `This plugin reported an error: ${problems.get(name)}`;
      const nothing = !drawn.length && !drawnSections.length;
      note.textContent =
        on && !running ? "Starts after Spotify reloads. Its actions and settings show up here then."
        : !on && running ? "Still running until Spotify reloads."
        : !on ? "Off. Its actions and settings show up here when it is running."
        : !nothing || problems.has(name) ? ""
        : host.status() !== "running" ? `Solstice ${host.status()}, so this plugin has nothing to show yet.`
        : "Works by itself: it has no actions or settings.";
      note.hidden = !note.textContent;
    }

    described();
    changed();
    return { name, described, changed, reread, leave: unmount };
  }

  // ---------------------------------------------------------------- Shortcuts & about

  function aboutView(): View {
    const keys = (pairs: [string, string][]) =>
      h("dl", { className: "solp-keys" }, ...pairs.flatMap(([k, what]) => [h("dt", { textContent: k }), h("dd", { textContent: what })]));
    const plugins = userFiles().filter((n) => !isTheme(n)).length;
    const themes = themeList().length;
    const version = h("dd");
    const about = keys([["Loader", ""], ["Installed", `${plugins} plugins, ${themes} ${themes === 1 ? "theme" : "themes"}`], ["Your files", FOLDER]]);
    about.querySelector("dd")!.replaceWith(version);
    body.append(
      h("div", { className: "solp-wide solp-scroll" },
        h("h3", { textContent: "In Spotify" }),
        keys([
          ["Alt+Shift+O", "Open or close this page"],
          ["Alt+Shift+K", "Command palette: find any action by typing, also \"Custom CSS: turn off\""],
          ["Alt+Shift+F5", "Reload Spotify"],
          ["Up, Down, Home, End", "Move through the plugin list"],
          ["Esc", "Close this page"],
        ]),
        h("h3", { textContent: "From any app" }),
        h("p", { className: "solp-sub", textContent: "Play, pause and skip hotkeys are listed in %APPDATA%\\solstice\\hotkeys.txt. They work after solstice install." }),
        h("h3", { textContent: "About" }),
        about,
        h("div", { className: "solp-actions solp-note" },
          button("Open the command palette", false, openPalette), button("Reload Spotify", false, () => location.reload()))),
    );
    const changed = () => {
      const text = `${host.version}, ${host.status()}`;
      if (version.textContent !== text) version.textContent = text;
    };
    changed();
    return { changed, described() {}, reread() {}, leave() {} };
  }

  // ---------------------------------------------------------------- Page frame

  const sizes = new ResizeObserver(() => place());
  const siblings = new MutationObserver(() => place()); // React can replace what the page covers
  let retry: ReturnType<typeof setTimeout> | undefined;
  const watched = new Set<Element>();
  /** Fit between Spotify's bars. React can replace them, so they are looked up each time. */
  function place() {
    const bars = [document.querySelector(NAV_BAR), document.querySelector(PLAYER_BAR)];
    for (const bar of bars) {
      if (!bar || watched.has(bar)) continue;
      watched.add(bar);
      sizes.observe(bar);
    }
    const [top, bottom] = bars.map((b) => b?.getBoundingClientRect());
    const fits = !!top?.height && !!bottom?.height && bottom.top - top.bottom > 200;
    root.style.top = fits ? `${top!.bottom}px` : "0";
    root.style.bottom = fits ? `${innerHeight - bottom!.top}px` : "0";
    root.style.paddingTop = fits ? "0" : "40px"; // clear of the window's own buttons
    root.style.zIndex = fits ? "" : "9998"; // no bars found: cover the window, still below tooltips and toasts
    cover(fits ? bars as Element[] : null);
    clearTimeout(retry);
    if (!fits && page?.el === root) retry = setTimeout(place, 250); // a bar being replaced is gone for a moment
  }
  /** What the page hides must not take keyboard focus: everything beside the two bars, up to where their branches meet. */
  const covered = new Set<Element>();
  function cover(bars: Element[] | null) {
    let hide: Element[] = [];
    if (bars) {
      let shared: Element | null = bars[0];
      while (shared && !shared.contains(bars[1])) shared = shared.parentElement;
      if (shared && shared !== document.documentElement && shared !== document.body) {
        hide = [...shared.children].filter((c) => !bars.some((b) => c.contains(b)));
        siblings.observe(shared, { childList: true });
      }
    } else {
      const main = document.getElementById("main");
      if (main) hide = [main];
    }
    for (const el of covered) if (!hide.includes(el)) el.removeAttribute("inert"), covered.delete(el);
    for (const el of hide) if (!el.hasAttribute("inert")) el.setAttribute("inert", ""), covered.add(el);
  }

  /** Colors come from the user's CSS. When text can't be read on them, the page falls back to its own. */
  function legible() {
    const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    root.classList.remove("solp-plain");
    const back = luminance(getComputedStyle(root.querySelector(".solp-panel")!).backgroundColor);
    const sub = tabs.about.hasAttribute("aria-current") ? tabs.plugins : tabs.about;
    const readable = contrast(back, luminance(getComputedStyle(root).color)) >= 4.5 && contrast(back, luminance(getComputedStyle(sub).color)) >= 3;
    root.classList.toggle("solp-plain", !readable);
    root.style.colorScheme = readable && back > 0.18 ? "light" : "dark"; // for what the browser draws: time picker, arrows
  }

  const seen = () => {
    const r = root.getBoundingClientRect();
    return (root as any).checkVisibility({ opacityProperty: true, visibilityProperty: true }) && r.width > 200 && r.height > 100 &&
      r.left < innerWidth - 100 && r.right > 100 && r.top < innerHeight - 50 && r.bottom > 50;
  };
  /** After styles changed. CSS that hides the page would leave no way to undo it, so the one that does is switched off. */
  function check() {
    if (page?.el !== root) return;
    if (!seen()) {
      const focus = document.activeElement as HTMLElement | null;
      const off = disabled();
      const suspects: [string, (on: boolean) => void][] = customCssOn() ? [["Custom CSS", setCustomCssOn]] : [];
      for (const t of themeList().reverse()) if (!off.has(t.name)) suspects.push([t.name, (on) => setEnabled(t.name, on)]);
      for (const [name, set] of suspects) {
        try {
          set(false);
          if (!seen()) {
            set(true);
            continue;
          }
        } catch (e) {
          console.error("[solstice] switching off", name, e); // storage full; Custom CSS is off all the same
          if (!seen()) continue;
        }
        toast(`${name} hid this page, so it was switched off. Its text is still there.`, 8000);
        break;
      }
      if (focus && root.contains(focus)) focus.focus();
    }
    legible();
  }

  let queued = false;
  const onAnyChange = () => {
    if (queued) return; // dozens of plugins register at startup
    queued = true;
    queueMicrotask(() => {
      queued = false;
      if (page?.el !== root) return;
      renderReload();
      follow();
      try {
        view.changed();
      } catch (e) {
        console.error("[solstice] page", e);
      }
      check();
    });
  };
  const listen = (target: EventTarget, type: string, fn: (e: any) => void, capture = false) => {
    target.addEventListener(type, fn, capture);
    undo.push(() => target.removeEventListener(type, fn, capture));
  };

  root.addEventListener("keydown", (e) => {
    const field = e.target as HTMLInputElement;
    // In the code editor Esc closes its own popups, and lets the next Tab out.
    if (e.key !== "Escape" || e.isComposing || e.defaultPrevented || field.closest(".solp-code")) return;
    e.preventDefault();
    if (field.type === "search" && field.value) {
      field.value = "";
      field.dispatchEvent(new Event("input"));
    } else close();
  });
  // Spotify listens on the document: Space would also toggle playback, letters and Ctrl+arrows would run its shortcuts.
  // From a text only Solstice's own hotkeys pass; from buttons all Ctrl and Alt combinations do.
  for (const type of ["keydown", "keypress", "keyup"]) {
    root.addEventListener(type, (e) => {
      const k = e as KeyboardEvent;
      const typing = (k.target as Element).closest("input:not([type=checkbox]),select,textarea,.solp-code,[contenteditable]");
      const ours = k.altKey && k.shiftKey && !k.ctrlKey && ["KeyK", "KeyO", "F5"].includes(k.code);
      if (typing ? !ours : !k.altKey && !k.ctrlKey && !k.metaKey) k.stopPropagation();
    });
  }
  listen(document, "keydown", (e: KeyboardEvent) => {
    if (e.key === "Escape" && document.activeElement === document.body && !document.querySelector("dialog[open]")) close();
  });
  listen(document, "click", (e: MouseEvent) => {
    if ((e.target as Element).closest?.(LEAVES)) close();
  }, true);
  listen(window, "resize", place);
  undo.push(onChanged(onAnyChange));
  const reread = (file: string) => view.reread(file);
  rereads.add(reread);
  undo.push(() => rereads.delete(reread));
  let following = false;
  /** Close when the user goes somewhere. Tried again on changes: Spotify's platform can come up after the page. */
  function follow() {
    if (following) return;
    try {
      const history = host.platform()?.getHistory?.();
      if (typeof history?.listen !== "function") return;
      following = true;
      const from = history.location?.pathname;
      const stop = history.listen(() => {
        if (history.location?.pathname !== from) close();
      });
      if (typeof stop === "function") undo.push(stop);
    } catch (e) {
      console.warn("[solstice] can't follow Spotify's navigation", e);
    }
  }

  function close() {
    if (page?.el !== root) return;
    const hadFocus = root.contains(document.activeElement);
    commitTyping();
    page = null;
    try {
      view.leave();
    } catch (e) {
      console.error("[solstice] page", e);
    }
    undo.forEach((fn) => fn());
    sizes.disconnect();
    siblings.disconnect();
    clearTimeout(retry);
    for (const el of covered) el.removeAttribute("inert");
    root.remove();
    const button = document.getElementById(NAV_BUTTON);
    button?.setAttribute("aria-expanded", "false");
    // Focus goes back only if it was here: someone who clicked into Spotify's search keeps their place.
    if (hadFocus) (opener?.isConnected && opener !== document.body ? opener : button)?.focus();
    root.dispatchEvent(new Event("close"));
  }

  document.body.append(root);
  page = { el: root, close, show };
  document.getElementById(NAV_BUTTON)?.setAttribute("aria-expanded", "true");
  document.getElementById("solstice-banner")?.remove(); // it would lie over the reload bar
  place();
  renderReload();
  follow();
  show(tab);
  check();
  (root.querySelector<HTMLElement>("input[type=search]") ?? tabs[tab]).focus();
  return page;
}
