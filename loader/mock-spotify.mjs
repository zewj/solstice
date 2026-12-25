// Shared by the browser tests: a page with the parts of Spotify the loader touches, and headless Edge driven with real key presses and clicks.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Runs before the loader: the parts of Spotify the loader touches.
export function mock(names, disabled) {
  window.solsticeFiles = names;
  if (disabled && !localStorage.getItem("solstice.disabled")) localStorage.setItem("solstice.disabled", JSON.stringify(disabled));
  const track = { uri: "spotify:track:1", name: "Song", artists: [{ name: "Artist", uri: "spotify:artist:1" }], album: { name: "Album", uri: "spotify:album:1" }, images: [], duration: { milliseconds: 200000 } };
  const any = (own) => new Proxy(own, { get: (o, k) => (k in o ? o[k] : k === "then" ? undefined : () => Promise.resolve({ items: [], contents: [], totalLength: 0 })) });
  const player = any({
    getState: () => ({ item: track, isPaused: true, positionAsOfTimestamp: 0, timestamp: Date.now(), nextItems: [], previousItems: [] }),
    getEvents: () => ({ addListener() {}, removeListener() {} }), getQueue: () => ({ queued: [], nextUp: [] }),
  });
  const m = {}, exports = {}, services = new Map();
  ["PlayerAPI", "PlaybackAPI", "LibraryAPI", "PlaylistAPI", "RootlistAPI", "UserAPI"].forEach((name, i) => {
    const token = Symbol(name);
    exports[i] = { X: token };
    m[i] = new Function(`/* ("${name}") */`);
    services.set(token, name === "PlayerAPI" ? player : any({}));
  });
  window.rspackChunk = { push: ([, , cb]) => cb(Object.assign((id) => exports[id], { m })) };
  const listeners = new Set();
  const history = {
    location: { pathname: "/" },
    push(path) { this.location = { pathname: path }; listeners.forEach((f) => f(this.location)); },
    listen(f) { listeners.add(f); return () => listeners.delete(f); },
  };
  window.spotify = { history, listeners, keys: [] };
  const platform = { getSettingsAPI: () => any({}), getEqualizerAPI: () => any({ getFilters: async () => [] }), getHistory: () => history, getGraphQLLoader: () => async () => ({ data: {} }), getRegistry: () => ({ resolve: (t) => services.get(t) }) };
  document.getElementById("main")["__reactContainer$x"] = { memoizedProps: { value: platform } };
  document.addEventListener("keydown", (e) => spotify.keys.push(e.key)); // Spotify's shortcuts listen here
  // The test's own record of which file registered which command and which ones that file hides, to compare the page with.
  window.registered = { commands: {}, hidden: {} };
  const caller = () => /\/solstice-ext\/([\w.-]+)/.exec(new Error().stack)?.[1];
  let loaderApi;
  Object.defineProperty(window, "solstice", { configurable: true, get: () => loaderApi, set(api) {
    loaderApi = api;
    const { commands, settings } = api;
    const { register } = commands, addSettings = settings.register;
    commands.register = (c) => {
      const file = caller() ?? registered.commands[c.id]?.file;
      registered.commands[c.id] = { file, title: c.title };
      return register(c);
    };
    settings.register = (section) => {
      const file = section.file?.replace(/(\.js)?$/, ".js") ?? caller();
      (registered.hidden[file] ??= {})[section.title ?? ""] = section.hideCommands ?? [];
      return addSettings(section);
    };
  } });
  window.logged = [];
  for (const k of ["error", "warn"]) {
    const real = console[k];
    console[k] = (...a) => (logged.push(a.map((x) => x?.stack ?? String(x)).join(" ")), real.apply(console, a));
  }
}
/** `before`: script that runs ahead of the loader. */
export const html = ({ bars = true, disabled, list, before = "", css = "" }) => `<!DOCTYPE html><html lang="en" class="encore-dark-theme"><meta charset="utf-8"><title>Mock Spotify</title><style>
:root{--background-base:#121212;--background-highlight:#1f1f1f;--background-elevated-base:#1f1f1f;--background-elevated-highlight:#2a2a2a;--text-base:#fff;--text-subdued:#b3b3b3;--essential-subdued:#7c7c7c;--essential-bright-accent:#1ed760;--decorative-subdued:#292929}
*{box-sizing:inherit}button{color:var(--text-subdued);padding:0}ul{list-style:none}
body{margin:0;min-width:800px;height:100vh;overflow:hidden;background:#000;color:#fff;font-family:"Segoe UI",sans-serif}
.g{display:grid;height:100vh;grid-template:64px 1fr 80px/280px 1fr;gap:0 8px}.n{grid-column:1/-1;display:flex;align-items:center;gap:8px;padding:0 200px}.s,.m{background:#121212;border-radius:8px;padding:16px}.p{grid-column:1/-1;padding:24px}${css}</style>
<div id="main"><div class="g">${bars ? `<div class="n" data-testid="global-nav-bar"><button data-testid="home-button">Home</button><input id="q" aria-label="Search"></div>` : "<div class=n></div>"}
<nav class="s">Your Library</nav><main class="m Root__main-view"><button id="under">Play album</button></main>${bars ? `<div><aside class="p" data-testid="now-playing-bar"><button data-testid="control-button-queue">Queue</button> <button id="playpause">Play</button></aside></div>` : ""}</div></div>
<script>(${mock})(${JSON.stringify(list)},${JSON.stringify(disabled ?? null)});${before}</script><script src="/solstice.js"></script></html>`;

