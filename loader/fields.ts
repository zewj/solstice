// Turns one registered settings section into form controls for the plugin's page.
import type { Field, Option, Section } from "./settings";
import { button, toast } from "./ui";

type Props = Record<string, unknown>;
/** Small element builder: properties, except aria-*, data-* and role, which are attributes. Text is never parsed as HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: (Node | string | null | undefined)[]) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null) continue;
    if (/^(aria-|data-|role$)/.test(k)) el.setAttribute(k, String(v));
    else (el as any)[k] = v;
  }
  el.append(...children.filter((c): c is Node | string => c != null));
  return el;
}

/** Checkbox styled as a switch. The label around it makes the hit area 44 px. */
export function switchBox(checked: boolean, name: string, onToggle: (on: boolean, box: HTMLInputElement) => void): HTMLLabelElement {
  const box = h("input", { type: "checkbox", className: "solp-switch", role: "switch", checked, "aria-label": name });
  box.onchange = () => onToggle(box.checked, box);
  return h("label", { className: "solp-hit" }, box);
}

const message = (e: any): string => String(e?.message ?? e);
const call = async <T>(v: T[] | (() => T[] | Promise<T[]>)): Promise<T[]> => (typeof v === "function" ? v() : v);
let ids = 0;

export type Mounted = { el: HTMLElement; refresh: () => void; cleanup: () => void };

/** `ran` is called after a button field finished: its action may have changed other values. */
export function mountSection(section: Section, ran: () => void): Mounted {
  const el = h("div", { className: "solp-section" });
  if (section.title) el.append(h("h5", { textContent: section.title }));
  const fields = [...(section.fields ?? [])].map((f) => {
    try {
      return mountField(f, ran);
    } catch (e) {
      console.error("[solstice] settings field", e);
      return { el: h("p", { className: "solp-error", textContent: `A setting couldn't be shown: ${message(e)}` }), refresh() {} };
    }
  });
  el.append(...fields.map((f) => f.el));
  let cleanup: void | (() => void);
  if (section.render) {
    const box = h("div", { className: "solp-custom" });
    el.append(box);
    try {
      cleanup = section.render(box);
    } catch (e) {
      console.error("[solstice] settings render", e);
      box.replaceChildren(h("p", { className: "solp-error", textContent: `These settings couldn't be shown: ${message(e)}` }));
    }
  }
  return {
    el,
    refresh: () => fields.forEach((f) => f.refresh()),
    cleanup() {
      try {
        if (typeof cleanup === "function") cleanup();
      } catch (e) {
        console.error("[solstice] settings cleanup", e);
      }
    },
  };
}

