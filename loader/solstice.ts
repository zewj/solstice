// Injected into Spotify's xpui by `solstice apply`. Must never break Spotify: everything is guarded.
//
// How Spotify 1.3.x is wired (from the probe): a React context holds a "platform" object whose
// getRegistry().resolve(token) returns its services (PlayerAPI, LibraryAPI, ...). Each token is made in
// a tiny module like `let r=(0,i(62359).u)("PlayerAPI")`. We find those modules by their source text,
// so nothing depends on minified names or module ids.

import { loadUserFiles, openSettings } from "./settings";

type Require = ((id: string | number) => any) & { m: Record<string, Function> };

declare global {
  interface Window {
    rspackChunk?: any[];
    solstice?: typeof api;
  }
}

const VERSION = "0.3.0";
let status = "starting";
// Token modules are small (a few hundred bytes to ~1 KB); bigger matches are app code we must not instantiate.
const TOKEN_MODULE_MAX = 20000;
const CORE_SERVICES = ["PlayerAPI", "PlaybackAPI", "LibraryAPI", "PlaylistAPI"];

let platform: any = null;
const services = new Map<string, any>();

const api = {
  version: VERSION,
  require: null as Require | null,
  /** Resolves once Spotify's platform is up. Extensions should `await solstice.ready` before anything else. */
  ready: null as unknown as Promise<void>,

  /** Module ids whose factory source matches `pattern`. Reads text only; runs nothing. */
  findSource(pattern: RegExp): string[] {
    const req = api.require;
    if (!req) return [];
    return Object.keys(req.m).filter((id) => {
      try {
        return pattern.test(Function.prototype.toString.call(req.m[id]));
      } catch {
        return false;
      }
    });
  },

  /** Spotify's service registry entry by name: "PlayerAPI", "PlaybackAPI", "LibraryAPI", "PlaylistAPI", ... */
  service(name: string): any {
    if (services.has(name)) return services.get(name);
    const req = api.require;
    if (!req || !platform) throw new Error("solstice: not ready yet, await solstice.ready");
    const registry = platform.getRegistry();
    const quoted = new RegExp(`\\(\\s*"${name.replace(/[^\w]/g, "")}"\\s*\\)`);
    for (const id of api.findSource(quoted)) {
      if (Function.prototype.toString.call(req.m[id]).length > TOKEN_MODULE_MAX) continue;
      let exports: Record<string, unknown>;
      try {
        exports = req(id) ?? {};
      } catch {
        continue;
      }
      // Tokens are symbols named after the service (confirmed live in 1.3.13): Symbol("PlayerAPI").
      const tokens = Object.values(exports).filter((v) => typeof v === "symbol" && v.description === name);
      for (const token of tokens) {
        try {
          const svc = registry.resolve(token);
          if (svc) {
            services.set(name, svc);
            return svc;
          }
        } catch {
          // not a registry token
        }
      }
    }
    throw new Error(`solstice: no service named ${name}`);
  },

  /** Spotify's own services, as is. Method lists: see README. */
  get playback(): any {
    return api.service("PlaybackAPI");
  },
  get library(): any {
    return api.service("LibraryAPI");
  },
  get playlists(): any {
    return api.service("PlaylistAPI");
  },

  /** Open the Solstice settings dialog (also Alt+Shift+O, or click the startup banner). */
  settings(): void {
    openSettings(VERSION, () => status);
  },

  /** The platform object itself (getRegistry, getSettingsAPI, getEqualizerAPI, getHistory, ...). */
  get platform(): any {
    return platform;
  },

  player: {
    get api(): any {
      return api.service("PlayerAPI");
    },
    /** { item, isPaused, ... } as Spotify reports it. */
    state: () => api.player.api.getState(),
    play: (uri: string) => api.player.api.play({ uri }, { featureIdentifier: "solstice" }),
    pause: () => api.player.api.pause({ featureIdentifier: "solstice" }),
    resume: () => api.player.api.resume({ featureIdentifier: "solstice" }),
    next: () => api.player.api.skipToNext(),
    previous: () => api.player.api.skipToPrevious(),
    seek: (ms: number) => api.player.api.seekTo(ms),
    queue: (...uris: string[]) => api.player.api.addToQueue(uris.map((uri) => ({ uri, uid: null }))),
    /**
     * Calls `fn(state)` when the track or play/pause changes. Returns an unsubscribe function.
     * shortcut: polls getState every 500 ms; switch to Spotify's own player events once we've mapped them.
     */
    onChange(fn: (state: any) => void): () => void {
      let last = "";
      const timer = setInterval(() => {
        try {
          const s = api.player.state();
          const key = `${s?.item?.uri}|${s?.isPaused}`;
          if (key !== last) {
            last = key;
            fn(s);
          }
        } catch (e) {
          clearInterval(timer); // a broken lookup would otherwise rescan every module twice a second
          console.error("[solstice] onChange stopped", e);
        }
      }, 500);
      return () => clearInterval(timer);
    },
  },
};