/** Runs `test` with the helpers below and reports. `shots`: folder for screenshots, or nothing. */
export async function withEdge(base, server, shots, test) {
  const exe = ["Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "Program Files/Microsoft/Edge/Application/msedge.exe", "Program Files/Google/Chrome/Application/chrome.exe"]
    .map((p) => `C:/${p}`).find(existsSync);
  const profile = mkdtempSync(join(tmpdir(), "solstice-page-test-"));
  const edge = spawn(exe, ["--headless=new", "--disable-gpu", "--no-first-run", "--hide-scrollbars", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1",
    `--user-data-dir=${profile}`, "--remote-debugging-port=0", "about:blank"], { stdio: "ignore" });
  const results = [];
  const check = (name, ok, got) => {
    results.push(!!ok);
    if (!ok) console.error("FAIL", got === undefined ? name : `${name} (got ${JSON.stringify(got)})`); // at once: a later step may hang
  };
  const is = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), got);
  const thrown = [];
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  try {
    const portFile = join(profile, "DevToolsActivePort");
    for (let i = 0; i < 1000 && !(existsSync(portFile) && readFileSync(portFile, "utf8").includes("\n")); i++) await wait(10);
    const port = readFileSync(portFile, "utf8").split("\n")[0];
    const target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page");
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
    const waiting = new Map();
    let id = 0;
    ws.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      waiting.get(m.id)?.(m);
      if (m.method === "Runtime.exceptionThrown") thrown.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    };
    const cdp = (method, params = {}) => new Promise((r, j) => {
      waiting.set(++id, (m) => (m.error ? j(new Error(`${method}: ${m.error.message}`)) : r(m.result)));
      ws.send(JSON.stringify({ id, method, params }));
    });
    const run = async (expression) => {
      const r = await cdp("Runtime.evaluate", { expression: `(async()=>{${/^\s*(return|const|let|for|if)\b|;/.test(expression) ? expression : `return ${expression}`}})()`, awaitPromise: true, returnByValue: true, userGesture: true });
      if (r.exceptionDetails) throw new Error(`${expression}: ${r.exceptionDetails.exception?.description}`);
      return r.result.value;
    };
    // A frame and a task in the page: its handlers for the last input, their promises and the layout are done, however slow the machine.
    const settle = () => run(`await new Promise(r=>requestAnimationFrame(()=>setTimeout(r)))`).catch(() => {}); // the page may be reloading
    // For what takes the page longer (files, timers). Gives up after 10 s, so the check that follows reports what is wrong.
    const until = async (expression) => {
      for (const end = Date.now() + 10000; Date.now() < end; await wait(10)) if (await run(expression).catch(() => false)) return;
      console.error("gave up waiting for", expression, new Error().stack.match(/\w+\.test\.mjs:\d+/g)?.at(-1), await run(`document.querySelector(".solp-detail")?.textContent.slice(0, 300)`).catch(() => ""));
    };
    const CODES = { Escape: 27, Tab: 9, Enter: 13, " ": 32, ArrowDown: 40, ArrowUp: 38, End: 35, Home: 36 };
    const send = async (key, modifiers = 0, code = key === " " ? "Space" : key) => {
      const e = { key, code, modifiers, windowsVirtualKeyCode: CODES[key] ?? key.toUpperCase().charCodeAt(0) };
      await cdp("Input.dispatchKeyEvent", { type: "keyDown", ...e, ...(key === "Enter" ? { text: "\r" } : key.length === 1 && !modifiers ? { text: key } : {}) });
      await cdp("Input.dispatchKeyEvent", { type: "keyUp", ...e });
    };
    const press = async (...key) => { await send(...key); await settle(); };
    const type = async (text) => { for (const c of text) await send(c); await settle(); };
    const click = async (sel, n = 0) => {
      const p = await run(`const el=[...document.querySelectorAll(${JSON.stringify(sel)})].filter(e=>e.offsetParent!==null||e.getClientRects().length)[${n}]; if(!el) throw new Error("nothing to click: "+${JSON.stringify(sel)}); el.scrollIntoView({block:"nearest"}); const r=el.getBoundingClientRect(), x=r.x+r.width/2, y=r.y+r.height/2, top=document.elementFromPoint(x,y); if(!el.contains(top)) throw new Error("covered by "+(top?.id||top?.className||top?.tagName)+": "+${JSON.stringify(sel)}); return [x,y]`);
      for (const type of ["mousePressed", "mouseReleased"]) await cdp("Input.dispatchMouseEvent", { type, x: p[0], y: p[1], button: "left", clickCount: 1 });
      await settle();
    };
    const clickText = async (sel, text) => {
      await run(`document.querySelectorAll("[data-hit]").forEach(e=>e.removeAttribute("data-hit")); const el=[...document.querySelectorAll(${JSON.stringify(sel)})].find(e=>e.textContent===${JSON.stringify(text)}&&e.getClientRects().length); if(!el) throw new Error("no "+${JSON.stringify(text)}); el.dataset.hit=""`);
      await click("[data-hit]");
    };
    const size = async (width, height) => {
      await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
      await settle();
      await settle();
    };
    // Every plugin file has run (they hold back the load event) and no command was added for 150 ms. The startup banner,
    // which would cover the reload bar for 4 s, is taken away.
    const started = async () => {
      await until(`document.readyState==="complete" && !!window.solstice`);
      await run(`await solstice.ready; for (let n=-1,since=0; performance.now()-since<150; await new Promise(r=>setTimeout(r,10))) { const now=solstice.commands.list().length; if (now!==n) { n=now; since=performance.now(); } } document.getElementById("solstice-banner")?.remove()`);
    };
    const go = async (path) => {
      await cdp("Page.navigate", { url: base + path });
      await started();
    };
    const shot = async (name) => {
      if (!shots) return;
      mkdirSync(shots, { recursive: true });
      await wait(150);
      writeFileSync(join(shots, `${name}.png`), Buffer.from((await cdp("Page.captureScreenshot")).data, "base64"));
    };
    const row = (file) => `const r=[...document.querySelectorAll(".solp-row")].find(r=>r.querySelector("input").getAttribute("aria-label")===${JSON.stringify(file)});`;
    const pick = async (title) => {
      await run(`${row(title)} if(!r) throw new Error("no row "+${JSON.stringify(title)}); r.querySelector("button").dataset.pick=""`);
      await click("[data-pick]");
      await run(`document.querySelector("[data-pick]")?.removeAttribute("data-pick")`);
    };
    const described = () => until(`document.querySelector(".solp-row") && !document.querySelector("[data-solstice-page]").textContent.includes("Reading description")`);
    const open = `!!document.querySelector("[data-solstice-page]")`;
    const heading = `document.querySelector(".solp-title h3").textContent`;
    const actions = `[...document.querySelectorAll(".solp-actions button")].map(b=>b.textContent)`;
    const overflow = `const w=innerWidth; return [...document.querySelectorAll("[data-solstice-page] *")].filter(e=>{const r=e.getBoundingClientRect(); return r.width&&r.right>w+1&&!e.closest(".solp-pick")}).map(e=>e.className||e.tagName)`;

    await cdp("Page.enable");
    await cdp("Runtime.enable");
    await test({ cdp, run, settle, until, press, send, type, click, clickText, size, started, go, shot, pick, row, described, open, heading, actions, overflow, check, is, wait, thrown });
    ws.close();
  } catch (e) {
    console.error(thrown.at(-1));
    check(`threw: ${e.stack}`, false);
  }

  const exited = new Promise((r) => (edge.exitCode === null ? edge.once("exit", r) : r()));
  edge.kill();
  await exited;
  server.closeAllConnections();
  server.close();
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch {} // Edge's helpers can hold a file a moment longer; it's only a temp profile
  const failed = results.filter((ok) => !ok);
  console.log(`${results.length - failed.length}/${results.length} passed`);
  process.exitCode = failed.length ? 1 : 0;
}
