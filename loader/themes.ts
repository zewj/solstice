// Theme files: each has one element in the page, in load order. The bundled version is a <link>; once the watcher sends the
// text from disk, or the user edits it, it becomes a <style> in the same place.
import { bridge, BridgeError } from "./bridge";
import { disabled, isTheme, userFiles } from "./settings";
import { changed } from "./ui";

type Stamp = string | number | null; // the watcher's "modified", sent back unchanged; null = not on disk
type Item = { name: string; css: string; modified: Stamp };
export type Theme = {
  name: string;
  el: HTMLElement;
  /** Text in use, with the user's edits. null = still only the bundled file, not read yet. */
  css: string | null;
  /** The version in the spa, once read: while it is in use the <link> stays. */
  bundled?: string;
  /** Text last seen on disk, and its stamp. null = the watcher hasn't told. */
  disk: string | null;
  modified: Stamp;
  saving?: boolean;
  /** Why the last save failed. */
  error?: string;
  /** The file changed (css) or went away (null) while there were unsaved edits. The user has to choose. */
  conflict?: { css: string | null; modified: Stamp };
  /** Why the text couldn't be read. */
  failed?: string;
};

const themes = new Map<string, Theme>();
export const theme = (name: string) => themes.get(name);
/** Same order as the patcher: by file name, so what wins doesn't depend on where the text came from. */
export const themeList = (): Theme[] => [...themes.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
export const unsaved = (t: Theme) => t.disk !== null && t.css !== t.disk;

const DRAFTS = "solstice.themes.drafts";
type Drafts = Record<string, { css: string; modified: Stamp }>;
function drafts(): Drafts {
  try {
    return JSON.parse(localStorage.getItem(DRAFTS) || "{}") ?? {};
  } catch {
    return {};
  }
}
/** Edits that didn't reach the disk survive a reload. */
function keepDrafts() {
  const all = drafts();
  for (const t of themes.values()) {
    if (unsaved(t)) all[t.name] = { css: t.css!, modified: t.modified };
    else if (t.disk !== null) delete all[t.name];
  }
  try {
    Object.keys(all).length ? localStorage.setItem(DRAFTS, JSON.stringify(all)) : localStorage.removeItem(DRAFTS);
  } catch (e) {
    console.error("[solstice] theme drafts", e); // storage full: the text is still in the editor
  }
}

export function loadThemes(failed: (name: string) => void) {
  const off = disabled();
  for (const name of userFiles().filter(isTheme)) {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = `/solstice-ext/${name}`;
    // A switched-off theme is in place but never fetched, so switching it on later keeps the load order.
    link.disabled = off.has(name);
    link.onerror = () => failed(name);
    link.onload = changed;
    themes.set(name, { name, el: link, css: null, disk: null, modified: null });
    document.body.appendChild(link); // after Spotify's own CSS (head + lazy chunks), so themes win
  }
  window.addEventListener("pagehide", keepDrafts);
}

export function applyTheme(t: Theme, on = !disabled().has(t.name)) {
  if (t.el instanceof HTMLLinkElement) {
    if (t.css === null || t.css === t.bundled) return void (t.el.disabled = !on);
    const style = document.createElement("style");
    t.el.after(style);
    style.textContent = on ? t.css : "";
    t.el.remove();
    t.el = style;
  }
  const text = on ? t.css : "";
  if (t.el.textContent !== text) t.el.textContent = text;
}

function add(name: string): Theme {
  const el = document.createElement("style");
  const all = themeList();
  const next = all.find((t) => t.name > name);
  if (next) next.el.before(el);
  else if (all.length) all.at(-1)!.el.after(el);
  else document.body.append(el);
  const t: Theme = { name, el, css: "", disk: null, modified: null };
  themes.set(name, t);
  return t;
}
function drop(t: Theme) {
  t.el.remove();
  themes.delete(t.name);
}

/** The bundled text, for when the watcher isn't there. */
export async function readTheme(t: Theme): Promise<void> {
  if (t.css !== null) return;
  try {
    const r = await fetch(`/solstice-ext/${t.name}`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const text = await r.text();
    if (t.css !== null) return; // the watcher was faster
    t.css = t.bundled = text;
    t.failed = undefined;
    applyTheme(t);
  } catch (e: any) {
    t.failed = `The file couldn't be read: ${e.message}`;
  }
  changed();
}

let problem = "";
/** Why the last contact with the watcher failed; "" = it answered. */
export const watcherProblem = () => problem;
let saves = 0; // a list asked for before a save must not undo it
let running: Promise<void> | null = null;
let again = false;

/** Take over what is on disk. Unsaved edits are never replaced. */
export function refreshThemes(): Promise<void> {
  again = !!running;
  return (running ??= refresh().finally(() => {
    running = null;
    if (again) void refreshThemes(); // something changed while the list was on its way
  }));
}
async function refresh(): Promise<void> {
  let list: Item[];
  try {
    for (;;) {
      const before = saves;
      list = (await bridge("/themes")).themes;
      if (before === saves && ![...themes.values()].some((t) => t.saving)) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    problem = "";
  } catch (e: any) {
    problem = e.message;
    return changed();
  }
  const kept = drafts();
  for (const item of list) {
    const t = themes.get(item.name) ?? add(item.name);
    if (t.disk === null) {
      // First sight of the file this session. Edits from before a reload come back with the stamp they were based on.
      const draft = kept[t.name];
      Object.assign(t, { css: draft?.css ?? item.css, disk: item.css, modified: item.modified });
      if (draft && draft.css !== item.css && draft.modified !== item.modified) t.conflict = { css: item.css, modified: item.modified };
    } else if (t.css === item.css) Object.assign(t, { disk: item.css, modified: item.modified, conflict: undefined, error: undefined });
    else if (item.modified !== t.modified || t.conflict) {
      if (unsaved(t)) t.conflict = { css: item.css, modified: item.modified };
      else Object.assign(t, { css: item.css, disk: item.css, modified: item.modified });
    }
    t.failed = undefined;
    applyTheme(t);
  }
  const names = new Set(list.map((i) => i.name));
  for (const t of themeList()) {
    if (names.has(t.name)) continue;
    if (unsaved(t)) t.conflict = { css: null, modified: null };
    else drop(t);
  }
  for (const t of themeList()) if (unsaved(t) && !t.conflict) void saveTheme(t); // typed while the watcher was away
  changed();
}

export async function saveTheme(t: Theme): Promise<void> {
  if (t.saving || t.conflict || !unsaved(t)) return; // a running save picks up newer text by itself
  t.saving = true;
  let clash = false;
  changed();
  try {
    while (unsaved(t)) {
      const css = t.css!;
      const { modified } = await bridge("/themes", { name: t.name, css, modified: t.modified });
      saves++;
      Object.assign(t, { disk: css, modified });
    }
    t.error = undefined;
    problem = "";
  } catch (e: any) {
    clash = e instanceof BridgeError && e.kind === "conflict";
    if (e instanceof BridgeError && e.kind === "missing") problem = e.message;
    t.error = e.message;
  }
  if (clash) {
    // What is on disk now, so the user can choose. Not through refreshThemes: seeing no difference, that would save again.
    try {
      const item = (await bridge("/themes")).themes.find((i: Item) => i.name === t.name);
      t.conflict = item ? { css: item.css, modified: item.modified } : { css: null, modified: null };
    } catch {} // the error text stands; the next edit tries again
  }
  t.saving = false;
  keepDrafts();
  changed();
}

export function resolveConflict(t: Theme, keep: "mine" | "file") {
  const c = t.conflict;
  if (!c) return;
  t.conflict = t.error = undefined;
  if (keep === "file" && c.css === null) drop(t);
  else {
    if (keep === "file") t.css = c.css;
    // For a deleted file: no stamp, so saving creates it, and a text that differs from mine, so there is something to save.
    Object.assign(t, { disk: c.css ?? `${t.css}\n`, modified: c.modified });
    applyTheme(t);
    void saveTheme(t);
  }
  keepDrafts();
  changed();
}

/** Creates the file; throws with a text for the user when that fails. */
export async function createTheme(name: string, css: string): Promise<Theme> {
  const { modified } = await bridge("/themes", { name, css, modified: null });
  saves++;
  const t = themes.get(name) ?? add(name);
  Object.assign(t, { css, disk: css, modified, conflict: undefined, error: undefined });
  applyTheme(t);
  changed();
  return t;
}

export const openFolder = (folder: "themes" | "plugins") => bridge("/open", { folder });
