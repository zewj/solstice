// node plugins/webhooks-settings.test.mjs: the form on the Solstice page and in the dialog. No real requests.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const tick = () => new Promise((r) => setImmediate(r));
class El {
  constructor(tag) {
    Object.assign(this, { tag, children: [], style: {}, attrs: {}, value: "", textContent: "" });
  }
  append(...c) {
    this.children.push(...c);
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
  }
  all(test) {
    return this.children.filter((c) => c instanceof El).flatMap((c) => [...(test(c) ? [c] : []), ...c.all(test)]);
  }
}
const view = (root) => {
  const checks = Object.fromEntries(root.all((e) => e.tag === "label" && e.children[0]?.type === "checkbox").map((l) => [l.children[1], l.children[0]]));
  return { area: root.all((e) => e.tag === "textarea")[0], status: root.all((e) => e.attrs.role === "status")[0], checks };
};

async function load(stored) {
  const t = { stored, calls: [], toasts: [], commands: {}, reply: async () => ({ status: 200 }) };
  const ctx = {
    console: { warn() {} },
    URL, AbortSignal,
    window: {},
    document: { createElement: (tag) => new El(tag) },
    fetch: (url, opts) => (t.calls.push({ url, mode: opts.mode, body: JSON.parse(opts.body) }), t.reply(url, opts)),
    solstice: {
      ready: Promise.resolve(),
      storage: () => ({ get: (k, d) => t.stored[k] ?? d, set: (k, v) => void (t.stored[k] = JSON.parse(JSON.stringify(v))) }),
      commands: { register: (c) => (t.commands[c.id] = c) },
      player: { onChange: (fn) => ((t.change = fn), () => {}) },
      settings: { register: (s) => ((t.section = s), { refresh() {} }) },
      ui: {
        toast: (m) => t.toasts.push(m),
        button: (label, primary, onclick) => Object.assign(new El("button"), { textContent: label, onclick }),
        dialog: (o) => (t.dialog = o),
      },
    },
  };
  vm.runInNewContext(readFileSync(new URL("./webhooks.js", import.meta.url), "utf8"), ctx);
  await tick();
  return t;
}
const open = (t) => {
  const box = new El("div");
  const cleanup = t.section.render(box);
  const press = (label) => box.all((e) => e.tag === "button" && e.textContent === label)[0].onclick();
  return { ...view(box), press, cleanup };
};
const state = (n, isPaused = false) => ({ isPaused, item: { uri: `spotify:track:${n}`, name: `T${n}` } });

const A = "https://a.example/hook?token=secret", B = "https://a.example/other/secret";

// Stored values are read, and saved URLs start hidden.
let t = await load({ urls: [A], events: { start: true, pause: false, resume: true } });
assert.equal(t.section.file, "webhooks.js");
assert.ok(t.section.hideCommands.every((id) => t.commands[id]), "hidden commands stay in the palette");
let p = open(t);
assert.equal(p.area.value, A);
assert.deepEqual(["Track starts", "Pause", "Resume"].map((k) => p.checks[k].checked), [true, false, true]);
assert.equal(p.area.style.webkitTextSecurity, "disc");
p.checks["Show URLs"].checked = true;
p.checks["Show URLs"].onchange();
assert.equal(p.area.style.webkitTextSecurity, "none");

// Typing alone changes nothing. Save applies to the next event.
p.area.value = ` ${A} \n\n${B}\n${A}`;
p.checks["Track starts"].checked = false;
p.checks.Pause.checked = true;
assert.deepEqual(t.stored.urls, [A]);
p.press("Save");
assert.deepEqual(t.stored, { urls: [A, B], events: { start: false, pause: true, resume: true } });
assert.equal(p.status.textContent, "Saved: sending to 2 URLs.");
assert.equal(p.area.style.webkitTextSecurity, "disc", "hidden again once saved");
t.change(state(1));
t.change(state(2));
t.change(state(2, true));
await tick();
assert.deepEqual(t.calls.map((c) => [c.url, c.body.event]), [[A, "pause"], [B, "pause"]]);

// Bad URLs are rejected without repeating what may be a token.
for (const bad of ["a.example/hook?token=secret", "ftp://a.example/secret", "https://me:secret@a.example/"]) {
  p.area.value = `${A}\n${bad}`;
  p.press("Save");
  assert.match(p.status.textContent, /^Can't use: URL 2/);
  assert.ok(!p.status.textContent.includes("secret"), p.status.textContent);
  t.calls = [];
  await p.press("Send test");
  assert.equal(t.calls.length, 0);
}
assert.deepEqual(t.stored.urls, [A, B], "nothing was saved");

// Send test uses the fixed sample; results name URLs by position and host.
p.area.value = `${A}\n${B}`;
t.reply = async (url, { mode }) => {
  if (url === B && mode === "cors") throw new TypeError("Failed to fetch");
  return { status: 204 };
};
await p.press("Send test");
assert.ok(t.calls.every((c) => c.body.event === "test" && c.body.track.uri === "spotify:track:test"));
assert.match(p.status.textContent, /^URL 1 \(a\.example\): HTTP 204\nURL 2 \(a\.example\): sent;/);
assert.ok(!p.status.textContent.includes("secret"));

// The dialog uses the same form, and a save there updates the open page.
t.commands["webhooks.settings"].run();
const d = view(t.dialog.body);
let closed = 0;
const save = () => t.dialog.buttons.find((b) => b.label === "Save").onClick(() => closed++);
assert.equal(d.area.value, `${A}\n${B}`);
d.area.value = "nope";
save();
assert.equal(closed, 0, "stays open on a bad URL");
d.area.value = "";
save();
assert.deepEqual([closed, t.stored.urls, p.area.value], [1, [], ""]);
assert.deepEqual(t.toasts, ["Webhooks: off (no URLs)"]);
p.cleanup();
save();
assert.equal(closed, 2, "saving works after the page is gone");

// Nothing stored: every event on, and the empty field is readable.
p = open(await load({}));
assert.ok(["Track starts", "Pause", "Resume"].every((k) => p.checks[k].checked));
assert.equal(p.area.style.webkitTextSecurity, "none");
console.log("webhooks settings tests passed");
