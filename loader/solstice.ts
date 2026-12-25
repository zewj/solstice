// Injected into Spotify's xpui by `solstice apply`. Must never break Spotify: everything is guarded.
//
// How Spotify 1.3.x is wired (from the probe): a React context holds a "platform" object whose
// getRegistry().resolve(token) returns its services (PlayerAPI, LibraryAPI, ...). Each token is made in
// a tiny module like `let r=(0,i(62359).u)("PlayerAPI")`. We find those modules by their source text,
// so nothing depends on minified names or module ids.

import { loadCustomCss, setCustomCssOn } from "./custom-css";
import { openCustomCss, openPage, openPlugin, type Page, setHost, togglePage } from "./page";
import { mountNavButton } from "./plugins";
import { loadUserFiles, registerSettings } from "./settings";
import { refreshThemes } from "./themes";
import { button, changed, commands, confirmDialog, dialog, injectStyles, openPalette, storage, toast } from "./ui";

type Require = ((id: string | number) => any) & { m: Record<string, Function> };

declare global {
  interface Window {
    rspackChunk?: any[];
    solstice?: typeof api;
  }
}

const VERSION = "0.8.0";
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

  /**
   * Run one of Spotify's own GraphQL operations by name, e.g. graphql("getAlbum", { uri, locale: "", offset: 0, limit: 50 }).
   * The patcher records every operation's hash (window.solsticeGql); a plain {name, operation, sha256Hash} works as
   * the definition (checked live), so no Spotify code has to be loaded. Returns Spotify's raw { data, errors }.
   */
  async graphql(name: string, variables: Record<string, unknown>): Promise<any> {
    if (!platform) throw new Error("solstice: not ready yet, await solstice.ready");
    let op: [string, string] | undefined = (window as any).solsticeGql?.[name];
    if (!op && /^\w+$/.test(name)) {
      // Some operations (getAlbum...) live in Spotify's built-in V8 snapshot, not xpui.spa: read them from module source.
      const re = new RegExp(`"${name}","(query|mutation)","([0-9a-f]{64})"`);
      for (const id of api.findSource(re)) {
        const m = Function.prototype.toString.call(api.require!.m[id]).match(re);
        if (m) op = [m[1], m[2]];
      }
      if (op) ((window as any).solsticeGql ||= {})[name] = op; // scan once per name
    }
    if (!op) throw new Error(`solstice: no GraphQL operation named ${name}`);
    return platform.getGraphQLLoader()({ name, operation: op[0], sha256Hash: op[1], value: null }, variables);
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

  /** Plugin building blocks: commands for the palette, per-plugin storage, toast and dialog. */
  commands,
  storage,
  ui: { toast, dialog, button, confirm: confirmDialog, palette: openPalette },

  /**
   * settings() opens the Solstice page at "Shortcuts & about", settings("file.js") at that plugin. settings.register({ fields | render, ... }) adds settings to
   * the calling plugin's page: see Section in settings.ts and the README.
   */
  settings: Object.assign((plugin?: string): Page => (plugin ? openPlugin(plugin) : openPage("about")), { register: registerSettings }),

  /** Open the Solstice page at the plugins. Does nothing while a Solstice dialog is open: the page would be stuck behind it. */
  plugins(): Page | undefined {
    if (!document.querySelector("dialog.sol[open]")) return openPage("plugins");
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
     * shortcut: one shared 500 ms getState poll for all subscribers; switch to Spotify's player events once confirmed live.
     */
    onChange(fn: (state: any) => void): () => void {
      const sub = { fn, last: "" };
      watchers.add(sub);
      watchTimer ??= setInterval(pollWatchers, 500);
      return () => {
        watchers.delete(sub);
        if (!watchers.size) clearInterval(watchTimer), (watchTimer = undefined), (watchErrors = 0);
      };
    },
  },
};

