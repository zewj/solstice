// Dev tool, read-only: copy into %APPDATA%\solstice\extensions to get a report on Spotify's internals after an update.
// It reads factory source text and walks the React tree. The only factories it runs are the small service-token modules.
(() => {
  const MAX_FIBERS = 200000;

  function methodNames(obj) {
    const names = new Set();
    for (let o = obj; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
      for (const k of Object.getOwnPropertyNames(o)) {
        try {
          if (typeof obj[k] === "function" && k !== "constructor") names.add(k);
        } catch {}
      }
    }
    return [...names];
  }

  function probeModules() {
    const req = window.solstice && window.solstice.require;
    if (!req) return { hook: "failed" };
    const ids = Object.keys(req.m);
    let withSource = 0;
    const hits = {};
    const WORDS = ["skipToNext", "PlayerAPI", "addToQueue", "QueueAPI", "PlaybackAPI", "LibraryAPI", "getRegistry", "PlaylistAPI"];
    for (const word of WORDS) hits[word] = [];
    for (const id of ids) {
      let src = "";
      try {
        src = Function.prototype.toString.call(req.m[id]);
      } catch {}
      if (src.length > 40 && !src.includes("[native code]")) withSource++;
      for (const word in hits) {
        const at = src.indexOf(word);
        if (hits[word].length < 4 && at >= 0) hits[word].push(id + ": " + src.slice(Math.max(0, at - 120), at + 120));
      }
    }
    return { hook: "ok", modules: ids.length, factoriesWithSource: withSource, sourceHits: hits };
  }

  function findRootFiber() {
    for (const el of [document.getElementById("main"), ...document.body.children]) {
      if (!el) continue;
      const key = Object.keys(el).find((k) => k.startsWith("__reactContainer$") || k.startsWith("__reactFiber$"));
      if (key) return el[key];
    }
    return null;
  }

  function probeReact() {
    const root = findRootFiber();
    if (!root) return { react: "no root found" };
    const candidates = [];
    const seen = new Set();
    let visited = 0;
    const stack = [root];
    while (stack.length && visited < MAX_FIBERS) {
      const f = stack.pop();
      visited++;
      const value = f.memoizedProps && f.memoizedProps.value;
      if (value && typeof value === "object" && !seen.has(value)) {
        seen.add(value);
        const methods = methodNames(value);
        const apiKeys = Object.keys(value).filter((k) => /API$|Api$/.test(k) || /^get\w+API$/.test(k));
        const interesting = methods.filter((m) => /skip|^play|pause|resume|queue|seek|^get\w*API/i.test(m));
        if (methods.includes("getSettingsAPI")) {
          // The platform object: list everything on it, and the methods of each object it holds.
          const shape = {};
          for (const k of [...new Set([...Object.keys(value), ...methods])]) {
            let v;
            try { v = value[k]; } catch { shape[k] = "(throws)"; continue; }
            shape[k] = typeof v === "function" ? "fn" : v && typeof v === "object" ? methodNames(v).slice(0, 25).join(",") || "object" : typeof v;
          }
          candidates.push({ platform: shape });
        } else if (candidates.length < 25 && (interesting.length || apiKeys.length)) {
          candidates.push({ fiberType: typeof f.type === "string" ? f.type : f.type?.displayName || f.type?.name || "?", methods: interesting.slice(0, 40), apiKeys: apiKeys.slice(0, 40) });
        }
      }
      if (f.sibling) stack.push(f.sibling);
      if (f.child) stack.push(f.child);
    }
    return { react: "ok", fibersVisited: visited, candidates };
  }

  function show(report) {
    const text = JSON.stringify(report, null, 1);
    const panel = document.createElement("div");
    panel.style.cssText =
      "position:fixed;top:60px;right:16px;width:460px;max-height:70vh;z-index:99999;display:flex;flex-direction:column;gap:8px;" +
      "padding:12px;border-radius:8px;background:#121212;color:#fff;font:12px ui-monospace,monospace;box-shadow:0 6px 24px #000a";
    const area = document.createElement("textarea");
    area.value = text;
    area.readOnly = true;
    area.setAttribute("aria-label", "Solstice probe report");
    area.style.cssText = "flex:1;min-height:300px;background:#222;color:#eee;border:0;padding:8px;font:inherit";
    const row = document.createElement("div");
    row.style.cssText = "display:flex;gap:8px";
    const btn = (label, fn) => {
      const b = document.createElement("button");
      b.textContent = label;
      b.style.cssText = "padding:6px 12px;border:0;border-radius:6px;background:#f5a623;color:#111;font-weight:700;cursor:pointer";
      b.onclick = fn;
      row.appendChild(b);
      return b;
    };
    const copy = btn("Copy report", async () => {
      area.select();
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        document.execCommand("copy");
      }
      copy.textContent = "Copied";
    });
    btn("Close", () => panel.remove());
    panel.append("Solstice probe", area, row);
    document.body.appendChild(panel);
  }

  // Round 3: check the solstice.* API built from rounds 1-2.
  async function probeApi() {
    const out = {};
    try {
      await window.solstice.ready;
      out.ready = true;
    } catch (e) {
      return { ready: String(e) };
    }
    for (const name of ["PlayerAPI", "PlaybackAPI", "LibraryAPI", "PlaylistAPI"]) {
      try {
        out[name] = methodNames(window.solstice.service(name)).sort().join(",");
      } catch (e) {
        out[name] = "ERROR " + e.message;
      }
    }
    try {
      const req = window.solstice.require;
      for (const name of ["LibraryAPI", "PlaylistAPI"]) {
        const ids = window.solstice.findSource(new RegExp(`\\(\\s*"${name}"\\s*\\)`));
        out[name + "Modules"] = ids.map((id) => {
          const size = Function.prototype.toString.call(req.m[id]).length;
          if (size > 20000) return `${id} size=${size} (app code, not run)`; // same limit as the loader's TOKEN_MODULE_MAX
          const ex = req(id) || {};
          const kinds = Object.entries(ex).map(([k, v]) => `${k}:${typeof v}${typeof v === "symbol" ? "=" + v.description : v && typeof v === "object" ? "{" + Object.keys(v).slice(0, 4) + "}" : ""}`);
          return `${id} size=${size} exports=${kinds.join(" ")}`;
        });
      }
      const ev = window.solstice.player.api.getEvents();
      out.playerEvents = methodNames(ev).join(",") + " | own: " + Object.keys(ev).join(",");
      for (const k of Object.keys(ev)) {
        const v = ev[k];
        if (v && typeof v === "object") out["playerEvents." + k] = (v instanceof Map ? [...v.keys()] : Object.keys(v)).slice(0, 20).join(",");
      }
    } catch (e) {
      out.extra = "ERROR " + e.message;
    }
    try {
      const s = window.solstice.player.state();
      out.stateKeys = Object.keys(s || {}).join(",");
      out.itemKeys = Object.keys(s?.item || {}).join(",");
      out.nowPlaying = s?.item ? `${s.item.name} (${s.item.uri}) paused=${s.isPaused}` : "nothing";
    } catch (e) {
      out.state = "ERROR " + e.message;
    }
    return out;
  }

  setTimeout(async () => {
    const report = { banner: document.getElementById("solstice-banner")?.textContent || "(gone)", spotify: navigator.userAgent };
    for (const [key, probe] of [["modules", probeModules], ["react", probeReact], ["api", probeApi]]) {
      try {
        report[key] = await probe();
      } catch (e) {
        report[key] = "ERROR " + e;
      }
    }
    show(report);
  }, 8000);
})();
