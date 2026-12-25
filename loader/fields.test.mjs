// node loader/fields.test.mjs: saving and reading of settings fields when plugins are slow, refuse, or register something broken.
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { html, withEdge } from "./mock-spotify.mjs";

const loader = buildSync({ entryPoints: [fileURLToPath(new URL("solstice.ts", import.meta.url))], bundle: true, format: "iife", target: "chrome120", write: false }).outputFiles[0].text;
const files = {
  "a-slow.js": `// Slow: the test decides when each read and save ends.
window.store = { v: "one" }; window.sets = []; window.gets = []; window.holdGets = false;
window.handle = solstice.settings.register({ fields: [
  { type: "text", label: "Name", get: () => holdGets ? new Promise((r) => gets.push(() => r(store.v))) : store.v,
    set: (x) => new Promise((ok, no) => sets.push({ x, ok: () => { store.v = x; ok(); }, no: () => no(new Error("taken")) })) },
] });`,
  "b-broken.js": `// Broken fields: one of them is null.\nsolstice.settings.register({ fields: [null, { type: "text", label: "Fine", get: () => "x", set() {} }] });`,
};
const server = createServer((req, res) => {
  const path = req.url.split("?")[0];
  const own = path === "/solstice.js" ? loader : files[path.replace("/solstice-ext/", "")];
  if (own) return res.setHeader("content-type", "text/javascript").end(own);
  if (path !== "/" && path !== "/late") return res.writeHead(404).end();
  const before = path === "/late" ? `window.kept = document.getElementById("main")["__reactContainer$x"]; delete document.getElementById("main")["__reactContainer$x"];` : "";
  res.setHeader("content-type", "text/html; charset=utf-8").end(html({ list: Object.keys(files), before }));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));

await withEdge(`http://127.0.0.1:${server.address().port}`, server, undefined, async (t) => {
  const { run, settle, until, press, type, clickText, go, pick, described, open, is, check, wait } = t;
  const input = `document.querySelector(".solp-detail input[type=text]")`;
  const fresh = async () => {
    await run(`localStorage.clear()`).catch(() => {});
    await go("/");
    await run(`solstice.plugins()`);
    await described();
    await pick("Slow");
    await until(`${input} && !${input}.disabled`);
  };
  const enter = (v) => run(`const i=${input}; i.focus(); i.value=${JSON.stringify(v)}; i.dispatchEvent(new Event("input",{bubbles:true})); i.dispatchEvent(new Event("change",{bubbles:true}))`);
  const status = `document.querySelector(".solp-detail .solp-field .solp-status, .solp-detail [role=status]")?.textContent`;

  await fresh();
  await enter("abc");
  await enter("abcdef");
  await until(`sets.length===1`);
  await wait(50);
  is("the second save waits for the first", await run(`sets.length`), 1);
  await run(`sets[0].ok()`);
  await until(`sets.length===2`);
  await run(`sets[1].ok()`);
  await settle();
  is("the newest value is stored last", await run(`store.v`), "abcdef");

  await fresh();
  await enter("abc");
  await run(`${input}.setSelectionRange(9,9)`);
  await type("de");
  await until(`sets.length===1`);
  await run(`sets[0].ok()`);
  await settle();
  is("typing during a save stays", await run(`${input}.value`), "abcde");
  await press("Tab");
  await until(`sets.length===2`);
  is("and is saved on its own", await run(`sets[1]?.x`), "abcde");

  await fresh();
  await enter("new");
  await until(`sets.length===1`);
  await run(`handle.refresh()`);
  await settle();
  is("refresh() during a save keeps the new value", await run(`${input}.value`), "new");
  await run(`sets[0].no()`);
  await until(`document.querySelector(".solp-detail").textContent.includes("Not saved")`);
  check("refused save says so", await run(`document.querySelector(".solp-detail").textContent.includes("Not saved: taken")`));
  await run(`document.activeElement.blur(); handle.refresh()`);
  await settle();
  check("refresh() keeps that message", await run(`document.querySelector(".solp-detail").textContent.includes("Not saved: taken")`));

  await fresh();
  await enter("bad");
  await until(`sets.length===1`);
  await clickText(".solp-tabs button", "Themes");
  await run(`sets[0].no()`);
  await until(`document.body.textContent.includes("Name: Not saved: taken")`);
  check("a save refused after leaving is announced", await run(`document.body.textContent.includes("Name: Not saved: taken")`));

  await run(`localStorage.clear()`);
  await go("/");
  await run(`solstice.plugins()`);
  await described();
  await pick("Broken fields");
  await until(`document.querySelector(".solp-detail").textContent.includes("couldn't be shown")`);
  is("the good field next to a broken one is there", await run(`document.querySelectorAll(".solp-detail input[type=text]").length`), 1);
  await press("Escape");
  is("Esc closes the page", await run(open), false);
  await run(`solstice.plugins()`);
  is("and it opens again on that plugin", await run(open), true);
  await run(`document.querySelector(".solp-head .sol-btn").click()`);
  is("Close works too", await run(open), false);

  const covered = `document.querySelector("main").closest("[inert]")!==null`;
  await run(`solstice.plugins()`);
  is("Spotify is inert behind the page", await run(covered), true);
  await run(`const bar=document.querySelector("[data-testid=now-playing-bar]"), box=bar.parentElement; bar.remove(); window.dispatchEvent(new Event("resize")); setTimeout(()=>box.append(bar),100)`);
  await until(`!document.querySelector("[data-testid=now-playing-bar]")?.closest("[inert]") && document.querySelector("[data-testid=now-playing-bar]")`);
  is("a bar that comes back is usable again", await run(`!!document.querySelector("[data-testid=now-playing-bar]") && !document.querySelector("[data-testid=now-playing-bar]").closest("[inert]")`), true);
  await run(`const m=document.querySelector("main"), n=m.cloneNode(true); n.removeAttribute("inert"); m.replaceWith(n)`);
  await until(covered);
  is("a replaced main view is inert too", await run(covered), true);
  await run(`document.querySelector(".solp-head .sol-btn").click()`);
  is("nothing stays inert", await run(`[...document.querySelectorAll("[inert]")].map(e=>e.outerHTML.slice(0,90))`), []);

  await run(`spotify.keys.length=0; solstice.plugins()`);
  await pick("Slow");
  await until(`${input} && !${input}.disabled`);
  await run(`${input}.focus()`);
  for (const [key, code] of [["ArrowRight", "ArrowRight"], ["a", "KeyA"], ["z", "KeyZ"], ["f", "KeyF"]]) await press(key, 2, code);
  is("Ctrl combinations in a field stay there", await run(`spotify.keys`), []);
  await press("O", 9, "KeyO");
  await until(`!(${open})`);
  is("Alt+Shift+O still closes the page from a field", await run(open), false);

  await t.cdp("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/late` });
  await until(`document.readyState==="complete" && !!window.solstice && !!window.kept`);
  await run(`solstice.plugins(); await new Promise(r=>setTimeout(r,50)); document.getElementById("main")["__reactContainer$x"]=kept`);
  await until(`!!solstice.platform`);
  await run(`await solstice.ready`);
  await wait(100);
  await run(`spotify.history.push("/album/1")`);
  await until(`!(${open})`);
  is("a page opened before Spotify was ready follows navigation", await run(open), false);
});
