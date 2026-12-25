// Pure helpers for the plugins view. No DOM, so node can test them (loader/plugin-meta.test.mjs).

export type Kind = "theme" | "extension";
export type PluginEntry = { name: string; kind: Kind; title: string; description: string };
export type Filter = "all" | "on" | "off";

/**
 * First line of the comment a file starts with, or "" when it doesn't start with one. A sentence that wraps
 * onto the next comment lines is followed to its end.
 */
export function firstComment(src: string): string {
  const m = /^\s*(?:\/\*([\s\S]*?)(?:\*\/|$)|((?:[ \t]*\/\/.*(?:\r?\n|$))+))/.exec(src);
  if (!m) return "";
  const lines = (m[1] ?? m[2]).split("\n").map((l) => l.replace(m[2] ? /^\s*\/+/ : /^\s*\*+/, "").trim());
  const start = lines.findIndex(Boolean);
  if (start < 0) return "";
  let text = lines[start];
  if (/(?<!\.)[.!?]$/.test(text)) return text;
  for (const line of lines.slice(start + 1)) {
    if (!line) break;
    const end = /^.*?(?<!\.)[.!?](?=\s|$)/.exec(line);
    text += ` ${end ? end[0] : line}`;
    if (end) return text;
  }
  return lines[start]; // no sentence end: the next lines are separate notes
}

/** Title and description from the file's first comment ("Name: what it does"), else from the file name. */
export function entry(name: string, src = ""): PluginEntry {
  const kind: Kind = name.endsWith(".css") ? "theme" : "extension";
  const base = name.replace(/\.(js|css)$/, "").replace(/^\d+-/, "").replace(/[-_.]+/g, " ");
  let title = base.charAt(0).toUpperCase() + base.slice(1);
  let description = firstComment(src);
  const m = /^([^:.]{1,40}):\s+(.+)$/.exec(description);
  if (m) [title, description] = [m[1], m[2]];
  return { name, kind, title, description };
}

/** `actions`: titles of the commands the plugin registered. */
export function visible(e: PluginEntry, query: string, filter: Filter, off: Set<string>, actions: string[] = []): boolean {
  if (filter === "on" && off.has(e.name)) return false;
  if (filter === "off" && !off.has(e.name)) return false;
  const text = [e.title, e.description, e.name, ...actions].join(" ").toLowerCase();
  return query.toLowerCase().split(/\s+/).every((word) => text.includes(word));
}
