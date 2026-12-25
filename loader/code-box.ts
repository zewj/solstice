// A CSS text box: a plain textarea at once, replaced by the code editor (dist/solstice-editor.js) when that has loaded.
import { h } from "./fields";

export type CodeOptions = {
  value: string;
  label: string;
  /** Id of the element that explains the keys. */
  describedBy: string;
  readOnly: boolean;
  onInput: (text: string) => void;
  /** CSS variables Spotify and the themes define, for completion. */
  variables: () => string[];
};
export type CodeBox = {
  get: () => string;
  /** Text from elsewhere: doesn't call onInput. */
  set: (text: string) => void;
  /** Adds text below the cursor's line, as if typed. */
  insert: (text: string) => void;
  focus: () => void;
  lock: (on: boolean) => void;
  destroy: () => void;
};

let loading: Promise<void> | null = null;
function loadEditor(): Promise<void> {
  return (loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "/solstice-editor.js";
    script.onload = () => ((window as any).solsticeEditor ? resolve() : reject(new Error("the file has no editor in it")));
    script.onerror = () => reject(new Error("the file couldn't be loaded"));
    document.head.append(script);
  }).catch((e) => {
    loading = null; // try again the next time
    throw e;
  }));
}

function plain(into: HTMLElement, o: CodeOptions): CodeBox {
  const el = h("textarea", { value: o.value, spellcheck: false, readOnly: o.readOnly, "aria-label": o.label, "aria-describedby": o.describedBy });
  el.oninput = () => o.onInput(el.value);
  into.append(el);
  return {
    get: () => el.value,
    set: (text) => void (el.value = text),
    insert(text) {
      const nl = el.value.indexOf("\n", el.selectionEnd);
      const at = nl < 0 ? el.value.length : nl;
      el.focus();
      el.setSelectionRange(at, at);
      // Deprecated, and still the one way that keeps the textarea's own undo.
      document.execCommand("insertText", false, (at && el.value[at - 1] !== "\n" ? "\n\n" : "") + text);
    },
    focus: () => el.focus(),
    lock: (on) => void (el.readOnly = on),
    destroy: () => el.remove(),
  };
}

/** `loaded(false)`: the code editor couldn't be loaded and the textarea stays. */
export function codeBox(into: HTMLElement, o: CodeOptions, loaded: (ok: boolean) => void): CodeBox {
  let box = plain(into, o);
  let gone = false;
  let locked = o.readOnly;
  loadEditor().then(
    () => {
      if (gone) return;
      const focused = into.contains(document.activeElement);
      const value = box.get();
      box.destroy();
      box = (window as any).solsticeEditor(into, { ...o, value, readOnly: locked });
      if (focused) box.focus();
      loaded(true);
    },
    (e) => {
      console.warn("[solstice] code editor", e);
      if (!gone) loaded(false);
    },
  );
  return {
    get: () => box.get(),
    set: (text) => void (box.get() !== text && box.set(text)),
    insert: (text) => box.insert(text),
    focus: () => box.focus(),
    lock(on) {
      if (locked !== on) box.lock((locked = on));
    },
    destroy() {
      gone = true;
      box.destroy();
    },
  };
}
