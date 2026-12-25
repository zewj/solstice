// node loader/page.test.mjs [folder for screenshots]: the Solstice page in headless Edge, on a mock Spotify with the real plugin files.
import { createServer } from "node:http";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { html, withEdge } from "./mock-spotify.mjs";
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

const server = createServer((req, res) => {
  const path = req.url.split("?")[0];
  const file = path.replace("/solstice-ext/", "");
  if (path === "/solstice.js") return res.setHeader("content-type", "text/javascript").end(loader);
  if (path.startsWith("/solstice-ext/")) {
    if (!files[file]) return res.writeHead(404).end();
    return res.setHeader("content-type", file.endsWith(".css") ? "text/css" : "text/javascript; charset=utf-8").end(files[file]);
  }
  if (path.endsWith(".js")) return res.writeHead(404).end(); // no code editor here: themes.test.mjs has it
  res.setHeader("content-type", "text/html; charset=utf-8");
  const kept = names.filter((n) => !n.startsWith("zz-"));
  if (path === "/nobars") return res.end(html({ bars: false, disabled: [], list: names }));
  if (path === "/empty") return res.end(html({ disabled: [], list: [] }));
  if (path === "/shots") return res.end(html({ disabled: ["compact-mode.js", "vim-keys.js", "devtools.js", "webhooks.js", "home-assistant.js", "history.js"], list: [...kept, "zz-dusk.css"] }));
  res.end(html({ disabled: ["zz-dim.css", "vim-keys.js"], list: names }));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

await withEdge(base, server, shots, async (t) => {
  const { cdp, run, settle, until, press, send, type, click, clickText, size, started, go, shot, pick, row, described, open, heading, actions, overflow, check, is, wait, thrown } = t;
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
  check("version and status", (await run(`document.querySelector(".solp-wide").textContent`)).includes("0.8.0, running"));
  await clickText(".solp-actions button", "Open the command palette");
  check("palette opens on top", await run(`!!document.querySelector("dialog.sol[open]")`));
  await press("Escape");
  await clickText(".solp-tabs button", "Themes");
  const mark = `getComputedStyle(document.body).getPropertyValue("--mark")`;
  const themeSwitch = (t) => `.solp-theme input[aria-label=${t}]`;
  is("off theme isn't applied", await run(mark), "dusk");
  await until(`document.querySelector(${JSON.stringify(themeSwitch("Dusk"))})?.getClientRects().length`);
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
});