// One timer for every onChange subscriber (16+ plugins), not one each.
const watchers = new Set<{ fn: (state: any) => void; last: string }>();
let watchTimer: ReturnType<typeof setInterval> | undefined;
let watchErrors = 0;
function pollWatchers() {
  let s: any;
  try {
    s = api.player.state();
  } catch (e) {
    // A player re-init can fail a few ticks. After that keep the subscribers but retry slowly, so they work again once it's back.
    if (++watchErrors === 5) {
      clearInterval(watchTimer);
      watchTimer = setInterval(pollWatchers, 10000);
      console.error("[solstice] onChange: no player state, retrying every 10 s", e);
    }
    return;
  }
  if (watchErrors >= 5) {
    clearInterval(watchTimer);
    watchTimer = setInterval(pollWatchers, 500);
  }
  watchErrors = 0;
  const key = `${s?.item?.uri}|${s?.isPaused}`;
  for (const w of watchers) {
    if (w.last === key) continue;
    w.last = key;
    try {
      w.fn(s);
    } catch (e) {
      console.error("[solstice] onChange callback failed", e); // the extension's bug; keep watching
    }
  }
}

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
  el.type = "button";
  el.id = "solstice-banner";
  el.title = "Open Solstice";
  el.textContent = text;
  el.style.cssText =
    "position:fixed;bottom:96px;right:16px;z-index:99999;padding:8px 14px;border:0;border-radius:8px;" +
    "background:var(--essential-bright-accent,#1ed760);color:#000;font-family:inherit;font-size:13px;font-weight:700;" +
    "box-shadow:0 4px 12px #0006;cursor:pointer";
  el.onclick = () => {
    el.remove();
    api.settings();
  };
  document.body.appendChild(el);
  return el;
}

/** Remove the banner once it's not being hovered or focused (removing a focused element drops focus to <body>). */
function dismiss(el: HTMLElement) {
  if (!el.isConnected) return;
  // An open dialog makes the banner inert (never :focus) yet may return focus to it on close.
  if (el.matches(":focus,:hover") || document.querySelector("dialog.sol[open]")) setTimeout(() => dismiss(el), 1000);
  else el.remove();
}

try {
  window.solstice = api;
  // ready is set before anything that can throw, so `await solstice.ready` never passes on a broken start.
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
        // Ready means extensions can use the player right away: platform found AND PlayerAPI resolves.
        const poll = setInterval(() => {
          let player = false;
          try {
            platform ||= findPlatform();
            player = !!(platform && api.service("PlayerAPI"));
          } catch {
            // registry not filled yet; keep polling
          }
          if (player) {
            clearInterval(poll);
            resolve();
          } else if (Date.now() - started > 30000) {
            clearInterval(poll);
            reject(new Error(platform ? "player not found" : "platform not found"));
          }
        }, 250);
      },
    ]);
  });
  setHost({ version: VERSION, status: () => status, platform: () => platform });
  injectStyles();
  const el = banner(`Solstice ${VERSION}`);
  const fail = (why: string) => {
    status = `couldn't start (${why})`;
    changed();
    el.textContent = "Solstice couldn't start. Click for details";
  };
  // Check the other core services too, so a broken lookup shows on the banner, not later in an extension.
  api.ready.then(
      () => {
        const missing = CORE_SERVICES.filter((name) => {
          try {
            return !api.service(name);
          } catch {
            return true;
          }
        });
        if (missing.length) return fail(`missing ${missing.join(", ")}`);
        status = "running";
        changed();
        el.textContent += " is running";
        setTimeout(() => dismiss(el), 4000);
      },
      (e) => fail(e.message),
    );
} catch (e) {
  console.error("[solstice]", e);
}

commands.register({ id: "solstice.settings", title: "Solstice: shortcuts & about", keywords: "settings version hotkeys", run: () => api.settings() });
commands.register({ id: "solstice.plugins", title: "Solstice: plugins", keywords: "settings actions", run: () => api.plugins() });
commands.register({ id: "solstice.themes", title: "Solstice: themes", run: () => openPage("themes") });
commands.register({ id: "solstice.custom-css", title: "Custom CSS: edit", keywords: "style theme quickcss", run: () => void openCustomCss() });
for (const [on, word] of [[false, "off"], [true, "on"]] as const) {
  commands.register({
    id: `solstice.custom-css.${word}`,
    title: `Custom CSS: turn ${word}`,
    keywords: "style disable broken fix",
    run() {
      setCustomCssOn(on);
      toast(`Custom CSS is ${word}.`);
    },
  });
}
commands.register({ id: "solstice.reload", title: "Solstice: reload Spotify", run: () => location.reload() });
// Hotkeys avoid Spotify's own Alt+Shift set (B like, S liked songs, R sidebar, U friends...); free: A E F G I K O T V W X Z, F5.
// Separate guards: a bad user file or hotkey setup must not take down the API above.
try {
  loadUserFiles();
} catch (e) {
  console.error("[solstice] user files", e);
}
try {
  loadCustomCss();
} catch (e) {
  console.error("[solstice] custom CSS", e);
}
if ((window as any).solsticeBridge) void refreshThemes(); // the spa can hold older CSS than the folder
try {
  mountNavButton();
} catch (e) {
  console.error("[solstice] nav button", e);
}
try {
  document.addEventListener("keydown", (e) => {
    if (!e.altKey || !e.shiftKey || e.ctrlKey || e.repeat) return; // a held key would stack dialogs or reload-loop
    const open = document.querySelector("dialog.sol[open]"); // a second press must not stack dialogs
    if (e.code === "KeyO" && !open) {
      e.preventDefault();
      togglePage();
    } else if (e.code === "KeyK" && !open) {
      e.preventDefault();
      openPalette();
    } else if (e.code === "F5") {
      e.preventDefault();
      location.reload();
    }
  });
} catch (e) {
  console.error("[solstice] hotkeys", e);
}

