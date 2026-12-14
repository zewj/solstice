// User files (themes and extensions) and the in-app Solstice settings dialog.
import { dialog } from "./ui";

declare global {
  interface Window {
    solsticeFiles?: string[]; // written by the patcher in front of this bundle
  }
}

const DISABLED_KEY = "solstice.disabled";

function disabled(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(DISABLED_KEY) || "[]"));
  } catch {
    return new Set();
  }
}

/** Inject every enabled user file. Scripts keep their name order (async=false). */
export function loadUserFiles() {
  const off = disabled();
  for (const name of window.solsticeFiles ?? []) {
    if (off.has(name)) continue;
    const url = `/solstice-ext/${name}`;
    if (name.endsWith(".css")) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = url;
      document.body.appendChild(link); // after Spotify's own CSS (head + lazy chunks), so themes win
    } else {
      const script = document.createElement("script");
      script.src = url;
      script.async = false;
      document.body.appendChild(script);
    }
  }
}

const HOTKEYS: [string, string][] = [
  ["Alt+Shift+K", "command palette (every plugin action is there)"],
  ["Alt+Shift+O", "these settings"],
  ["Alt+Shift+F5", "reload Spotify (applies on/off changes)"],
];

export function openSettings(version: string, status: () => string): ReturnType<typeof dialog> {
  const body = document.createElement("div");
  const sub = document.createElement("p");
  sub.textContent = `Version ${version}, ${status()}.`;
  sub.style.cssText = "margin:0 0 16px;color:var(--text-subdued,#b3b3b3)";

  const files = window.solsticeFiles ?? [];
  const list = document.createElement("fieldset");
  list.style.cssText = "border:0;margin:0 0 16px;padding:0;display:grid;gap:8px";
  const legend = document.createElement("legend");
  legend.textContent = files.length ? "Themes and extensions" : "No themes or extensions installed";
  legend.style.cssText = "font-weight:700;margin-bottom:8px";
  list.appendChild(legend);

  const hint = document.createElement("p");
  hint.setAttribute("role", "status");
  hint.textContent = "New or edited files in %APPDATA%\\solstice\\extensions need a full Spotify restart (tray icon, Quit).";
  hint.style.cssText = "margin:0 0 16px;color:var(--text-subdued,#b3b3b3);font-size:13px";

  const off = disabled();
  for (const name of files) {
    const row = document.createElement("label");
    row.style.cssText = "display:flex;align-items:center;gap:10px;cursor:pointer";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = !off.has(name);
    box.style.cssText = "width:18px;height:18px;accent-color:var(--essential-bright-accent,#1ed760)";
    box.onchange = () => {
      const now = disabled();
      box.checked ? now.delete(name) : now.add(name);
      localStorage.setItem(DISABLED_KEY, JSON.stringify([...now]));
      hint.textContent = "Reload to apply changes.";
    };
    const text = document.createElement("span");
    text.textContent = `${name} `;
    const tag = document.createElement("span");
    tag.textContent = name.endsWith(".css") ? "theme" : "extension";
    tag.style.color = "var(--text-subdued,#b3b3b3)";
    text.appendChild(tag);
    row.append(box, text);
    list.appendChild(row);
  }

  const keys = document.createElement("dl");
  keys.style.cssText = "display:grid;grid-template-columns:auto 1fr;gap:4px 12px;margin:0 0 16px;font-size:13px";
  for (const [key, what] of HOTKEYS) {
    const dt = Object.assign(document.createElement("dt"), { textContent: key });
    dt.style.fontWeight = "700";
    const dd = Object.assign(document.createElement("dd"), { textContent: what });
    dd.style.cssText = "margin:0;color:var(--text-subdued,#b3b3b3)";
    keys.append(dt, dd);
  }

  body.append(sub, list, hint, keys);
  return dialog({
    title: "Solstice",
    body,
    buttons: [
      { label: "Reload Spotify", onClick: () => location.reload() },
      { label: "Close", primary: true }, // focused on open: Enter must not reload and stop playback
    ],
  });
}
