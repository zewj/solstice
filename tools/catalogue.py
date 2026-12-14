# Rewrites the "## Plugins" section of README.md from each plugin's first comment line. Run from the repo root.
import os, re

rows = []
for f in sorted(os.listdir("plugins")):
    if f.endswith(".js"):
        first = open(f"plugins/{f}", encoding="utf-8").readline().strip()
        rows.append(f"| `{f}` | {re.sub(r'^//\s*', '', first)} |")
section = (
    "## Plugins (in `plugins/`)\n\nCopy any into the extensions folder. Every action is in the command palette "
    "(**Alt+Shift+K**). Plugins that change how Spotify looks start switched off.\n\n"
    "| File | What it does |\n|---|---|\n" + "\n".join(rows) + "\n\n"
)
s = open("README.md", encoding="utf-8").read()
start, end = s.index("## Plugins (in `plugins/`)"), s.index("## Writing an extension")
open("README.md", "w", encoding="utf-8", newline="\n").write(s[:start] + section + s[end:])
print(len(rows), "plugins")
