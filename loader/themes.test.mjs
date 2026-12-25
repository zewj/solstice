// node loader/themes.test.mjs [folder for screenshots]: Custom CSS and theme files in headless Edge, with a stand-in for the watcher.
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { html, withEdge } from "./mock-spotify.mjs";

const shots = process.argv[2];
const build = (name) => buildSync({ entryPoints: [fileURLToPath(new URL(name, import.meta.url))], bundle: true, format: "iife", target: "chrome120", minify: true, write: false }).outputFiles[0].text;
const loader = build("solstice.ts");
const editor = build("editor.ts");

const bundled = { "dim.css": "/* Dim: changes one color. */\nbody { --mark: bundled; }\n", "zebra.css": "/* Zebra: later than dim. */\nbody { --other: zebra; }\n" };
const OLD_PLUGIN = `// Theme editor.
const css = JSON.parse(localStorage.getItem("solstice.theme-editor.css") || '""');
if (css) { const s = document.createElement("style"); s.id = "solstice-theme-editor"; s.textContent = css; document.documentElement.append(s); }`;

// The watcher.
let disk, stamp, up, calls, events, slow;
const reset = () => {
  disk = new Map(Object.entries(bundled).map(([name, css]) => [name, { css, modified: 1 }]));
  [stamp, up, calls, events, slow] = [1, true, [], events ?? new Set(), 0];
};
reset();
const outside = (name, css) => {
  css === null ? disk.delete(name) : disk.set(name, { css, modified: ++stamp });
  tell();
};
let news = false; // kept for the next poll, as the real one does
const tell = () => {
  news = true;
  for (const res of events) poll(res);
};
const poll = (res) => {
  events.add(res);
  res.on("close", () => events.delete(res));
  if (!news || !events.delete(res)) return;
  news = false;
  res.end('["themes-changed"]');
};
const watcher = createServer(async (req, res) => {
  if (!up) return req.socket.destroy();
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-headers", "*");
  if (req.method === "OPTIONS") return res.end();
  let body = "";
  for await (const c of req) body += c;
  const answer = (code, v) => res.writeHead(code, { "content-type": "application/json" }).end(v && JSON.stringify(v));
  if (req.headers["x-solstice-token"] !== "tok") return answer(403, { error: "token" });
  if (req.url === "/events") return poll(res);
  if (req.url === "/open") return calls.push(["open", JSON.parse(body).folder]), res.writeHead(204).end();
  if (req.url !== "/themes") return answer(200, {});
  if (req.method === "GET") return answer(200, { themes: [...disk].map(([name, v]) => ({ name, ...v, folder: "themes" })) });
  const { name, css, modified } = JSON.parse(body);
  await new Promise((r) => setTimeout(r, slow));
  calls.push(["save", name, css]);
  if ((disk.get(name)?.modified ?? null) !== modified) return answer(409, { error: `${name} changed on disk` });
  disk.set(name, { css, modified: ++stamp });
  answer(200, { modified: stamp });
  tell();
});
await new Promise((r) => watcher.listen(0, "127.0.0.1", r));

const LIGHT = `.sol,.solp,:root{--background-base:#fff;--background-highlight:#eee;--background-elevated-base:#f6f6f6;--background-elevated-highlight:#e8e8e8;--text-base:#111;--text-subdued:#555;--essential-subdued:#777;--decorative-subdued:#ddd;--text-negative:#b3001b;--text-announcement:#0050b3;--text-warning:#8a5200}`;
const server = createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const file = url.pathname.replace("/solstice-ext/", "");
  const js = { "/solstice.js": loader, "/solstice-editor.js": editor }[url.pathname] ?? (file === "theme-editor.js" ? OLD_PLUGIN : undefined);
  if (js) return res.setHeader("content-type", "text/javascript; charset=utf-8").end(js);
  if (bundled[file]) return res.setHeader("content-type", "text/css").end(bundled[file]);
  if (url.pathname !== "/") return res.writeHead(404).end();
  const q = url.searchParams;
  const before = (q.has("nobridge") ? "" : `window.solsticeBridge={port:${watcher.address().port},token:"tok"};`) + (q.has("noeditor") ? `window.solsticeEditor=undefined;Object.defineProperty(window,"solsticeEditor",{get(){},set(){}});` : "");
  const list = q.has("none") ? [] : [...Object.keys(bundled), "theme-editor.js"].sort();
  res.setHeader("content-type", "text/html; charset=utf-8").end(html({ list, before, css: q.has("light") ? LIGHT : "" }));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));

