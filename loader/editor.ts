// The code editor (CodeMirror 6). Built as its own file, dist/solstice-editor.js, and loaded the first time an editor opens: see code-box.ts.
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { css, cssLanguage } from "@codemirror/lang-css";
import { bracketMatching, HighlightStyle, indentUnit, syntaxHighlighting } from "@codemirror/language";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { Annotation, Compartment, EditorState } from "@codemirror/state";
import { drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import type { CodeBox, CodeOptions } from "./code-box";

const fromOutside = Annotation.define<boolean>();

// Mixed with the text color, so they keep their contrast on dark and on light themes.
const hue = (name: string, fallback: string) => `color-mix(in srgb, var(${name}, ${fallback}) 55%, var(--text-base, #fff))`;
const text = (percent: number) => `color-mix(in srgb, var(--text-base, #fff) ${percent}%, transparent)`;
const colors = HighlightStyle.define([
  { tag: t.comment, color: "var(--sub)", fontStyle: "italic" },
  { tag: [t.className, t.tagName, t.labelName, t.attributeName], color: hue("--text-announcement", "#539df5") },
  { tag: [t.keyword, t.definitionKeyword, t.modifier], color: hue("--text-negative", "#f3727f") },
  { tag: [t.number, t.unit, t.color, t.string, t.atom], color: hue("--text-warning", "#ffa42b") },
]);

const look = EditorView.theme({
  "&": { height: "100%", color: "var(--text-base,#fff)", backgroundColor: "var(--background-elevated-base,#1f1f1f)" },
  "&.cm-focused": { outline: "none" }, // the frame around it (.solp-code) shows the focus
  ".cm-scroller": { fontFamily: "Consolas,'Cascadia Code',monospace", fontSize: "13px", lineHeight: "1.55", overflow: "auto" },
  ".cm-content": { caretColor: "var(--text-base,#fff)" },
  ".cm-cursor": { borderLeftColor: "var(--text-base,#fff)" },
  ".cm-gutters": { color: "var(--sub)", backgroundColor: "var(--background-elevated-base,#1f1f1f)", border: "0" },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: text(6) },
  ".cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground": { background: text(24) },
  ".cm-selectionMatch, .cm-matchingBracket, &.cm-focused .cm-matchingBracket": { backgroundColor: text(16), color: "inherit" },
  ".cm-searchMatch": { backgroundColor: "transparent", outline: "1px solid var(--edge)" },
  ".cm-searchMatch-selected": { backgroundColor: text(30) },
  ".cm-panels, .cm-tooltip": { color: "var(--text-base,#fff)", backgroundColor: "var(--background-elevated-highlight,#2a2a2a)" },
  ".cm-panels.cm-panels-top": { borderBottom: "1px solid var(--edge)" },
  ".cm-panel.cm-search": { padding: "8px 44px 8px 8px", fontSize: "13px" },
  ".cm-panel.cm-search label": { display: "inline-flex", alignItems: "center", gap: "6px", minHeight: "32px", marginRight: "12px", fontSize: "13px" },
  ".cm-panel.cm-search input[type=checkbox]": { width: "16px", height: "16px", margin: "0" },
  ".cm-panel.cm-search [name=close]": { width: "32px", height: "32px", fontSize: "20px", color: "inherit", cursor: "pointer" },
  ".cm-button": { backgroundImage: "none", background: "transparent", border: "1px solid var(--edge)", borderRadius: "4px", color: "inherit", minHeight: "32px", padding: "4px 10px", margin: "2px 6px 2px 0", cursor: "pointer", fontSize: "13px" },
  ".cm-tooltip": { border: "1px solid var(--edge)", borderRadius: "4px" },
  ".cm-tooltip-autocomplete > ul > li": { padding: "3px 8px" },
  ".cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: "var(--text-base,#fff)", color: "var(--background-base,#121212)" },
});

(window as any).solsticeEditor = (parent: HTMLElement, o: CodeOptions): CodeBox => {
  const locked = new Compartment();
  const lock = (on: boolean) => EditorState.readOnly.of(on); // still focusable, to select and copy
  let names: string[] | undefined;
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: o.value,
      extensions: [
        lineNumbers(), highlightActiveLineGutter(), highlightSpecialChars(), history(), drawSelection(), bracketMatching(), closeBrackets(),
        autocompletion(), highlightActiveLine(), highlightSelectionMatches(), search({ top: true }), indentUnit.of("  "),
        css(), syntaxHighlighting(colors), look, EditorView.lineWrapping,
        cssLanguage.data.of({
          autocomplete(ctx: any) {
            const word = ctx.matchBefore(/--[\w-]*/);
            if (!word) return null;
            names ??= o.variables();
            return { from: word.from, options: names.map((label) => ({ label, type: "variable" })), validFor: /^--[\w-]*$/ };
          },
        }),
        keymap.of([...closeBracketsKeymap, ...completionKeymap, ...searchKeymap, ...historyKeymap, ...defaultKeymap, indentWithTab]),
        EditorView.contentAttributes.of({ "aria-label": o.label, "aria-describedby": o.describedBy }),
        EditorView.updateListener.of((u) => {
          if (u.docChanged && !u.transactions.some((tr) => tr.annotation(fromOutside))) o.onInput(u.state.doc.toString());
        }),
        locked.of(lock(o.readOnly)),
      ],
    }),
  });
  return {
    get: () => view.state.doc.toString(),
    set(next) {
      // Only the part that differs, so the cursor and the scroll position stay. Undo brings the old text back.
      const old = view.state.doc.toString();
      let a = 0;
      while (a < old.length && old[a] === next[a]) a++;
      let z = 0;
      while (z < old.length - a && z < next.length - a && old[old.length - 1 - z] === next[next.length - 1 - z]) z++;
      view.dispatch({ changes: { from: a, to: old.length - z, insert: next.slice(a, next.length - z) }, annotations: fromOutside.of(true) });
    },
    insert(added) {
      const line = view.state.doc.lineAt(view.state.selection.main.to);
      const insert = (line.length ? "\n\n" : "") + added;
      view.dispatch({ changes: { from: line.to, insert }, selection: { anchor: line.to + insert.length }, scrollIntoView: true, userEvent: "input" });
      view.focus();
    },
    focus: () => view.focus(),
    lock: (on) => view.dispatch({ effects: locked.reconfigure(lock(on)) }),
    destroy: () => view.destroy(),
  };
};