function mountField(f: Field, ran: () => void): { el: HTMLElement; refresh: () => void } {
  const id = `solp-f${++ids}`;
  const status = h("p", { className: "solp-status", role: "status" });
  const label = h("label", { textContent: f.label });
  const text = h("div", { className: "solp-label" }, label, f.help ? h("p", { id: `${id}-help`, className: "solp-sub", textContent: f.help }) : null);
  const slot = h("div", { className: "solp-control" });
  const el = h("div", { className: `solp-field solp-${f.type}` }, text, slot, status);
  const say = (msg: string, bad = false) => {
    status.textContent = msg;
    status.classList.toggle("solp-error", bad);
    control.setAttribute("aria-invalid", String(bad));
  };

  if (f.type === "button") {
    const b = button(f.button, false, async () => {
      if (b.getAttribute("aria-disabled") === "true") return;
      b.setAttribute("aria-disabled", "true"); // not `disabled`: that would drop keyboard focus
      status.classList.remove("solp-error");
      status.textContent = "Working…";
      try {
        const result = await f.run();
        status.textContent = typeof result === "string" ? result : "Done.";
        ran();
      } catch (e) {
        status.classList.add("solp-error");
        status.textContent = message(e);
      }
      b.removeAttribute("aria-disabled");
    });
    label.id = `${id}-label`;
    b.id = label.htmlFor = id;
    b.setAttribute("aria-describedby", f.help ? `${label.id} ${id}-help` : label.id);
    slot.append(b);
    return { el, refresh() {} };
  }

  const make = (type: string, props: Props = {}) => h("input", { type, ...props });
  let control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
  let options: { value: string | number; label: string }[] = [];
  let output: HTMLOutputElement | undefined;
  const unit = "unit" in f && f.unit ? ` ${f.unit}` : "";
  switch (f.type) {
    case "toggle":
      control = make("checkbox", { className: "solp-switch", role: "switch" });
      break;
    case "select":
      control = h("select");
      break;
    case "textarea":
      control = h("textarea", { rows: 5, placeholder: f.placeholder, spellcheck: false });
      break;
    case "secret":
      control = make("password", { placeholder: f.placeholder, autocomplete: "off" });
      break;
    case "number":
    case "range":
      control = make(f.type, { min: f.min ?? "", max: f.max ?? "", step: f.step ?? "any" });
      break;
    case "text":
    case "time":
      control = make(f.type, { placeholder: "placeholder" in f ? f.placeholder : undefined });
      break;
    default:
      return { el: h("p", { className: "solp-error", textContent: `Unknown setting type: ${(f as any).type}` }), refresh() {} };
  }
  control.id = label.htmlFor = id;
  if (f.help) control.setAttribute("aria-describedby", `${id}-help`);
  slot.append(f.type === "toggle" ? h("span", { className: "solp-hit" }, control) : control);
  if (f.type === "range") slot.append((output = h("output")));
  else if (unit) slot.append(h("span", { className: "solp-sub", textContent: unit.trim() }));
  if (f.type === "text" && f.suggestions) {
    const list = h("datalist", { id: `${id}-list` });
    control.setAttribute("list", list.id);
    slot.append(list);
    call(f.suggestions).then((all) => list.append(...all.map((value) => h("option", { value }))), () => {}); // only a convenience
  }

  let shown = ""; // what the control held after the last read, to tell the user's unsaved typing apart
  let turn = 0; // a slow read or save must not overwrite a newer one
  const held = () => (control instanceof HTMLInputElement && control.type === "checkbox" ? String(control.checked) : control.value);
  const show = (v: any) => {
    if (f.type === "toggle") (control as HTMLInputElement).checked = !!v;
    else if (f.type === "select") control.value = String(options.findIndex((o) => o.value === v));
    else control.value = String(v ?? "");
    if (output) output.textContent = control.value + unit;
    shown = held();
  };
  /** `from`: what the control held when this began. Typed on since: that newer text stays, and saves by itself. */
  const read = async (keepStatus = false, from = held()) => {
    const mine = ++turn;
    try {
      if (f.type === "select") {
        const list = (await call<Option>(f.options)).map((o) => (typeof o === "string" ? { value: o, label: o } : o));
        if (mine !== turn || held() !== from) return;
        options = list;
        control.replaceChildren(...list.map((o, i) => h("option", { value: String(i), textContent: o.label })));
        from = held();
      }
      const v = await f.get();
      if (mine !== turn) return;
      if (held() === from) show(v);
      control.disabled = false;
      if (!keepStatus) say("");
    } catch (e) {
      if (mine !== turn) return;
      control.disabled = true;
      say(`Couldn't read this setting: ${message(e)}`, true);
    }
  };
  let queue = Promise.resolve(); // one save at a time: a slow old one must not land after a newer one
  let pending = 0;
  const save = () => {
    let value: any = control.value;
    if (f.type === "toggle") value = (control as HTMLInputElement).checked;
    else if (f.type === "select") value = options[Number(control.value)].value;
    else if (f.type === "number" || f.type === "range" || f.type === "time") {
      if (!control.value || !control.checkValidity()) {
        return say(control.value ? control.validationMessage : f.type === "time" ? "Enter a time." : "Enter a number.", true);
      }
      if (f.type !== "time") value = Number(control.value);
    }
    const from = held();
    turn++; // a read under way would bring back the old value
    pending++;
    say("");
    queue = queue.then(async () => {
      let refused = "";
      try {
        await (f.set as (v: unknown) => unknown)(value);
      } catch (e) {
        refused = `Not saved: ${message(e)}`;
      }
      if (--pending) return; // a newer value is next in line
      if (refused && !el.isConnected) toast(`${f.label}: ${refused}`, 6000);
      if (refused) say(refused, true);
      await read(!!refused, from); // the plugin may have tidied the value
    });
  };
  control.disabled = true; // until the first read
  control.onchange = save;
  if (output) (control as HTMLInputElement).oninput = () => (output!.textContent = control.value + unit);
  read();
  return {
    el,
    refresh() {
      if (pending) return; // the save reads again when it is done
      if (document.activeElement === control && held() !== shown) return; // being typed, not saved yet
      read(status.classList.contains("solp-error"));
    },
  };
}