await withEdge(`http://127.0.0.1:${server.address().port}`, server, shots, async (t) => {
  const { cdp, run, settle, until, press, send, click, clickText, size, go, shot, row, open, overflow, is, check, wait } = t;
  const text = (s) => cdp("Input.insertText", { text: s });
  const content = `document.querySelector(".solp-code .cm-content")`;
  const doc = `[...document.querySelectorAll(".cm-line")].map(l=>l.textContent).join("\\n")`;
  const status = `document.querySelector(".solp-bar .solp-status")?.textContent`;
  const alert = `document.querySelector(".solp-alert")?.textContent`;
  const title = `document.querySelector(".solp-title h3")?.textContent`;
  const css = (name, el = "document.body") => `getComputedStyle(${el}).getPropertyValue(${JSON.stringify(name)}).trim()`;
  const saved = (n) => until(`${status}==="Saved"`).then(() => n);
  const pick = async (name) => {
    await run(`${row(name)} r.querySelector("button").click()`);
    await until(`${title}===${JSON.stringify(name)} && !!${content}`);
  };
  const start = async (query = "", storage = {}) => {
    await run(`localStorage.clear(); ${Object.entries(storage).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)},${JSON.stringify(JSON.stringify(v))})`).join(";")}`).catch(() => {});
    await go(`/?${query}`);
  };
  const edit = async () => {
    await run(`solstice.commands.list().find(c=>c.title==="Custom CSS: edit").run()`);
    await until(`${content} && document.activeElement===${content}`);
  };
  await go("/");

  // Custom CSS
  is("the editor isn't loaded at startup", await run(`!!document.querySelector('script[src="/solstice-editor.js"]')`), false);
  await edit();
  is("the command opens it with the cursor in the text", await run(title), "Custom CSS");
  check("it has line numbers", await run(`!!document.querySelector(".cm-lineNumbers")`));
  await text("body { --mark: mine; }");
  await until(`${css("--mark")}==="mine"`);
  is("applies while typing and wins over themes", await run(css("--mark")), "mine");
  await saved();
  is("saved by itself", await run(`JSON.parse(localStorage.getItem("solstice.custom-css.css"))`), "body { --mark: mine; }");
  await press("z", 2, "KeyZ");
  await until(`${css("--mark")}==="bundled"`);
  is("Ctrl+Z undoes", await run(doc), "");
  await press("y", 2, "KeyY");
  await until(`${css("--mark")}==="mine"`);
  await run(`spotify.keys.length=0`);
  await press("f", 2, "KeyF");
  is("Ctrl+F opens find", await run(`!!document.querySelector(".cm-search")`), true);
  await press("Escape");
  is("Esc closes find, not the page", await run(`[!!document.querySelector(".cm-search"), ${open}]`), [false, true]);
  for (const [k, c] of [["ArrowLeft", "ArrowLeft"], ["a", "KeyA"]]) await press(k, 2, c);
  is("no key reaches Spotify", await run(`spotify.keys`), []);
  await press("End", 2);
  await press("Enter");
  await press("Tab");
  is("Tab indents", await run(`${doc}.endsWith("\\n  ") && document.activeElement===${content}`), true);
  await press("Escape");
  await press("Tab");
  is("Esc, then Tab leaves", await run(`document.activeElement===${content}`), false);
  await run(`${content}.focus()`);
  await press("End", 2);
  await text("p { color: red");
  await until(`document.querySelector(".solp-edit").textContent.includes("never closed")`);
  check("an unclosed bracket is named with its line", await run(`document.querySelector(".solp-edit").textContent.includes('Line 2: "{" is never closed.')`));
  await text(" }");
  await until(`!document.querySelector(".solp-edit").textContent.includes("never closed")`);
  await press("End", 2);
  await press("Enter");
  await text(" .x { color: var(--ma");
  await press(" ", 2);
  await until(`document.querySelector(".cm-tooltip-autocomplete")?.textContent.includes("--mark")`);
  check("variables are completed", await run(`document.querySelector(".cm-tooltip-autocomplete")?.textContent.includes("--mark")`));
  await press("Escape");
  await run(`document.querySelector(".solp-insert select").value="3"`);
  await run(`${content}.focus()`);
  await press("a", 2, "KeyA");
  await text("a{}");
  await clickText(".solp-insert button", "Insert");
  is("a snippet is added below", await run(`${doc}.startsWith("a{}\\n\\n/* Swap") && ${doc}.includes("control-button-queue")`), true);
  await until(`getComputedStyle(document.querySelector("[data-testid=control-button-queue]")).display==="none"`);
  await saved();
  await run(`${row("Custom CSS")} r.querySelector("input").click()`);
  is("switched off, the CSS is gone and the text is kept", await run(`[getComputedStyle(document.querySelector("[data-testid=control-button-queue]")).display!=="none", ${doc}.includes("Swap"), ${status}]`), [true, true, "Saved, switched off"]);
  await run(`${row("Custom CSS")} r.querySelector("input").click()`);
  await go("/");
  is("still there after a reload", await run(`getComputedStyle(document.querySelector("[data-testid=control-button-queue]")).display`), "none");

  // CSS that breaks things
  await edit();
  await press("a", 2, "KeyA");
  await text("button { display: none !important } * { color: red !important }");
  await saved();
  is("the page keeps its own look", await run(`[getComputedStyle(document.querySelector(".solp-insert button")).display!=="none", getComputedStyle(document.querySelector(".solp-title h3")).color!=="rgb(255, 0, 0)", getComputedStyle(document.querySelector("#under")).display]`), [true, true, "none"]);
  await press("a", 2, "KeyA");
  await text("body { opacity: 0; display: none }");
  await until(`document.body.textContent.includes("Custom CSS hid this page")`);
  is("CSS that hides the page is switched off, text kept", await run(`[localStorage.getItem("solstice.custom-css.on"), ${doc}, getComputedStyle(document.body).display]`), ["false", "body { opacity: 0; display: none }", "block"]);
  await run(`${content}.focus()`);
  await press("a", 2, "KeyA");
  await text(":root, body { --text-base: #222 !important; --background-elevated-base: #222 !important; --background-base:#222 !important }");
  await until(`${status}==="Saved, switched off"`);
  await run(`${row("Custom CSS")} r.querySelector("input").click()`);
  check("unreadable colors: the page falls back to its own", await run(`document.querySelector("[data-solstice-page]").classList.contains("solp-plain")`));
  await run(`solstice.commands.list().find(c=>c.title==="Custom CSS: turn off").run()`);
  is("the palette command turns it off", await run(`localStorage.getItem("solstice.custom-css.on")`), "false");

  // The old plugin's CSS
  for (const on of [true, false]) {
    await start("", { "solstice.theme-editor.css": "/* old */ body{--old:1}", ...(on ? {} : { "solstice.theme-editor.on": false }) });
    is(`Theme editor CSS (${on ? "on" : "off"}) moves over once`, await run(`[JSON.parse(localStorage.getItem("solstice.custom-css.css")), ${css("--old")}, localStorage.getItem("solstice.theme-editor.css"), !!document.getElementById("solstice-theme-editor")]`),
      ["/* old */ body{--old:1}", on ? "1" : "", null, false]);
  }

  // Theme files
  await start();
  await run(`solstice.plugins()`);
  await clickText(".solp-tabs button", "Themes");
  await pick("Dim");
  await until(`${status}==="Saved"`);
  await run(`${content}.focus()`);
  await press("End", 2);
  calls.length = 0;
  await text("body { --mark: edited; }");
  await until(`${css("--mark")}==="edited"`);
  is("a theme file applies while typing", await run(css("--mark")), "edited");
  await saved();
  is("and is written to the file", disk.get("dim.css").css, `${bundled["dim.css"]}body { --mark: edited; }`);
  await wait(200);
  is("one save", calls.length, 1);
  await text("/**/");
  await saved();
  is("our own change keeps the cursor", await run(`${doc}.endsWith("}/**/")`), true);
  slow = 400;
  await text("a");
  await wait(1000);
  await text("b");
  await until(`${status}==="Saved"`);
  slow = 0;
  check("typing during a save is saved too", disk.get("dim.css").css.endsWith("/**/ab"), disk.get("dim.css").css);
  await press("z", 2, "KeyZ");
  check("undo still works after saves", await run(`!${doc}.endsWith("ab")`));
  await saved();

  outside("dim.css", "body { --mark: outside; }");
  await until(`${css("--mark")}==="outside"`);
  is("a change in another editor applies live and shows", await run(`[${css("--mark")}, ${doc}]`), ["outside", "body { --mark: outside; }"]);
  outside("night.css", "/* Night: new file. */ body{--night:1}");
  await until(`${css("--night")}==="1"`);
  check("a new file shows up", await run(`${row("Night")} return !!r`));
  outside("night.css", null);
  await until(`${css("--night")}===""`);
  is("a deleted one goes", await run(`${row("Night")} return !r`), true);

  const clash = async () => {
    await run(`${content}.focus()`);
    await press("End", 2);
    disk.set("dim.css", { css: "body { --mark: theirs; }", modified: ++stamp }); // nobody told the page yet
    await text("/* my edit */");
    await until(`!document.querySelector(".solp-alert").hidden`);
  };
  await clash();
  check("a change on both sides asks", (await run(alert)).includes("changed outside Spotify"), await run(alert));
  is("nothing was overwritten", disk.get("dim.css").css, "body { --mark: theirs; }");
  await clickText(".solp-alert button", "Load the file");
  await saved();
  is("Load the file", await run(`[${doc}, ${css("--mark")}]`), ["body { --mark: theirs; }", "theirs"]);
  await clash();
  await clickText(".solp-alert button", "Keep mine");
  await saved();
  is("Keep mine", disk.get("dim.css").css, "body { --mark: theirs; }/* my edit */");
  await run(`${content}.focus()`);
  await text("x");
  outside("dim.css", null);
  await until(`!document.querySelector(".solp-alert").hidden`);
  check("a file deleted under unsaved edits asks", (await run(alert)).includes("deleted"), await run(alert));
  await clickText(".solp-alert button", "Keep mine");
  await saved();
  check("Keep mine makes it again", disk.has("dim.css"));

  await clickText(".solp-tools button", "New theme");
  await text("zebra");
  await clickText("dialog button", "Create");
  check("an existing name is refused", (await run(`document.querySelector("dialog").textContent`)).includes("already a theme file called zebra.css"));
  await run(`document.querySelector("dialog input").select()`);
  await text("My night / 2");
  await press("Enter");
  await until(`!document.querySelector("dialog[open]")`);
  check("New theme writes a file", disk.has("My-night-2.css"), [...disk.keys()]);
  await until(`document.activeElement===${content}`);
  is("and opens it", await run(`[document.querySelector(".solp-title + p").textContent.startsWith("File: My-night-2.css"), document.activeElement===${content}]`), [true, true]);
  await clickText(".solp-tools button", "Open themes folder");
  await clickText(".solp-tabs button", "Plugins");
  await clickText(".solp-count button", "Open plugins folder");
  is("both folders open", calls.filter((c) => c[0] === "open").map((c) => c[1]), ["themes", "plugins"]);

  // The watcher goes away and comes back
  await clickText(".solp-tabs button", "Themes");
  await pick("Zebra");
  await until(`${status}==="Saved"`);
  up = false;
  await run(`${content}.focus()`);
  await press("End", 2);
  await text("body{--other:offline}");
  await until(`${status}==="Not saved"`);
  check("no watcher: says how to fix it", (await run(alert)).includes("Startup"), await run(alert));
  is("the edit still applies", await run(css("--other")), "offline");
  await go("/");
  is("a reload falls back to the bundled themes", await run(css("--other")), "zebra");
  up = true;
  await run(`solstice.plugins()`);
  await clickText(".solp-tabs button", "Themes");
  await until(`${css("--other")}==="offline"`);
  for (let i = 0; i < 300 && !disk.get("zebra.css").css.includes("offline"); i++) await wait(10);
  check("the unsaved edit survived the reload and is saved now", disk.get("zebra.css").css.includes("offline"));

  // Off in the list means off, whatever arrives
  await run(`${row("Zebra")} r.querySelector("input").click()`);
  outside("zebra.css", "body{--other:again}");
  await wait(300);
  is("a switched-off theme stays off when its file changes", await run(css("--other")), "");

  await start("nobridge");
  await run(`solstice.plugins()`);
  await clickText(".solp-tabs button", "Themes");
  await pick("Dim");
  is("no watcher at all: the file can be read", await run(`[${doc}.includes("bundled"), ${status}, ${alert}.includes("solstice install")]`), [true, "Read only", true]);
  await clickText(".solp-tools button", "Open themes folder");
  check("and the folder button says why", (await run(`document.querySelector(".solp-tools").textContent`)).includes("solstice install"));

  await start("noeditor");
  await run(`solstice.commands.list().find(c=>c.title==="Custom CSS: edit").run()`);
  await until(`document.querySelector("#solp-code-hint").textContent.includes("couldn't be loaded")`);
  await run(`document.querySelector(".solp-code textarea").focus()`);
  await text("body{--plain:1}");
  await until(`${css("--plain")}==="1"`);
  is("the plain text box works without the editor file", await run(css("--plain")), "1");

  // Settings by name
  await start();
  await run(`solstice.settings("theme-editor")`);
  is("settings(name) opens that plugin", await run(title), "Theme editor");
  await run(`document.querySelector(".solp-head .sol-btn").click(); solstice.settings("nope.js")`);
  is("an unknown name opens the list", await run(`document.querySelector(".solp-tabs [aria-current]").textContent`), "Plugins");
  await run(`document.querySelector(".solp-head .sol-btn").click(); solstice.settings()`);
  is("without a name as before", await run(`document.querySelector(".solp-tabs [aria-current]").textContent`), "Shortcuts & about");

  await start("light");
  await edit();
  is("light theme: browser parts are light", await run(`document.querySelector("[data-solstice-page]").style.colorScheme`), "light");

  for (const [w, hgt] of [[1440, 900], [800, 600], [480, 800]]) {
    const at = `${w}x${hgt}`;
    await size(w, hgt);
    for (const theme of ["", "light"]) {
      reset();
      const n = `${at}${theme && "-light"}`;
      await start(theme, { "solstice.custom-css.css": "/* Bigger titles */\n.main-title {\n  font-size: 48px;\n  color: var(--text-base);\n}\n\n@media (min-width: 900px) {\n  a:hover { text-decoration: underline; }\n}\n" });
      await edit();
      is(`${n}: nothing runs off the side`, await run(`${overflow}.filter(c=>!/^(cm|ͼ)/.test(String(c)))`), []);
      await shot(`${n}-editor`);
      await press("f", 2, "KeyF");
      await shot(`${n}-find`);
      await press("Escape");
      await pick("Dim");
      await until(`${status}==="Saved"`);
      await shot(`${n}-theme`);
      await clash();
      await shot(`${n}-conflict`);
      await clickText(".solp-alert button", "Load the file");
      await run(`document.querySelector(".solp-body").dataset.view="list"`);
      await shot(`${n}-list`);
      await clickText(".solp-tools button", "New theme");
      await shot(`${n}-new`);
      await press("Escape");
      up = false;
      await run(`localStorage.clear()`);
      await start(theme);
      await run(`solstice.plugins()`);
      await clickText(".solp-tabs button", "Themes");
      await pick("Dim");
      await until(`${status}==="Read only"`);
      await shot(`${n}-no-watcher`);
    }
  }
});
watcher.closeAllConnections();
watcher.close();
