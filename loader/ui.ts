// Shared building blocks for plugins: commands, storage, toast, dialog. Styled with Spotify's own
// CSS variables so themes apply to plugin UI too.

/** States inline styles can't express: hover, press, keyboard focus, dialog backdrop. */
export function injectStyles(): void {
  const style = document.createElement("style");
  style.id = "solstice-styles";
  style.textContent = `
.sol-btn:hover{filter:brightness(1.12)}
.sol-btn:active{filter:brightness(.9)}
.sol-btn:focus-visible,#solstice-banner:focus-visible,dialog.sol :focus-visible,.solp :focus-visible{outline:2px solid var(--text-base,#fff);outline-offset:2px}
dialog.sol::backdrop{background:#000b}
@media (prefers-reduced-motion:reduce){dialog.sol{animation:none}}`;
  document.head.appendChild(style);
}

/** 0 (black) to 1 (white) for any CSS color, per WCAG. See-through colors are taken over Spotify's dark background. */
export function luminance(color: string): number {
  const c = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!c) return 0;
  for (const fill of ["#121212", color]) {
    c.fillStyle = fill;
    c.fillRect(0, 0, 1, 1);
  }
  const [r, g, b] = [...c.getImageData(0, 0, 1, 1).data].map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export type Command = { id: string; title: string; run: () => unknown; keywords?: string };

const registry = new Map<string, Command>();
const owners = new Map<string, string | undefined>(); // command id -> the user file that registered it

const listeners = new Set<() => void>();
/** Called after commands, settings sections, switches or plugin problems change. Returns an unsubscribe function. */
export function onChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
export const changed = () => listeners.forEach((fn) => fn());

/** The user file whose code is calling, from the stack. Holds after an await too: the resumed function is on the stack. */
export function callerFile(): string | undefined {
  return /\/solstice-ext\/([\w.-]+)/.exec(new Error().stack ?? "")?.[1];
}

export const commands = {
  /** Add an action to the command palette (Alt+Shift+K) and the plugin's page. Re-registering an id replaces it. */
  register(cmd: Command): void {
    registry.set(cmd.id, cmd);
    owners.set(cmd.id, callerFile() ?? owners.get(cmd.id));
    changed();
  },
  unregister(id: string): void {
    owners.delete(id);
    if (registry.delete(id)) changed();
  },
  list(): Command[] {
    return [...registry.values()].sort((a, b) => a.title.localeCompare(b.title));
  },
  run(id: string): unknown {
    const cmd = registry.get(id);
    if (!cmd) throw new Error(`solstice: no command ${id}`);
    return cmd.run();
  },
};

export const commandsOf = (file: string): Command[] => commands.list().filter((c) => owners.get(c.id) === file);

/** Run an action for the user: a failure becomes a toast. */
export async function runCommand(cmd: Command): Promise<void> {
  try {
    await cmd.run();
  } catch (e: any) {
    toast(`${cmd.title} failed: ${e?.message ?? e}`);
  }
}

/** JSON values in localStorage under "solstice.<ns>.<key>". */
export function storage(ns: string) {
  const full = (key: string) => `solstice.${ns}.${key}`;
  return {
    get<T>(key: string, fallback: T): T {
      try {
        const raw = localStorage.getItem(full(key));
        return raw == null ? fallback : (JSON.parse(raw) as T);
      } catch {
        return fallback;
      }
    },
    set(key: string, value: unknown): void {
      localStorage.setItem(full(key), JSON.stringify(value));
    },
    remove(key: string): void {
      localStorage.removeItem(full(key));
    },
  };
}

// One live region that stays in the DOM, so screen readers announce every toast.
let live: HTMLElement | null = null;

export function toast(text: string, ms = 3500): void {
  if (!live) {
    live = document.createElement("div");
    live.setAttribute("role", "status");
    live.setAttribute("aria-live", "polite");
    live.style.cssText =
      "position:fixed;bottom:96px;left:50%;transform:translateX(-50%);z-index:99999;display:grid;gap:8px;pointer-events:none";
  }
  // A modal dialog makes the rest of the page inert and covers it: show (and announce) toasts inside the top one.
  const host = [...document.querySelectorAll("dialog[open]")].pop() ?? document.body;
  if (live.parentNode !== host) host.appendChild(live);
  const el = document.createElement("div");
  el.textContent = text;
  el.style.cssText =
    "padding:10px 16px;border-radius:8px;background:var(--background-elevated-highlight,#2a2a2a);" +
    "color:var(--text-base,#fff);font-family:inherit;font-size:13px;font-weight:600;box-shadow:0 4px 12px #0008";
  live.appendChild(el);
  setTimeout(() => el.remove(), ms);
}

export type DialogButton = { label: string; primary?: boolean; onClick?: (close: () => void) => void };

/**
 * Modal dialog: focus moves in on open, Esc closes, focus returns to where it was.
 * `body` is any node; buttons default to closing the dialog.
 */
