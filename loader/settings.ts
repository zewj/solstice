// User files (themes and extensions) and the in-app Solstice settings dialog.
import { openPlugins } from "./plugins";
import { button, dialog } from "./ui";

declare global {
  interface Window {
    solsticeFiles?: string[]; // written by the patcher in front of this bundle
  }
}

export const DISABLED_KEY = "solstice.disabled";

export function disabled(): Set<string> {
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
  ["Top bar puzzle button", "Plugins: every installed file, with on/off switches"],
  ["Alt+Shift+F5", "reload Spotify (applies on/off changes)"],
];

export function openSettings(version: string, status: () => string): ReturnType<typeof dialog> {
  const body = document.createElement("div");
  const sub = document.createElement("p");
  sub.textContent = `Version ${version}, ${status()}.`;
  sub.style.cssText = "margin:0 0 16px;color:var(--text-subdued,#b3b3b3)";

  const files = window.solsticeFiles ?? [];
  const off = disabled();
  const plugins = document.createElement("p");
  plugins.style.cssText = "display:flex;align-items:center;gap:12px;margin:0 0 16px";
  const summary = document.createElement("span");
  summary.textContent = `${files.length} plugins installed, ${files.filter((n) => !off.has(n)).length} loaded.`;
  let d: ReturnType<typeof dialog>;
  // Close first: the Plugins view won't open over another Solstice dialog.
  plugins.append(summary, button("Plugins", false, () => (d.close(), openPlugins())));

  const keys = document.createElement("dl");
  keys.style.cssText = "display:grid;grid-template-columns:auto 1fr;gap:4px 12px;margin:0 0 16px;font-size:13px";
  for (const [key, what] of HOTKEYS) {
    const dt = Object.assign(document.createElement("dt"), { textContent: key });
    dt.style.fontWeight = "700";
    const dd = Object.assign(document.createElement("dd"), { textContent: what });
    dd.style.cssText = "margin:0;color:var(--text-subdued,#b3b3b3)";
    keys.append(dt, dd);
  }

  body.append(sub, plugins, keys);
  d = dialog({
    title: "Solstice",
    body,
    buttons: [
      { label: "Reload Spotify", onClick: () => location.reload() },
      { label: "Close", primary: true }, // focused on open: Enter must not reload and stop playback
    ],
  });
  return d;
}
