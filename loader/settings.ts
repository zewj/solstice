// User files: loading them, switching them on and off, their startup errors, and the settings sections plugins register
// for the Solstice page. What is special about theme files is in themes.ts.
import { applyTheme, loadThemes, theme } from "./themes";
import { callerFile, changed } from "./ui";

declare global {
  interface Window {
    solsticeFiles?: string[]; // written by the patcher in front of this bundle
  }
}

export const DISABLED_KEY = "solstice.disabled";

export const userFiles = (): string[] => window.solsticeFiles ?? [];
export const isTheme = (name: string) => name.endsWith(".css");

export function disabled(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(DISABLED_KEY) || "[]"));
  } catch {
    return new Set();
  }
}

const started = new Set<string>(); // scripts injected since the last reload
/** Last problem each file reported: it couldn't be loaded, or threw an error nobody caught. */
export const problems = new Map<string, string>();

function problem(file: string | undefined, message: string) {
  if (!file || problems.get(file) === message) return;
  problems.set(file, message);
  changed();
}
const fileIn = (text: unknown) => /\/solstice-ext\/([\w.-]+)/.exec(String(text ?? ""))?.[1];

/** Inject every enabled user file. Scripts keep their name order (async=false). */
export function loadUserFiles() {
  window.addEventListener("error", (e) => problem(fileIn(e.filename), e.message));
  window.addEventListener("unhandledrejection", (e) => problem(fileIn(e.reason?.stack), String(e.reason?.message ?? e.reason)));
  loadThemes((name) => problem(name, "The file couldn't be loaded."));
  const off = disabled();
  for (const name of userFiles()) {
    const url = `/solstice-ext/${name}`;
    if (!isTheme(name) && !off.has(name)) {
      const script = document.createElement("script");
      script.src = url;
      script.async = false;
      script.onerror = () => problem(name, "The file couldn't be loaded.");
      started.add(name);
      document.body.appendChild(script);
    }
  }
}

/** The script is running now, whatever its switch says. */
export const isRunning = (name: string): boolean => started.has(name);

/** Plugins whose switch and actual state differ until Spotify reloads. */
export function pendingReload(): string[] {
  const off = disabled();
  return userFiles().filter((n) => !isTheme(n) && isRunning(n) === off.has(n));
}

/** Saves the switch; throws when the storage is full. Themes change at once, scripts on the next reload. */
export function setEnabled(name: string, on: boolean): void {
  const off = disabled();
  on ? off.delete(name) : off.add(name);
  localStorage.setItem(DISABLED_KEY, JSON.stringify([...off]));
  const t = theme(name);
  if (t) applyTheme(t);
  changed();
}

type Maybe<T> = T | Promise<T>;
type Base<T> = {
  label: string;
  help?: string;
  get: () => Maybe<T>;
  /** Throw or reject to refuse a value: the message is shown at the field, which goes back to what get() returns. */
  set: (value: T) => unknown;
};
export type Option = string | { value: string | number; label: string };
export type Field =
  | (Base<boolean> & { type: "toggle" })
  | (Base<string | number> & { type: "select"; options: Option[] | (() => Maybe<Option[]>) })
  | (Base<number> & { type: "number" | "range"; min?: number; max?: number; step?: number; unit?: string })
  | (Base<string> & { type: "text"; placeholder?: string; suggestions?: string[] | (() => Maybe<string[]>) })
  | (Base<string> & { type: "textarea" | "secret"; placeholder?: string })
  | (Base<string> & { type: "time" })
  /** `run` may return a text (or a promise of one) that is shown beside the button. */
  | { type: "button"; label: string; help?: string; button: string; run: () => unknown };

export type Section = {
  title?: string;
  /** Plugin file name; only needed when register isn't called from the plugin's own file. */
  file?: string;
  fields?: Field[];
  /** For what fields can't express. May return a cleanup function, called when the user leaves the plugin's page. */
  render?: (container: HTMLElement) => void | (() => void);
  /** Commands that only flip one of these settings: left out of the page's buttons, still in the palette. */
  hideCommands?: string[];
};

const sections = new Map<string, Section[]>();
export const sectionsOf = (file: string): Section[] => sections.get(file) ?? [];

/** Values of a plugin's fields changed somewhere else: an open page reads them again. */
export const rereads = new Set<(file: string) => void>();

/** Add settings to the plugin's page. Registering the same title again replaces that section. */
export function registerSettings(section: Section): { refresh: () => void } {
  if (!section?.fields && !section?.render) throw new TypeError("solstice.settings.register needs fields or render");
  let file = section.file ?? callerFile();
  if (file && !file.endsWith(".js")) file += ".js";
  if (!file) {
    console.warn("[solstice] settings.register: can't tell which plugin this belongs to; pass file");
    return { refresh() {} };
  }
  const list = sectionsOf(file).slice();
  const at = list.findIndex((s) => s.title === section.title);
  at < 0 ? list.push(section) : (list[at] = section);
  sections.set(file, list);
  changed();
  return { refresh: () => rereads.forEach((fn) => fn(file)) };
}
