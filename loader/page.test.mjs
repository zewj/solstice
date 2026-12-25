// node loader/page.test.mjs [folder for screenshots]: the Solstice page in headless Edge, on a mock Spotify with the real plugin files.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { entry } from "./plugin-meta.ts";

const shots = process.argv[2];
const root = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const loader = buildSync({ entryPoints: [root("loader/solstice.ts")], bundle: true, format: "iife", target: "chrome120", write: false }).outputFiles[0].text;

const files = {
  "zz-broken.js": `// Broken one: throws at startup.\nthrow new Error("no such <b>thing</b>");`,
  "zz-dim.css": `/* Dim: changes one color. */\nbody{--mark:dim}`,
  "zz-dusk.css": `/* Dusk: changes the same color, later. */\nbody{--mark:dusk}`,
  "zz-fields.js": `// Field sampler: one of each settings field.
(async () => {
  await solstice.ready;
  await new Promise((r) => setTimeout(r, 30));
  const v = (window.values = { on: true, mode: "b", minutes: 9, volume: 40, name: "x", list: "one", key: "hunter2", at: "07:30" });
  const bind = (k) => ({ get: async () => v[k], set: async (x) => { await 0; v[k] = x; } });
  window.section = {
    fields: [
      { type: "toggle", label: "Fade in", help: "Starts quietly.", ...bind("on") },
      { type: "select", label: "Mode", options: async () => ["a", { value: "b", label: "Bee" }, { value: 3, label: "Three" }], ...bind("mode") },
      { type: "number", label: "Snooze", min: 1, max: 60, unit: "minutes", ...bind("minutes") },
      { type: "range", label: "Volume", min: 0, max: 100, step: 5, unit: "%", ...bind("volume") },
      { type: "text", label: "Name", suggestions: ["Ann", "Bo"], get: () => v.name, set: (x) => { if (x === "bad") throw new Error("that name is taken"); v.name = x.trim(); } },
      { type: "textarea", label: "Words to skip", help: "One per line.", ...bind("list") },
      { type: "secret", label: "Access token", ...bind("key") },
      { type: "time", label: "Alarm", ...bind("at") },
      { type: "button", label: "Connection", button: "Send test", run: async () => { v.name = "from test"; return "Sent."; } },
    ],
    render: (box) => { box.append("Custom part"); return () => (window.cleaned = (window.cleaned ?? 0) + 1); },
    hideCommands: ["zz.flip"],
  };
  window.handle = solstice.settings.register(section);
  solstice.commands.register({ id: "zz.flip", title: "Field sampler: flip", run() {} });
  solstice.commands.register({ id: "zz.rename", title: "Field sampler: rename", run: () => { v.name = "renamed"; } });
  solstice.commands.register({ id: "zz.dialog", title: "Field sampler: ask", run: () => solstice.ui.dialog({ title: "Hello", body: "x" }) });
  solstice.commands.register({ id: "zz.fail", title: "Field sampler: fail", run: async () => { throw new Error("nope"); } });
  solstice.commands.register({ id: "zz.go", title: "Field sampler: go to an artist", run: () => solstice.platform.getHistory().push("/artist/1") });
})();`,
};
for (const dir of ["plugins", "examples"]) {
  for (const f of readdirSync(root(dir)).filter((n) => /(?<!\.test)\.(js|css)$/.test(n))) files[f] = readFileSync(root(`${dir}/${f}`), "utf8");
}
const names = [...Object.keys(files), "zz-gone.js"].sort();

