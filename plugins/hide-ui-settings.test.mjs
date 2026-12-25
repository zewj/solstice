// node plugins/hide-ui-settings.test.mjs: Hide UI's part of the Solstice page, and that nothing on that page is ever hidden (headless Edge).
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import assert from "node:assert/strict";

const plugin = readFileSync(new URL("./hide-ui.js", import.meta.url), "utf8");

// Runs in the browser after the plugin has started with audiobooks and the "Old" shelf hidden by an earlier version.
async function scenario() {
  const $ = (s) => document.querySelector(s);
  const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const visible = (s) => $(s).getClientRects().length > 0;
  const out = {};
  const box = $("#custom");
  const check = (label, root = box) => [...root.querySelectorAll("label")].find((l) => l.textContent === label)?.querySelector("input");
  const labels = () => Object.fromEntries([...box.querySelectorAll("label")].map((l) => [l.textContent, l.querySelector("input").checked]));
  await new Promise((r) => setTimeout(r));

  out.section = { file: section.file, hide: section.hideCommands };
  out.oldValues = { chip: visible("#audiobooks"), old: visible("#old"), mix: visible("#mix") };
  $("#search").focus();
  const cleanup = section.render(box);
  out.focusKept = document.activeElement === $("#search");
  out.list = labels();
  out.hintOnHome = !!box.querySelector("p");

  check("Podcasts and shows").click();
  check("Mix").click();
  check("Old").click();
  await frame();
  out.stored = structuredClone(stored);
  out.live = { chip: visible("#podcasts"), card: visible("#card"), mix: visible("#mix"), old: visible("#old") };

  // Drawn after the choice was made, so the observer's sweep sees them too.
  const page = $("[data-solstice-page]");
  page.insertAdjacentHTML("beforeend", '<button id="late">Audiobooks</button>');
  await frame();
  out.page = Object.fromEntries([...page.querySelectorAll("[id]")].map((e) => [e.id, visible("#" + e.id)]));
  out.dialogButton = visible("#profile");

  commands["hide-ui.choose"].run();
  check("Mix", dialog.body).click();
  dialog.el.dispatchEvent(new Event("close"));
  dialog.el.remove();
  out.afterDialog = labels();

  $("#home").remove();
  $("#p6").remove();
  cleanup();
  box.replaceChildren();
  commands["hide-ui.choose"].run();
  dialog.el.dispatchEvent(new Event("close"));
  dialog.el.remove();
  out.afterCleanup = box.childNodes.length;
  section.render(box);
  out.awayFromHome = { list: labels(), hint: box.querySelector("p")?.textContent };
  $("#out").textContent = btoa(JSON.stringify(out));
}

const html = `<!doctype html><meta charset="utf-8"><body>
<button id="podcasts">Podcasts</button><button id="audiobooks">Audiobooks</button>
<div id="home">
  <section id="mix" data-testid="component-shelf"><h2>Mix</h2></section>
  <section id="old" data-testid="component-shelf"><h2>Old</h2></section>
</div>
<div id="card" data-encore-id="card"><a href="/show/1">Show</a></div>
<dialog class="sol" open><button id="profile">Podcasts</button></dialog>
<section data-solstice-page>
  <input id="search"><button id="p1">Podcasts</button><button id="p2">Audiobooks</button><div id="p3" role="button">Podcasts</div>
  <a id="p4" href="/audiobook/1">Link</a><div id="p5" data-encore-id="card"><a href="/show/1">Show</a></div>
  <section id="p6" data-testid="component-shelf"><h2>Mix</h2></section>
  <div id="custom">x</div>
</section>
<pre id="out"></pre>
<script>
window.requestAnimationFrame = (f) => setTimeout(f); // a page nobody sees may draw no frames
const stored = { groups: ["audiobooks"], shelves: ["Old"] }, commands = {};
let section, dialog;
const solstice = {
  ready: Promise.resolve(),
  storage: () => ({ get: (k, d) => stored[k] ?? d, set: (k, v) => { stored[k] = v; } }),
  commands: { register: (c) => { commands[c.id] = c; } },
  settings: { register: (s) => { section = s; return { refresh() {} }; } },
  ui: { toast() {}, dialog: ({ body }) => { const el = document.createElement("dialog"); el.append(body); document.body.append(el); return (dialog = { el, body, close() {} }); } },
};
</script>
<script>${plugin}</script>
<script>(${scenario})().catch((e) => { document.querySelector("#out").textContent = btoa(JSON.stringify({ error: String(e.stack) })); });</script>`;

const edge = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles].map((d) => join(d ?? "", "Microsoft/Edge/Application/msedge.exe")).find(existsSync);
if (!edge) {
  console.log("hide-ui-settings: skipped, Edge not found");
  process.exit(0);
}
const dir = mkdtempSync(join(tmpdir(), "solstice-hide-ui-"));
try {
  const file = join(dir, "page.html");
  writeFileSync(file, html);
  const { stdout } = await promisify(execFile)(edge, ["--headless=new", "--disable-gpu", "--no-first-run", "--disable-extensions",
    `--user-data-dir=${join(dir, "profile")}`, "--virtual-time-budget=3000", "--dump-dom", pathToFileURL(file).href], { timeout: 30000 });
  const text = stdout.match(/<pre id="out">([^<]+)<\/pre>/)?.[1];
  assert.ok(text, "the page gave no result");
  const out = JSON.parse(atob(text));
  assert.equal(out.error, undefined);
  assert.deepEqual(out, {
    section: { file: "hide-ui.js", hide: ["hide-ui.choose"] },
    oldValues: { chip: false, old: false, mix: true },
    focusKept: true,
    list: { "Podcasts and shows": false, Audiobooks: true, Mix: false, Old: true },
    hintOnHome: false,
    stored: { groups: ["audiobooks", "podcasts"], shelves: ["Mix"] },
    live: { chip: false, card: false, mix: false, old: true },
    page: { search: true, p1: true, p2: true, p3: true, p4: true, p5: true, p6: true, custom: true, late: true },
    dialogButton: true,
    afterDialog: { "Podcasts and shows": true, Audiobooks: true, Mix: false, Old: false },
    afterCleanup: 0,
    awayFromHome: { list: { "Podcasts and shows": true, Audiobooks: true }, hint: "Open Home, then come back here to see all its shelves." },
  });
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
console.log("hide-ui-settings: ok");