/** Walk the React tree from Spotify's root for the context value that holds getRegistry. */
function findPlatform(): any {
  for (const el of [document.getElementById("main"), ...Array.from(document.body.children)]) {
    if (!el) continue;
    const key = Object.keys(el).find((k) => k.startsWith("__reactContainer$") || k.startsWith("__reactFiber$"));
    if (!key) continue;
    const stack = [(el as any)[key]];
    while (stack.length) {
      const f = stack.pop();
      const v = f.memoizedProps?.value;
      if (v && typeof v.getRegistry === "function" && typeof v.getSettingsAPI === "function") return v;
      if (f.sibling) stack.push(f.sibling);
      if (f.child) stack.push(f.child);
    }
  }
  return null;
}

function banner(text: string) {
  const el = document.createElement("button");
  el.id = "solstice-banner";
  el.setAttribute("role", "status");
  el.title = "Open Solstice settings";
  el.textContent = text;
  el.style.cssText =
    "position:fixed;bottom:96px;right:16px;z-index:99999;padding:8px 14px;border:0;border-radius:8px;" +
    "background:#f5a623;color:#1a1a1a;font:600 13px system-ui,sans-serif;box-shadow:0 4px 12px #0006;cursor:pointer";
  el.onclick = () => {
    el.remove();
    api.settings();
  };
  document.body.appendChild(el);
  return el;
}

try {
  window.solstice = api;
  const el = banner(`Solstice ${VERSION}`);
  const fail = (why: string) => {
    status = why;
    el.textContent += ` · ${why}`;
  };
  api.ready = new Promise<void>((resolve, reject) => {
    const hookTimeout = setTimeout(() => reject(new Error("hook failed")), 10000);
    // Pushing a fake chunk makes rspack's runtime call our callback with its real require function.
    (self.rspackChunk ||= []).push([
      [Symbol("solstice")],
      {},
      (req: Require) => {
        clearTimeout(hookTimeout);
        api.require = req;
        const started = Date.now();
        const poll = setInterval(() => {
          platform = findPlatform();
          if (platform) {
            clearInterval(poll);
            resolve();
          } else if (Date.now() - started > 30000) {
            clearInterval(poll);
            reject(new Error("platform not found"));
          }
        }, 250);
      },
    ]);
  });
  // Resolve the core services once Spotify has settled, so a broken lookup shows on the banner, not later in an extension.
  api.ready
    .then(() => new Promise((r) => setTimeout(r, 2000)))
    .then(
      () => {
        const missing = CORE_SERVICES.filter((name) => {
          try {
            return !api.service(name);
          } catch {
            return true;
          }
        });
        if (missing.length) return fail(`missing: ${missing.join(", ")}`);
        status = "ready";
        el.textContent += " · ready";
        setTimeout(() => el.remove(), 4000);
      },
      (e) => fail(e.message),
    );
} catch (e) {
  console.error("[solstice]", e);
}

// Hotkeys avoid Spotify's own Alt+Shift set (B like, S liked songs, R sidebar, U friends...); free: A E F G I K O T V W X Z, F5.
// Separate guards: a bad user file or hotkey setup must not take down the API above.
try {
  loadUserFiles();
} catch (e) {
  console.error("[solstice] user files", e);
}
try {
  document.addEventListener("keydown", (e) => {
    if (!e.altKey || !e.shiftKey || e.ctrlKey) return;
    if (e.code === "KeyO") {
      e.preventDefault();
      api.settings();
    } else if (e.code === "F5") {
      e.preventDefault();
      location.reload();
    }
  });
} catch (e) {
  console.error("[solstice] hotkeys", e);
}

export {};
