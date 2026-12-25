// The Plugins view: every installed theme and extension with its description and an on/off switch,
// opened from a button in Spotify's top bar, the palette or the settings dialog.
import { entry, type Filter, type PluginEntry, visible } from "./plugin-meta";
import { DISABLED_KEY, disabled } from "./settings";
import { dialog, toast } from "./ui";

const sources = new Map<string, Promise<string>>(); // file text, fetched once per session for its first comment

function source(name: string): Promise<string> {
  let p = sources.get(name);
  if (!p) {
    p = fetch(`/solstice-ext/${name}`)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .catch((e) => {
        console.warn("[solstice] no description for", name, e);
        sources.delete(name); // try again the next time the view opens
        return "";
      });
    sources.set(name, p);
  }
  return p;
}

const subdued = "color:var(--text-subdued,#b3b3b3)";
const field =
  "padding:8px 12px;border-radius:6px;border:1px solid var(--essential-subdued,#7c7c7c);" +
  "background:var(--background-base,#121212);color:inherit;font:inherit";

export function openPlugins(): ReturnType<typeof dialog> | undefined {
  if (document.querySelector("dialog.sol[open]")) return; // never stack on another Solstice dialog
  const files = window.solsticeFiles ?? [];
  const entries: PluginEntry[] = files.map((n) => entry(n));
  const body = document.createElement("div");

  const controls = document.createElement("div");
  controls.style.cssText = "display:flex;gap:8px;margin-bottom:12px";
  const search = Object.assign(document.createElement("input"), { type: "search", placeholder: "Search plugins" });
  search.setAttribute("aria-label", "Search plugins");
  search.style.cssText = `${field};flex:1`;
  const filter = document.createElement("select");
  filter.setAttribute("aria-label", "Show");
  filter.style.cssText = field;
  for (const [value, label] of [["all", "All"], ["on", "Loaded"], ["off", "Not loaded"], ["extension", "Extensions"], ["theme", "Themes"]]) {
    filter.append(Object.assign(document.createElement("option"), { value, textContent: label }));
  }
  controls.append(search, filter);

  const count = document.createElement("p");
  count.setAttribute("role", "status");
  count.style.cssText = `margin:0 0 8px;font-size:13px;${subdued}`;

  const list = document.createElement("ul");
  list.style.cssText = "list-style:none;margin:0;padding:0;display:grid;gap:2px";
  const empty = Object.assign(document.createElement("p"), {
    textContent: files.length ? "No plugins match." : "No plugins installed. Put .js or .css files in %APPDATA%\\solstice\\extensions.",
  });
  empty.style.cssText = `margin:16px 0;${subdued}`;

  const hint = document.createElement("p");
  hint.textContent = "Switches apply after Reload. New or edited files need a full Spotify restart (tray icon, Quit).";
  hint.style.cssText = `margin:12px 0 0;font-size:13px;${subdued}`;

  const rows = new Map<string, { li: HTMLLIElement; title: HTMLElement; desc: HTMLElement }>();
  for (const e of entries) {
    const li = document.createElement("li");
    const row = document.createElement("label");
    row.style.cssText = "display:flex;align-items:flex-start;gap:12px;padding:10px 8px;border-radius:6px;cursor:pointer";
    row.onmouseenter = () => (row.style.background = "var(--background-tinted-highlight,#ffffff12)");
    row.onmouseleave = () => (row.style.background = "");
    const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: !disabled().has(e.name) });
    box.style.cssText = "flex:none;width:18px;height:18px;margin:2px 0 0;accent-color:var(--essential-bright-accent,#1ed760)";
    box.onchange = () => {
      const now = disabled();
      box.checked ? now.delete(e.name) : now.add(e.name);
      try {
        localStorage.setItem(DISABLED_KEY, JSON.stringify([...now]));
      } catch (err) {
        console.error("[solstice] saving switches", err); // storage full
        box.checked = !box.checked;
        toast("Couldn't save the change: Spotify's local storage is full or blocked.");
        return;
      }
      hint.textContent = "Reload Spotify to apply your changes.";
      render(e.name); // keep this row: hiding it under a Loaded filter would drop focus and the way to undo
    };
    const text = document.createElement("span");
    text.style.cssText = "display:grid;gap:2px;min-width:0";
    const head = document.createElement("span");
    const title = Object.assign(document.createElement("strong"), { textContent: e.title });
    const tag = Object.assign(document.createElement("span"), { textContent: `  ${e.kind} · ${e.name}` });
    tag.style.cssText = `font-size:12px;${subdued}`;
    head.append(title, tag);
    const desc = document.createElement("span");
    desc.style.cssText = `font-size:13px;${subdued}`;
    text.append(head, desc);
    row.append(box, text);
    li.append(row);
    list.append(li);
    rows.set(e.name, { li, title, desc });
  }

  function render(keep?: string) {
    const off = disabled();
    let shown = 0;
    for (const e of entries) {
      const ok = e.name === keep || visible(e, search.value, filter.value as Filter, off);
      rows.get(e.name)!.li.hidden = !ok;
      if (ok) shown++;
    }
    const loaded = files.filter((n) => !off.has(n)).length;
    const text = `${files.length} installed, ${loaded} loaded${shown === files.length ? "" : `, ${shown} shown`}`;
    if (count.textContent !== text) count.textContent = text; // a live region: rewriting it can announce it again
    empty.hidden = shown > 0;
  }
  search.oninput = () => render();
  filter.onchange = () => render();
  render();

  // Descriptions arrive after open; the list is usable meanwhile.
  entries.forEach((e, i) =>
    source(e.name).then((src) => {
      const full = (entries[i] = entry(e.name, src));
      const row = rows.get(e.name)!;
      row.title.textContent = full.title;
      row.desc.textContent = full.description;
      if (search.value) render(); // only a search looks at descriptions
    }),
  );

  body.append(controls, count, list, empty, hint);
  const d = dialog({
    title: "Plugins",
    body,
    width: "min(760px,94vw)",
    buttons: [
      { label: "Reload Spotify", onClick: () => location.reload() },
      { label: "Close", primary: true },
    ],
  });
  search.focus(); // typing filters right away; Esc still closes
  return d;
}

