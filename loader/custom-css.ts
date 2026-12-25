// The user's own CSS, edited on the Solstice page and kept in Spotify's localStorage. It loads after every theme and plugin style.
import { changed } from "./ui";

const TEXT = "solstice.custom-css.css"; // JSON string
const ON = "solstice.custom-css.on"; // JSON boolean, missing = on
const STYLE = "solstice-custom-css";

function read<T>(key: string, fallback: T): T {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "null");
    return typeof v === typeof fallback ? v : fallback;
  } catch {
    return fallback;
  }
}

let text = "";
let on = true;
export const customCss = () => text;
export const customCssOn = () => on;

/** Applies at once, then saves. Throws when the storage is full; the text stays in use until the reload. */
export function setCustomCss(css: string): void {
  text = css;
  apply();
  localStorage.setItem(TEXT, JSON.stringify(css));
}

/** Throws when the storage is full. Off takes effect even then: it is the way out of CSS that broke the window. */
export function setCustomCssOn(next: boolean): void {
  if (next) localStorage.setItem(ON, "true");
  on = next;
  apply();
  changed();
  if (!next) localStorage.setItem(ON, "false");
}

export function loadCustomCss(): void {
  try {
    takeOver();
  } catch (e) {
    console.error("[solstice] moving the Theme editor's CSS", e);
  }
  text = read(TEXT, "");
  on = read(ON, true);
  apply();
}

/** The old Theme editor plugin's CSS. Its key is removed, so a copy still installed has nothing left to apply. */
function takeOver() {
  const old = "solstice.theme-editor.css";
  const raw = localStorage.getItem(old);
  const css = read(old, "");
  if (raw === null || !css) return;
  const mine = read(TEXT, "");
  const wasOn = read("solstice.theme-editor.on", true);
  // Both hold text and only one is on: joining them would switch something on or off. Leave the old one alone.
  if (mine && wasOn !== read(ON, true)) return;
  localStorage.removeItem(old); // first, so two copies never have to fit; put back if the write fails
  try {
    if (!mine) localStorage.setItem(ON, String(wasOn));
    localStorage.setItem(TEXT, JSON.stringify(!mine ? css : mine.includes(css) ? mine : `${mine}\n\n${css}`));
  } catch (e) {
    localStorage.setItem(old, raw);
    throw e;
  }
}

function apply() {
  let style = document.getElementById(STYLE) as HTMLStyleElement | null;
  if (!on || !text.trim()) return style?.remove();
  if (!style) {
    style = document.createElement("style");
    style.id = STYLE;
  }
  style.textContent = text;
  // After body, where themes and plugins add their styles at any time.
  if (style.parentNode !== document.documentElement || style.nextSibling) document.documentElement.appendChild(style);
  if (style.sheet) spare(style.sheet.cssRules);
}

/** Keeps rules off Solstice's own page and dialogs, so a mistake can always be undone there. :where adds no specificity. */
const SPARE = ":where(:not([data-solstice-page],[data-solstice-page] *,dialog.sol,dialog.sol *))";
function spare(rules: CSSRuleList) {
  for (const rule of Array.from(rules) as (CSSRule & { cssRules?: CSSRuleList })[]) {
    if (rule instanceof CSSStyleRule) rule.selectorText = spareSelector(rule.selectorText);
    if (rule.cssRules && !(rule instanceof CSSKeyframesRule)) spare(rule.cssRules);
  }
}

/** Adds SPARE to the last part of each selector in the list, in front of a pseudo-element. */
export function spareSelector(list: string): string {
  const out: string[] = [];
  let depth = 0;
  let quote = "";
  let start = 0;
  let pseudo = -1;
  const end = (i: number) => {
    const at = pseudo < 0 ? list.slice(0, i).trimEnd().length : pseudo;
    out.push(list.slice(start, at) + SPARE + list.slice(at, i));
    start = i + 1;
    pseudo = -1;
  };
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (c === "\\") i++;
    else if (quote) quote = c === quote ? "" : quote;
    else if (c === '"' || c === "'") quote = c;
    else if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (depth) continue;
    else if (c === ",") end(i);
    else if (c === ":" && pseudo < 0 && /^:(:|(before|after|first-line|first-letter)(?![\w-]))/.test(list.slice(i, i + 14))) pseudo = i;
  }
  end(list.length);
  return out.join(",");
}

/** The first bracket, text or comment that isn't closed, in words; "" when they all are. Browsers guess what was meant. */
export function cssProblem(css: string): string {
  const open: { c: string; line: number }[] = [];
  const pairs: Record<string, string> = { "}": "{", ")": "(", "]": "[" };
  let line = 1;
  const lines = (from: number, to: number) => css.slice(from, to).split("\n").length - 1;
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === "\n") line++;
    else if (c === "\\") css[i + 1] !== "\n" && i++;
    else if (c === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      if (end < 0) return `Line ${line}: this comment is never closed.`;
      line += lines(i, end);
      i = end + 1;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < css.length && css[j] !== c && css[j] !== "\n") j += css[j] === "\\" ? 2 : 1;
      if (css[j] !== c) return `Line ${line}: a closing ${c} is missing.`;
      line += lines(i, j);
      i = j;
    } else if (/^url\(\s*[^"'\s]/i.test(css.slice(i, i + 12))) {
      const end = css.indexOf(")", i); // unquoted address: "/*" and quotes in it mean nothing
      if (end < 0) return `Line ${line}: "(" is never closed.`;
      i = end;
    } else if ("{([".includes(c)) open.push({ c, line });
    else if (pairs[c]) {
      const last = open.pop();
      if (last?.c !== pairs[c]) return last ? `Line ${last.line}: "${last.c}" is never closed.` : `Line ${line}: "${c}" closes nothing.`;
    }
  }
  return open.length ? `Line ${open[0].line}: "${open[0].c}" is never closed.` : "";
}
