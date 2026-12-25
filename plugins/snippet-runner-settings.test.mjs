// node plugins/snippet-runner-settings.test.mjs: the manager on the plugin's page, alone and with the dialog open over it.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const el = () => ({ style: {}, dataset: {}, kids: [], value: "", append(...k) { this.kids.push(...k); }, appendChild(k) { this.kids.push(k); }, focus() { focused++; }, remove() {} });
// Setting innerHTML gives fresh, empty form fields, and only selectors whose id or class is in the markup match.
const div = () => {
  let parts = {}, html = "";
  return Object.defineProperty(
    { ...el(), querySelector: (q) => (html.includes(q[0] === "#" ? `id="${q.slice(1)}"` : q[0] === "." ? `class="${q.slice(1)}"` : `<${q}`) ? (parts[q] ??= el()) : null) },
    "innerHTML",
    { get: () => html, set: (v) => ((html = v), (parts = {})) },
  );
};
let focused = 0, full = false, section, dialog;
const toasts = [], ran = [], commands = {}, styles = new Set();
const mem = {
  snippets: JSON.stringify([
    { id: "a", name: "First", kind: "js", code: 'ran.push("a")', auto: false },
    { id: "b", name: "Look", kind: "css", code: "p{color:red}", auto: false },
  ]),
};
vm.runInNewContext(readFileSync(new URL("./snippet-runner.js", import.meta.url), "utf8"), {
  console: { ...console, error() {} }, ran, setTimeout() {},
  document: {
    body: { appendChild: (x) => styles.add(x) },
    createElement: (t) => {
      if (t === "div") return div();
      const x = el();
      x.remove = () => styles.delete(x);
      return x;
    },
    querySelectorAll: () => [...styles],
  },
  solstice: {
    ready: Promise.resolve(),
    storage: () => ({
      get: (k, d) => (k in mem ? JSON.parse(mem[k]) : d),
      set: (k, v) => {
        if (full) throw new Error("quota");
        mem[k] = JSON.stringify(v);
      },
      remove: (k) => delete mem[k],
    }),
    commands: { register: (c) => (commands[c.id] = c), unregister: (id) => delete commands[id] },
    settings: { register: (x) => ((section = x), { refresh() {} }) },
    ui: {
      toast: (t) => toasts.push(t),
      button: (label, _, onClick) => ({ label, onClick }),
      dialog: (d) => ((dialog = d), { el: d.body.querySelector ? d.body : el() }),
    },
  },
});
await new Promise((r) => setImmediate(r));

const saved = () => JSON.parse(mem.snippets);
const view = (body, end) => {
  const rows = () => body.querySelector("ul").kids;
  return {
    rows,
    field: (k) => body.querySelector(`#solstice-snip-${k}${end}`),
    box: (i) => rows()[i].kids[1].kids[0],
    click: (label, i) => (i == null ? body.querySelector(".actions").kids : rows()[i].kids).find((b) => b.label === label).onClick(),
  };
};
const open = () => {
  const container = el();
  const cleanup = section.render(container);
  return { ...view(container.kids[0], "-page"), html: container.kids[0].innerHTML, cleanup };
};

assert.equal(section.file, "snippet-runner.js");
assert.deepEqual([...section.hideCommands], ["snippet-runner.manage"]);
let page = open();
assert.equal(focused, 0, "opening the page leaves focus alone");
assert.match(page.html, /full access to Spotify/);
assert.equal(page.rows().length, 2, "snippets stored earlier are listed");

// CSS switches on and off at once.
page.box(1).checked = true;
page.box(1).onchange();
assert.equal(saved()[1].auto, true);
assert.deepEqual([...styles].map((x) => x.textContent), ["p{color:red}"]);
page.box(1).checked = false;
page.box(1).onchange();
assert.equal(styles.size, 0);

// Refused: no code, and storage that is full.
page.field("name").value = "New";
page.click("Add snippet");
assert.equal(saved().length, 2);
page.field("kind").value = "js";
page.field("code").value = 'ran.push("new")';
full = true;
page.click("Add snippet");
assert.match(toasts.at(-1), /couldn't be saved/);
assert.equal(page.field("name").value, "New");
full = false;
page.click("Add snippet");
assert.equal(saved()[2].name, "New");
commands[`snippet-runner.run.${saved()[2].id}`].run();
assert.deepEqual(ran, ["new"]);

// The dialog over the page: other ids, and the page follows without losing unsaved typing.
page.field("name").value = "draft";
commands["snippet-runner.manage"].run();
const over = view(dialog.body, "");
assert.equal(dialog.body.querySelector("#solstice-snip-name-page"), null);
over.click("Edit", 0);
over.field("name").value = "Renamed";
over.click("Save changes");
assert.equal(page.rows()[0].kids[0].textContent, "Renamed (JavaScript)");
assert.equal(page.field("name").value, "draft");

// An untouched edit form on the page takes over what the dialog saved, so saving it can't bring old code back.
page.click("Edit", 0);
over.click("Edit", 0);
over.field("code").value = "2";
over.click("Save changes");
assert.equal(page.field("code").value, "2");

// A deleted snippet's run command goes too.
page.click("Delete", 0);
dialog.buttons[1].onClick(() => {});
assert.deepEqual(saved().map((x) => x.name), ["Look", "New"]);
assert.equal("snippet-runner.run.a" in commands, false);

// After leaving, the page can be opened again.
page.cleanup();
page = open();
assert.equal(page.rows().length, 2);
console.log("snippet-runner settings ok");
