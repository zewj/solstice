# Rewrites the "## Plugins" section of README.md from each plugin's first comment sentence (the same rule as firstComment in
# loader/plugin-meta.ts, so this table and the in-app Plugins view agree). Run from the repo root.
import os, re


def first_comment(src):
    lines = []
    for l in src.lstrip("\ufeff").splitlines():
        if not l.strip().startswith("//"):
            break
        lines.append(l.strip().lstrip("/").strip())
    text = lines[0] if lines else ""
    if re.search(r"(?<!\.)[.!?]$", text):
        return text
    for l in lines[1:]:
        if not l:
            break
        end = re.match(r".*?(?<!\.)[.!?](?=\s|$)", l)
        text += " " + (end[0] if end else l)
        if end:
            return text
    return lines[0] if lines else ""


rows = []
for f in sorted(os.listdir("plugins")):
    if f.endswith(".js"):
        first = first_comment(open(f"plugins/{f}", encoding="utf-8").read()).replace("|", "\\|")
        rows.append(f"| `{f}` | {first} |")
section = (
    "## Plugins (in `plugins/`)\n\nCopy any into the extensions folder. Every action is in the command palette "
    "(**Alt+Shift+K**). Plugins that change how Spotify looks start switched off.\n\n"
    "| File | What it does |\n|---|---|\n" + "\n".join(rows) + "\n\n"
)
s = open("README.md", encoding="utf-8").read()
start, end = s.index("## Plugins (in `plugins/`)"), s.index("## Writing an extension")
open("README.md", "w", encoding="utf-8", newline="\n").write(s[:start] + section + s[end:])
print(len(rows), "plugins")