const NAV_ID = "solstice-nav-plugins";
const ICON =
  '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="currentColor"><path d="M10 2a3 3 0 0 1 3 3v1h4a1 1 0 0 1 1 1v4h1a3 3 0 1 1 0 6h-1v4a1 1 0 0 1-1 1h-4v-1a2 2 0 1 0-4 0v1H5a1 1 0 0 1-1-1v-4h1a2 2 0 1 0 0-4H4V7a1 1 0 0 1 1-1h2V5a3 3 0 0 1 3-3z"/></svg>';

/** A Plugins button in Spotify's top bar, next to Home. React re-renders the bar, so it's put back when it goes. */
export function mountNavButton(): void {
  const btn = document.createElement("button");
  btn.id = NAV_ID;
  btn.type = "button";
  btn.className = "sol-btn";
  btn.title = "Solstice plugins";
  btn.setAttribute("aria-label", "Solstice plugins");
  btn.innerHTML = ICON;
  btn.style.cssText =
    "flex:none;width:48px;height:48px;margin:0 8px;border:0;border-radius:50%;display:grid;place-items:center;cursor:pointer;" +
    "background:var(--background-elevated-base,#1f1f1f);color:var(--text-subdued,#b3b3b3);-webkit-app-region:no-drag";
  btn.onclick = () => openPlugins();

  let queued = false;
  const place = () => {
    queued = false;
    if (btn.isConnected) return;
    const bar = document.querySelector('[data-testid="global-nav-bar"]');
    if (!bar) return;
    const home = bar.querySelector('[data-testid="home-button"]');
    // Next to Home when it's a direct child of a row; otherwise at the end of the bar.
    if (home?.parentElement) home.after(btn);
    else bar.append(btn);
  };
  new MutationObserver(() => {
    if (!queued && !btn.isConnected) {
      queued = true;
      requestAnimationFrame(place);
    }
  }).observe(document.body, { childList: true, subtree: true });
  place();
}
