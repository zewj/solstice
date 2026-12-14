// User files (themes and extensions) and the in-app Solstice settings dialog.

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

let dialog: HTMLDialogElement | null = null;

export function openSettings(version: string, status: () => string) {
  dialog?.remove();
  dialog = document.createElement("dialog");
  dialog.setAttribute("aria-labelledby", "solstice-settings-title");
  dialog.style.cssText =
    "min-width:360px;max-width:480px;padding:20px 24px;border:0;border-radius:12px;" +
    "background:var(--background-elevated-base,#1f1f1f);color:var(--text-base,#fff);font:14px system-ui,sans-serif;" +
    "box-shadow:0 12px 40px #000c";

  const title = document.createElement("h2");
  title.id = "solstice-settings-title";
  title.textContent = "Solstice";
  title.style.cssText = "margin:0 0 4px;font-size:20px";
  const sub = document.createElement("p");
  sub.textContent = `${version} · ${status()}`;
  sub.style.cssText = "margin:0 0 16px;color:var(--text-subdued,#b3b3b3)";

  const files = window.solsticeFiles ?? [];
  const list = document.createElement("fieldset");
  list.style.cssText = "border:0;margin:0 0 16px;padding:0;display:grid;gap:8px";
  const legend = document.createElement("legend");
  legend.textContent = files.length ? "Themes and extensions" : "No themes or extensions installed";
  legend.style.cssText = "font-weight:700;margin-bottom:8px";
  list.appendChild(legend);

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
    const kind = name.endsWith(".css") ? "theme" : "extension";
    const text = document.createElement("span");
    text.textContent = `${name} `;
    const tag = document.createElement("span");
    tag.textContent = kind;
    tag.style.color = "var(--text-subdued,#b3b3b3)";
    text.appendChild(tag);
    row.append(box, text);
    list.appendChild(row);
  }

  const hint = document.createElement("p");
  hint.setAttribute("role", "status");
  hint.textContent = "Add files in %APPDATA%\\solstice\\extensions, then reload.";
  hint.style.cssText = "margin:0 0 16px;color:var(--text-subdued,#b3b3b3);font-size:13px";

  const buttons = document.createElement("div");
  buttons.style.cssText = "display:flex;gap:8px;justify-content:flex-end";
  const button = (label: string, primary: boolean, onClick: () => void) => {
    const b = document.createElement("button");
    b.textContent = label;
    b.style.cssText =
      "padding:8px 18px;border-radius:999px;font:700 14px system-ui,sans-serif;cursor:pointer;" +
      (primary
        ? "border:0;background:var(--essential-bright-accent,#1ed760);color:#000"
        : "border:1px solid var(--essential-subdued,#7c7c7c);background:transparent;color:inherit");
    b.onclick = onClick;
    buttons.appendChild(b);
    return b;
  };
  button("Close", false, () => dialog?.close());
  button("Reload Spotify", true, () => location.reload());

  dialog.append(title, sub, list, hint, buttons);
  dialog.addEventListener("close", () => dialog?.remove());
  document.body.appendChild(dialog);
  dialog.showModal();
}