export function dialog(opts: { title: string; body: Node | string; buttons?: DialogButton[]; width?: string }): {
  el: HTMLDialogElement;
  close: () => void;
} {
  const d = document.createElement("dialog");
  d.className = "sol";
  const id = `solstice-dlg-${Math.random().toString(36).slice(2)}`;
  d.setAttribute("aria-labelledby", id);
  d.style.cssText =
    `width:${opts.width ?? "min(480px,90vw)"};max-height:80vh;overflow:auto;padding:20px 24px;border:0;border-radius:12px;` +
    "background:var(--background-elevated-base,#1f1f1f);color:var(--text-base,#fff);font-family:inherit;font-size:14px;" +
    "color-scheme:dark;box-shadow:0 12px 40px #000c";

  const h = document.createElement("h2");
  h.id = id;
  h.textContent = opts.title;
  h.style.cssText = "margin:0 0 12px;font-size:20px";
  const body = typeof opts.body === "string" ? Object.assign(document.createElement("p"), { textContent: opts.body }) : opts.body;

  const row = document.createElement("div");
  row.style.cssText = "display:flex;gap:8px;justify-content:flex-end;margin-top:20px";
  const close = () => d.close();
  for (const b of opts.buttons ?? [{ label: "Close", primary: true }]) {
    const el = button(b.label, !!b.primary, () => (b.onClick ? b.onClick(close) : close()));
    if (b.primary) el.autofocus = true; // showModal focuses this, never a destructive secondary button
    row.appendChild(el);
  }

  d.append(h, body, row);
  d.addEventListener("close", () => {
    // A toast sent just before closing stays visible: in the dialog underneath, if any, else the page.
    if (live && d.contains(live)) ([...document.querySelectorAll("dialog[open]")].filter((x) => x !== d).pop() ?? document.body).appendChild(live);
    d.remove();
  });
  document.body.appendChild(d);
  // close() gives focus back by itself. Doing it again in the "close" event, which comes later, would undo a focus move made since.
  d.showModal();
  if (luminance(getComputedStyle(d).backgroundColor) > 0.18) d.style.colorScheme = "light"; // a light theme
  d.scrollTop = 0; // focusing the button row scrolled a tall dialog to its end
  return { el: d, close };
}

export function button(label: string, primary: boolean, onClick: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "sol-btn";
  b.textContent = label;
  b.style.cssText =
    "padding:8px 18px;border-radius:999px;font-family:inherit;font-size:14px;font-weight:700;cursor:pointer;" +
    (primary
      ? "border:0;background:var(--essential-bright-accent,#1ed760);color:#000"
      : "border:1px solid var(--essential-subdued,#7c7c7c);background:transparent;color:inherit");
  b.onclick = onClick;
  return b;
}

/** Command palette: type to filter, Enter runs, arrows move. */
export function openPalette(): void {
  const wrap = document.createElement("div");
  const input = document.createElement("input");
  input.type = "search";
  input.placeholder = "Type a command";
  input.setAttribute("aria-label", "Command");
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-expanded", "true");
  input.setAttribute("aria-controls", "solstice-palette-list");
  input.style.cssText =
    "width:100%;box-sizing:border-box;padding:10px 12px;border-radius:8px;border:1px solid var(--essential-subdued,#7c7c7c);" +
    "background:var(--background-base,#121212);color:inherit;font-family:inherit;font-size:15px";
  const list = document.createElement("ul");
  list.id = "solstice-palette-list";
  list.setAttribute("role", "listbox");
  list.style.cssText = "list-style:none;margin:8px 0 0;padding:0;max-height:50vh;overflow:auto";
  wrap.append(input, list);

  let shown: Command[] = [];
  let active = 0;
  const { el, close } = dialog({ title: "Commands", body: wrap, buttons: [] });
  const render = () => {
    const words = input.value.toLowerCase().split(/\s+/);
    shown = commands.list().filter((c) => {
      const text = `${c.title} ${c.keywords ?? ""}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
    active = Math.min(active, Math.max(0, shown.length - 1));
    list.replaceChildren(
      ...shown.map((c, i) => {
        const li = document.createElement("li");
        li.id = `solstice-cmd-${i}`;
        li.setAttribute("role", "option");
        li.setAttribute("aria-selected", String(i === active));
        li.textContent = c.title;
        li.style.cssText =
          "padding:8px 12px;border-radius:6px;cursor:pointer;" + (i === active ? "background:var(--background-elevated-highlight,#2a2a2a);outline:2px solid var(--text-base,#fff);outline-offset:-2px" : "");
        li.onclick = () => runAt(i);
        return li;
      }),
    );
    if (!shown.length) list.append(Object.assign(document.createElement("li"), { textContent: "No matching commands", role: "option" }));
    if (shown.length) input.setAttribute("aria-activedescendant", `solstice-cmd-${active}`);
    else input.removeAttribute("aria-activedescendant");
    list.children[active]?.scrollIntoView({ block: "nearest" });
  };
  const runAt = (i: number) => {
    const cmd = shown[i];
    if (!cmd) return;
    close();
    runCommand(cmd);
  };
  input.oninput = () => {
    active = 0;
    render();
  };
  input.onkeydown = (e) => {
    if (e.isComposing) return; // Enter and arrows belong to the IME
    if (e.key === "ArrowDown") active = Math.min(active + 1, shown.length - 1);
    else if (e.key === "ArrowUp") active = Math.max(active - 1, 0);
    else if (e.key === "Enter") return runAt(active);
    else return;
    e.preventDefault();
    render();
  };
  render();
  el.addEventListener("close", () => wrap.remove());
  input.focus();
}

/** In-app yes/no question (window.confirm may be blocked inside Spotify). Resolves true on confirm. */
export function confirmDialog(title: string, text: string, confirmLabel: string): Promise<boolean> {
  return new Promise((resolve) => {
    let answered = false;
    const { el } = dialog({
      title,
      body: text,
      buttons: [
        { label: confirmLabel, onClick: (close) => ((answered = true), close()) },
        { label: "Cancel", primary: true },
      ],
    });
    el.addEventListener("close", () => resolve(answered));
  });
}