// Runs before the loader: the parts of Spotify the loader touches.
function mock(names, disabled) {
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
const html = (bars, disabled, list = names) => `<!DOCTYPE html><html lang="en" class="encore-dark-theme"><meta charset="utf-8"><title>Mock Spotify</title><style>
:root{--background-base:#121212;--background-highlight:#1f1f1f;--background-elevated-base:#1f1f1f;--background-elevated-highlight:#2a2a2a;--text-base:#fff;--text-subdued:#b3b3b3;--essential-subdued:#7c7c7c;--essential-bright-accent:#1ed760;--decorative-subdued:#292929}
*{box-sizing:inherit}button{color:var(--text-subdued);padding:0}ul{list-style:none}
body{margin:0;min-width:800px;height:100vh;overflow:hidden;background:#000;color:#fff;font-family:"Segoe UI",sans-serif}
.g{display:grid;height:100vh;grid-template:64px 1fr 80px/280px 1fr;gap:0 8px}.n{grid-column:1/-1;display:flex;align-items:center;gap:8px;padding:0 200px}.s,.m{background:#121212;border-radius:8px;padding:16px}.p{grid-column:1/-1;padding:24px}</style>
<div id="main"><div class="g">${bars ? `<div class="n" data-testid="global-nav-bar"><button data-testid="home-button">Home</button><input id="q" aria-label="Search"></div>` : "<div class=n></div>"}
<nav class="s">Your Library</nav><main class="m Root__main-view"><button id="under">Play album</button></main>${bars ? `<div><aside class="p" data-testid="now-playing-bar"><button data-testid="control-button-queue">Queue</button> <button id="playpause">Play</button></aside></div>` : ""}</div></div>
<script>(${mock})(${JSON.stringify(list)},${JSON.stringify(disabled)})</script><script src="/solstice.js"></script></html>`;

const server = createServer((req, res) => {
  const path = req.url.split("?")[0];
  const file = path.replace("/solstice-ext/", "");
  if (path === "/solstice.js") return res.setHeader("content-type", "text/javascript").end(loader);
  if (path.startsWith("/solstice-ext/")) {
    if (!files[file]) return res.writeHead(404).end();
    return res.setHeader("content-type", file.endsWith(".css") ? "text/css" : "text/javascript; charset=utf-8").end(files[file]);
  }
  res.setHeader("content-type", "text/html; charset=utf-8");
  const kept = names.filter((n) => !n.startsWith("zz-"));
  if (path === "/nobars") return res.end(html(false, []));
  if (path === "/empty") return res.end(html(true, [], []));
  if (path === "/shots") return res.end(html(true, ["compact-mode.js", "vim-keys.js", "devtools.js", "webhooks.js", "home-assistant.js", "history.js"], [...kept, "zz-dusk.css"]));
  res.end(html(true, ["zz-dim.css", "vim-keys.js"]));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

const exe = ["Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "Program Files/Microsoft/Edge/Application/msedge.exe", "Program Files/Google/Chrome/Application/chrome.exe"]
  .map((p) => `C:/${p}`).find(existsSync);
const profile = mkdtempSync(join(tmpdir(), "solstice-page-test-"));
const edge = spawn(exe, ["--headless=new", "--disable-gpu", "--no-first-run", "--hide-scrollbars", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1",
  `--user-data-dir=${profile}`, "--remote-debugging-port=0", "about:blank"], { stdio: "ignore" });
const results = [];
const check = (name, ok, got) => results.push([got === undefined || ok ? name : `${name} (got ${JSON.stringify(got)})`, !!ok]);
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
  await size(1440, 900);
  await go("/");

  // Opening, placement, keyboard isolation, closing
  await click("#solstice-nav-plugins");
  check("top-bar button opens the page", await run(open));
  await described();
  is("it sits between the bars", await run(`const r=document.querySelector(".solp").getBoundingClientRect(); return [r.top, Math.round(r.bottom), r.width]`), [64, 820, 1440]);
  check("search has focus", await run(`document.activeElement.type==="search"`));
  check("covered area is out of reach, the bars are not", await run(`document.querySelector(".m").inert && document.querySelector(".s").inert && !document.querySelector(".n").inert && !document.querySelector(".p").closest("[inert]")`));
  await type("zzzq");
  is("no match is explained", await run(`document.querySelector(".solp-empty p").textContent`), "Nothing matches “zzzq”.");
  is("typing doesn't reach Spotify's shortcuts", await run(`spotify.keys`), []);
  await clickText(".solp-empty button", "Show all plugins");
  check("Show all plugins clears the search", await run(`document.querySelector(".solp-empty").hidden && document.activeElement.value===""`));
  await type("zzzq");
  await press("Escape");
  check("Esc clears the search first", (await run(open)) && (await run(`document.activeElement.value===""`)));
  await press("Escape");
  check("Esc closes and focus returns to the button", !(await run(open)) && (await run(`document.activeElement.id==="solstice-nav-plugins" && !document.querySelector("[inert]")`)));
  await press("O", 9, "KeyO");
  check("Alt+Shift+O opens", await run(open));
  await press("O", 9, "KeyO");
  check("and closes, also from the search field", !(await run(open)));
  await click("#solstice-nav-plugins");
  await click("#playpause");
  check("playback controls work with the page open", (await run(open)) && (await run(`document.activeElement.id==="playpause"`)));
  await click('[data-testid="control-button-queue"]');
  check("Queue closes the page", !(await run(open)));
  await click("#solstice-nav-plugins");
  await click("#q");
  await run(`spotify.history.push("/search")`);
  check("navigating closes the page and leaves focus in Spotify's search", !(await run(open)) && (await run(`document.activeElement.id==="q" && spotify.listeners.size===0`)));

  // Attribution on the real files
  await click("#solstice-nav-plugins");
  const { commands: all, hidden } = await run(`return registered`);
  const own = Object.entries(all).filter(([id]) => !id.startsWith("solstice."));
  is("every command is registered by a plugin file", own.filter(([, c]) => !names.includes(c.file)), []);
  is("every registered command is in the palette", await run(`return solstice.commands.list().map(c=>c.id).filter(id=>!id.startsWith("solstice.")).sort()`), own.map(([id]) => id).sort());
  const wrong = [];
  const bare = [];
  for (const file of names.filter((n) => n.endsWith(".js"))) {
    const { title, description } = entry(file, files[file]);
    // Two files can have the same title (stats.js, stats-dashboard.js): then the description tells them apart.
    await run(`const rows=[...document.querySelectorAll(".solp-row")].filter(r=>r.querySelector("input").getAttribute("aria-label")===${JSON.stringify(title)});
      const shown=rows.find(r=>{ r.querySelector("button").click(); return rows.length===1 || document.querySelector(".solp-desc").textContent.toLowerCase()===${JSON.stringify(description.toLowerCase())}; });
      if(!shown) throw new Error("no row for "+${JSON.stringify(file)})`);
    const got = await run(actions);
    if (!got.length) bare.push(file);
    // Every command of this file and of no other, except those its own settings hide.
    const skip = new Set(Object.values(hidden[file] ?? {}).flat());
    const want = own.filter(([id, c]) => c.file === file && !skip.has(id)).map(([, c]) => {
      const rest = c.title.toLowerCase().startsWith(`${title}: `.toLowerCase()) ? c.title.slice(title.length + 2) : c.title;
      return rest.charAt(0).toUpperCase() + rest.slice(1);
    });
    if (JSON.stringify(got.sort()) !== JSON.stringify(want.sort())) wrong.push({ file, missing: want.filter((t) => !got.includes(t)), extra: got.filter((t) => !want.includes(t)), got: got.length, want: want.length });
  }
  is("every command is a button on its own plugin's page or hidden by that plugin", wrong, []);
  if (shots) console.log(`${own.length} commands; without actions: ${bare.join(", ")}`);

  // List: search over actions, filter, switches
  await click('.solp input[type="search"]');
  await type("snooze");
  check("search finds a plugin by an action's name", (await run(`return [...document.querySelectorAll(".solp-row:not([hidden]) strong")].map(e=>e.textContent)`)).includes("Alarm clock"));
  await press("Escape");
  await run(`const f=document.querySelector(".solp-find select"); f.value="off"; f.dispatchEvent(new Event("change"))`);
  is("filter Off", await run(`return [...document.querySelectorAll(".solp-row:not([hidden]) strong")].map(e=>e.textContent)`), ["Vim keys"]);
  await pick("Vim keys");
  check("a plugin that is off says so and has no actions", (await run(`document.querySelector(".solp-note:not([hidden])").textContent`)).startsWith("Off."), await run(actions));
  await click(".solp-row:not([hidden]) .solp-switch");
  check("the flipped row stays under the filter", await run(`document.querySelectorAll(".solp-row:not([hidden])").length===1 && document.querySelector(".solp-row:not([hidden]) input").checked`));
  is("reload bar", await run(`const b=document.querySelector(".solp-reload"); return !b.hidden && b.firstChild.textContent`), "1 change needs a reload");
  await click(".solp-title .solp-switch");
  check("flipping back removes the reload bar", await run(`document.querySelector(".solp-reload").hidden`));
  await run(`const f=document.querySelector(".solp-find select"); f.value="all"; f.dispatchEvent(new Event("change"))`);
  await run(`Storage.prototype.real=Storage.prototype.setItem; Storage.prototype.setItem=()=>{throw new Error("quota")}`);
  await click(".solp-title .solp-switch");
  check("full storage: switch goes back, toast says why", await run(`!document.querySelector(".solp-title input").checked && [...document.querySelectorAll("[role=status]")].some(e=>e.textContent.includes("storage is full"))`));
  await run(`Storage.prototype.setItem=Storage.prototype.real`);
  await run(`document.querySelector(".solp-row [aria-current]").focus()`);
  const before = await run(heading);
  await press("ArrowUp");
  check("arrows move and select", (await run(heading)) !== before && (await run(`document.activeElement.getAttribute("aria-current")==="true"`)));
  await press("End");
  await press("Tab");
  check("Tab goes to that row's switch, then to the details", await run(`document.activeElement.matches(".solp-row .solp-switch")`));
  await press("Tab");
  check("and on into the detail", await run(`!!document.activeElement.closest(".solp-detail")`));

  // Problems
  await pick("Broken one");
  is("a startup error is shown as text", await run(`document.querySelector(".solp-detail .solp-error:not([hidden])").textContent`), "This plugin reported an error: Uncaught Error: no such <b>thing</b>");
  await pick("Zz gone");
  await described();
  check("a file that can't be loaded says so", await run(`document.querySelector(".solp-detail").textContent.includes("couldn't be loaded") && document.querySelector(".solp-desc").textContent.includes("couldn't be read")`));

  // Settings fields and actions
  await pick("Field sampler");
  await settle();
  is("actions lose the plugin's name; hidden commands are left out", await run(actions), ["Ask", "Fail", "Go to an artist", "Rename"]);
  const field = (label) => `[...document.querySelectorAll(".solp-field")].find(f=>f.querySelector("label").textContent===${JSON.stringify(label)})`;
  const ctl = (label) => `${field(label)}.querySelector("input,select,textarea,button")`;
  is("fields show their values", await run(`return ["Fade in","Mode","Snooze","Volume","Name","Words to skip","Access token","Alarm"].map(l=>{const c=[...document.querySelectorAll(".solp-field")].find(f=>f.querySelector("label").textContent===l).querySelector("input,select,textarea"); return c.type==="checkbox"?c.checked:c.value})`), [true, "1", "9", "40", "x", "one", "hunter2", "07:30"]);
  check("secret is masked", await run(`${ctl("Access token")}.type==="password"`));
  await click(".solp-field .solp-switch");
  await run(`const c=${ctl("Mode")}; c.value="2"; c.dispatchEvent(new Event("change"))`);
  await run(`const c=${ctl("Volume")}; c.value="55"; c.dispatchEvent(new Event("input")); c.dispatchEvent(new Event("change"))`);
  await run(`const c=${ctl("Snooze")}; c.value="99"; c.dispatchEvent(new Event("change"))`);
  await settle();
  is("toggle, select and range save; a number out of range doesn't", await run(`return [values.on, values.mode, values.volume, values.minutes]`), [false, 3, 55, 9]);
  check("and says why", await run(`${field("Snooze")}.querySelector(".solp-error").textContent.length>5 && ${ctl("Snooze")}.getAttribute("aria-invalid")==="true"`));
  await run(`const c=${ctl("Name")}; c.focus(); c.select()`);
  await type("bad");
  await press("Tab");
  await settle();
  is("a refused value shows the message and goes back", await run(`return [${field("Name")}.querySelector(".solp-status").textContent, ${ctl("Name")}.value]`), ["Not saved: that name is taken", "x"]);
  await clickText(".solp-actions button", "Rename");
  await settle();
  is("values are read again after an action", await run(`${ctl("Name")}.value`), "renamed");
  await clickText(".solp-field button", "Send test");
  await settle();
  is("button field: status and re-read", await run(`return [${field("Connection")}.querySelector(".solp-status").textContent, ${ctl("Name")}.value]`), ["Sent.", "from test"]);
  await run(`const c=${ctl("Name")}; c.focus(); c.select()`);
  await type("half");
  await run(`handle.refresh(); solstice.settings.register({ ...section, file: "zz-fields" })`);
  await until(`document.activeElement===${ctl("Name")}`);
  await settle();
  is("registering again keeps focus and typing", await run(`return [document.activeElement===${ctl("Name")}, ${ctl("Name")}.value, document.querySelectorAll(".solp-section").length]`), [true, "half", 1]);
  await clickText(".solp-actions button", "Ask");
  await press("Escape");
  check("Esc closes the dialog, not the page", (await run(open)) && !(await run(`!!document.querySelector("dialog")`)));
  check("focus returns to the action", await run(`document.activeElement.textContent==="Ask"`));
  await clickText(".solp-actions button", "Fail");
  check("a failing action is reported", await run(`[...document.querySelectorAll("[role=status]")].some(e=>e.textContent.includes("Field sampler: fail failed: nope"))`));
  await run(`solstice.commands.unregister("zz.fail"); await 0; await 0`);
  is("unregister removes the button", await run(actions), ["Ask", "Go to an artist", "Rename"]);
  const cleaned = await run(`window.cleaned??0`);
  await pick("Alarm clock");
  check("render cleanup runs on leaving", (await run(`window.cleaned??0`)) === cleaned + 1);
  await pick("Field sampler");
  await settle();
  await run(`const c=${ctl("Name")}; c.focus(); c.select()`);
  await type("typed");
  await press("Escape");
  await settle();
  is("closing with Esc saves what was typed", await run(`values.name`), "typed");
  await press("O", 9, "KeyO");
  is("the page reopens at the same plugin", await run(heading), "Field sampler");
  await clickText(".solp-actions button", "Go to an artist");
  check("an action that navigates closes the page", !(await run(open)));

  // Themes and the last tab
  await run(`solstice.settings()`);
  check("settings() opens Shortcuts & about and returns el and close", await run(`document.querySelector("[aria-current=page]").textContent==="Shortcuts & about" && !!solstice.settings().el && typeof solstice.settings().close==="function"`));
  check("version and status", (await run(`document.querySelector(".solp-wide").textContent`)).includes("0.7.0, running"));
  await clickText(".solp-actions button", "Open the command palette");
  check("palette opens on top", await run(`!!document.querySelector("dialog.sol[open]")`));
  await press("Escape");
  await clickText(".solp-tabs button", "Themes");
  const mark = `getComputedStyle(document.body).getPropertyValue("--mark")`;
  const themeSwitch = (t) => `.solp-theme input[aria-label=${t}]`;
  is("off theme isn't applied", await run(mark), "dusk");
  await click(themeSwitch("Dusk"));
  await click(themeSwitch("Dim"));
  await until(`${mark}==="dim"`);
  is("a theme switched on live applies", await run(mark), "dim");
  await click(themeSwitch("Dusk"));
  await until(`${mark}==="dusk"`);
  is("load order is kept: the later file wins again", await run(mark), "dusk");
  check("themes never ask for a reload", await run(`document.querySelector(".solp-reload").hidden`));
  await clickText(".solp-head .sol-btn", "Close");
  check("Close closes", !(await run(open)));
  is("no uncaught errors except the broken plugin's own", thrown.filter((t) => !t.includes("no such <b>")), []);

  // Reload applies a switched script
  await run(`solstice.plugins()`);
  await pick("Vim keys");
  await click(".solp-title .solp-switch");
  await run(`window.old=true`);
  await clickText(".solp-reload button", "Reload Spotify");
  await until(`!window.old`);
  await started();
  await run(`solstice.plugins()`);
  await described();
  await pick("Vim keys");
  check("Reload reloads, and the switched-on plugin runs", await run(`document.querySelector(".solp-reload").hidden && document.querySelector(".solp-title input").checked && !!document.querySelector('script[src$="vim-keys.js"]')`));
  await run(`document.querySelector(".solp-head .sol-btn").click()`);

  // Narrow window
  await size(480, 800);
  await run(`solstice.plugins()`);
  await pick("Alarm clock");
  check("narrow: picking opens the detail and moves focus there", await run(`document.activeElement===document.querySelector(".solp-title h3") && getComputedStyle(document.querySelector(".solp-left")).display==="none"`));
  is("narrow detail: nothing overflows", await run(overflow), []);
  await clickText(".solp-back", "Back to all plugins");
  check("Back returns to the row", await run(`document.activeElement.matches(".solp-pick[aria-current]")`));
  is("narrow list: nothing overflows", await run(overflow), []);
  await run(`document.querySelector(".solp-head .sol-btn").click()`);

  await size(1440, 900);
  await go("/nobars");
  await run(`solstice.plugins()`);
  is("without Spotify's bars it covers the window", await run(`const r=document.querySelector(".solp").getBoundingClientRect(); return [r.top,r.height, document.getElementById("main").inert]`), [0, 900, true]);
  await go("/empty");
  await run(`solstice.plugins()`);
  check("no plugins installed", (await run(`document.querySelector(".solp-empty").textContent`)).includes("No plugins installed."));
  await clickText(".solp-tabs button", "Themes");
  check("no themes installed", (await run(`document.querySelector(".solp-empty").textContent`)).includes("No themes installed."));
  await clickText(".solp-tabs button", "Shortcuts & about");

  if (shots) {
    for (const [w, hgt] of [[1440, 900], [800, 600], [480, 800]]) {
      const at = `${w}x${hgt}`;
      await size(w, hgt);
      await run(`localStorage.clear()`);
      await go("/shots");
      await run(`document.getElementById("solstice-banner")?.remove(); solstice.plugins(); await new Promise(r=>setTimeout(r,400))`);
      await shot(`${at}-list`);
      await pick("Alarm clock");
      await shot(`${at}-detail`);
      await run(`document.querySelector(".solp-body").dataset.view="list"`);
      await click('.solp input[type="search"]');
      await type("mood ring");
      await shot(`${at}-empty-search`);
      await press("Escape");
      await clickText(".solp-tabs button", "Themes");
      await shot(`${at}-themes`);
      await clickText(".solp-tabs button", "Shortcuts & about");
      await shot(`${at}-shortcuts`);
      await run(`document.querySelector(".solp-head .sol-btn").click(); localStorage.clear()`);
      await go("/");
      await run(`document.getElementById("solstice-banner")?.remove(); solstice.plugins(); await new Promise(r=>setTimeout(r,400))`);
      await pick("Field sampler");
      await click(".solp-title .solp-switch");
      await shot(`${at}-settings-fields`);
      await run(`localStorage.clear()`);
    }
  }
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
const failed = results.filter(([, ok]) => !ok);
for (const [name] of failed) console.error("FAIL", name);
console.log(`${results.length - failed.length}/${results.length} passed`);
process.exitCode = failed.length ? 1 : 0;
