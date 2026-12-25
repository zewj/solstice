// node loader/ui.test.mjs: runs ui.ts in headless Edge, because focus and <dialog> behaviour can't be faked in node.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";

async function checks() {
  const results = [];
  const check = (name, ok) => results.push([name, !!ok]);
  const { commands, dialog, confirmDialog, openPalette, toast } = ui;
  const page = document.getElementById("page");
  const target = document.getElementById("target");
  const focused = (el) => document.activeElement === el;
  const top = () => [...document.querySelectorAll("dialog")].pop();
  const closed = (el) => new Promise((r) => el.addEventListener("close", () => r()));
  const key = (k, init) => document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init }));
  const type = (text) => {
    document.activeElement.value = text;
    document.activeElement.dispatchEvent(new Event("input"));
  };
  const titles = () => [...top().querySelectorAll("li")].map((li) => li.textContent);
  const live = () => document.querySelector("[role=status]");
  const shut = (el) => {
    const p = closed(el);
    el.close();
    return p;
  };
  try {
    let ran = 0;
    commands.register({ id: "focus", title: "Focus target", keywords: "search box", run: () => target.focus() });
    commands.register({ id: "count", title: "Count <b>x</b>", run: () => ran++ });
    commands.register({ id: "reject", title: "Reject", run: () => Promise.reject(new Error("no")) });
    commands.register({ id: "throw", title: "Throw", run: () => { throw new Error("bad"); } });

    page.focus();
    openPalette();
    check("titles are text, not HTML", titles()[0] === "Count <b>x</b>");
    type("nothing");
    check("no match", titles()[0] === "No matching commands");
    key("ArrowDown");
    key("Enter");
    check("Enter without a match keeps the palette open", top());
    type("focus ");
    check("trailing space still matches", titles().join() === "Focus target");
    type("box target");
    check("words match in any order", titles().join() === "Focus target");
    type("count");
    key("Enter", { isComposing: true });
    check("Enter that commits an IME composition does not run", ran === 0 && top());
    let p = closed(top());
    key("Enter");
    await p;
    check("Enter runs", ran === 1);
    check("palette returns focus", focused(page));

    openPalette();
    type("focus");
    p = closed(top());
    key("Enter");
    await p;
    check("focus set by a command stays", focused(target));

    for (const [id, message] of [["reject", "Reject failed: no"], ["throw", "Throw failed: bad"]]) {
      openPalette();
      type(id);
      p = closed(top());
      key("Enter");
      await p;
      check(`${id}: failure toast`, live()?.lastChild?.textContent === message && live().parentNode === document.body);
    }

    page.focus();
    const tall = document.createElement("div");
    tall.style.height = "3000px";
    let d = dialog({ title: "Tall", body: tall });
    check("tall dialog opens at its top", d.el.scrollTop === 0);
    check("primary button has focus", document.activeElement.textContent === "Close");
    await shut(d.el);
    check("dialog returns focus", focused(page));

    const a = dialog({ title: "A", body: "a" });
    const b = dialog({ title: "B", body: "b" });
    toast("stacked");
    check("toast shows in the top dialog", live().parentNode === b.el);
    await shut(b.el);
    check("focus returns to the dialog underneath", a.el.contains(document.activeElement));
    check("toast moves to the dialog underneath", live().parentNode === a.el);
    await shut(a.el);
    check("then to the page", focused(page) && live().parentNode === document.body);

    let answer = confirmDialog("T", "text", "Delete");
    check("confirm focuses Cancel", document.activeElement.textContent === "Cancel");
    top().close();
    check("dismissed confirm is false", (await answer) === false);
    answer = confirmDialog("T", "text", "Delete");
    [...top().querySelectorAll("button")].find((x) => x.textContent === "Delete").click();
    check("confirmed is true", (await answer) === true);
  } catch (e) {
    check(`threw: ${e.stack}`, false);
  }
  await fetch("/result", { method: "POST", body: JSON.stringify(results) });
}

const entry = fileURLToPath(new URL("ui.ts", import.meta.url));
const js = buildSync({ entryPoints: [entry], bundle: true, format: "iife", globalName: "ui", write: false }).outputFiles[0].text;
const html = `<!DOCTYPE html><meta charset="utf-8"><button id="page">page</button><input id="target"><script>${js}\n(${checks})()</script>`;

let done;
const result = new Promise((r) => (done = r));
const server = createServer(async (req, res) => {
  if (req.method !== "POST") return res.setHeader("content-type", "text/html").end(html);
  let text = "";
  for await (const chunk of req) text += chunk;
  res.end();
  done(JSON.parse(text));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));

const profile = mkdtempSync(join(tmpdir(), "solstice-ui-test-"));
const edge = spawn(join(process.env["ProgramFiles(x86)"] ?? "C:/Program Files (x86)", "Microsoft/Edge/Application/msedge.exe"), [
  "--headless", "--disable-gpu", "--no-first-run", `--user-data-dir=${profile}`, "--remote-debugging-port=0",
  `http://127.0.0.1:${server.address().port}/`,
], { stdio: "ignore" });
edge.on("error", (e) => done([[`Edge did not start: ${e.message}`, false]]));
const timer = setTimeout(() => done([["timed out after 30 s", false]]), 30000);

const results = await result;
clearTimeout(timer);
const exited = new Promise((r) => (edge.pid ? edge.once("exit", r) : r()));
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
