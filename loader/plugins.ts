import { NAV_BAR, NAV_BUTTON, togglePage } from "./page";

const ICON =
  '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="currentColor"><path d="M10 2a3 3 0 0 1 3 3v1h4a1 1 0 0 1 1 1v4h1a3 3 0 1 1 0 6h-1v4a1 1 0 0 1-1 1h-4v-1a2 2 0 1 0-4 0v1H5a1 1 0 0 1-1-1v-4h1a2 2 0 1 0 0-4H4V7a1 1 0 0 1 1-1h2V5a3 3 0 0 1 3-3z"/></svg>';

/** The Solstice button in Spotify's top bar, next to Home. React re-renders the bar, so it's put back when it goes. */
export function mountNavButton(): void {
  const btn = document.createElement("button");
  btn.id = NAV_BUTTON;
  btn.type = "button";
  btn.className = "sol-btn";
  btn.title = "Solstice";
  btn.setAttribute("aria-label", "Solstice");
  btn.innerHTML = ICON;
  btn.style.cssText =
    "flex:none;width:48px;height:48px;margin:0 8px;border:0;border-radius:50%;display:grid;place-items:center;cursor:pointer;" +
    "background:var(--background-elevated-base,#1f1f1f);color:var(--text-subdued,#b3b3b3);-webkit-app-region:no-drag";
  btn.setAttribute("aria-expanded", "false");
  btn.onclick = togglePage;

  let queued = false;
  const place = () => {
    queued = false;
    if (btn.isConnected) return;
    const bar = document.querySelector(NAV_BAR);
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