/**
 * Local bridge (solstice-watch.exe): global hotkeys and `solstice next` arrive through a long poll, and now-playing
 * goes back for OBS. Port and token are written into this file by the patcher.
 */
function startBridge(bridge: { port: number; token: string }) {
  const base = `http://127.0.0.1:${bridge.port}`;
  const headers = { "X-Solstice-Token": bridge.token };
  const p = api.player;
  const run: Record<string, () => unknown> = {
    play: p.resume,
    pause: p.pause,
    toggle: () => (p.state()?.isPaused ? p.resume() : p.pause()),
    next: p.next,
    prev: p.previous,
    "themes-changed": refreshThemes,
  };
  let sent = "";
  let lost = false; // no answer since the last good poll
  let down = false; // watcher unreachable: don't post on every player update until a poll succeeds
  let posting = false; // one post at a time: parallel ones can arrive out of order and leave an old track on OBS
  const report = () => {
    if (down || posting) return;
    try {
      const s = p.state();
      const it = s?.item;
      const img = it?.images?.find((i: any) => i.label === "large") ?? it?.images?.[0];
      const body = new URLSearchParams({
        title: it?.name ?? "",
        artist: (it?.artists ?? []).map((a: any) => a.name).join(", "),
        album: it?.album?.name ?? "",
        cover: String(img?.url ?? "").replace(/^spotify:image:/, "https://i.scdn.co/image/"),
        uri: it?.uri ?? "",
        playing: String(!!it && !s.isPaused),
      }).toString();
      if (body === sent) return;
      sent = body;
      posting = true;
      fetch(`${base}/nowplaying`, { method: "POST", headers, body, signal: AbortSignal.timeout(10000) })
        .then((r) => r.ok, () => false)
        .then((ok) => {
          posting = false;
          if (ok) report(); // send what changed meanwhile
          else sent = ""; // retried by the next report
        });
    } catch (e) {
      console.error("[solstice] bridge now-playing", e);
    }
  };
  try {
    p.api.getEvents().addListener("update", report);
  } catch {
    p.onChange(report); // event API moved: fall back to polling
  }
  (async () => {
    for (;;) {
      down = false; // let this report through: it doubles as the reconnect probe
      report(); // also catches changes missed while the window was hidden, and refills a restarted watcher
      try {
        // The watcher holds a poll 25 s; a hung one must not stop the loop for good.
        const r = await fetch(`${base}/events`, { headers, signal: AbortSignal.timeout(35000) });
        if (!r.ok) throw new Error(`bridge answered ${r.status}`);
        if (lost) void refreshThemes(); // files may have changed while it was away
        lost = false;
        down = false;
        for (const verb of await r.json()) {
          // Not awaited: a Spotify promise that never settles must not block later commands.
          Promise.resolve()
            .then(() => run[verb]?.())
            .catch((e) => console.error("[solstice] bridge command", verb, e));
        }
      } catch {
        down = lost = true;
        sent = ""; // a restarted watcher has no track yet: post it again once it's back
        await new Promise((r) => setTimeout(r, 5000)); // watcher not running: retry slowly
      }
    }
  })();
}

const bridge = (window as any).solsticeBridge;
if (bridge) api.ready.then(() => startBridge(bridge)).catch((e) => console.error("[solstice] bridge", e));

export {};
