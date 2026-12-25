// node tools/licenses.mjs > THIRD-PARTY-LICENSES.txt: the licenses of everything built into solstice.exe and the editor.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const print = (name, dir) => {
  const files = readdirSync(dir).filter((f) => /^(licen[sc]e|copying|notice)/i.test(f));
  if (!files.length) throw new Error(`no license file for ${name} in its package`);
  for (const f of files) console.log(`${"=".repeat(80)}\n${name} (${f})\n\n${readFileSync(join(dir, f), "utf8").trim()}\n`);
};

const lock = JSON.parse(readFileSync("package-lock.json", "utf8")).packages;
for (const [path, p] of Object.entries(lock)) if (path && !/esbuild/.test(path) && existsSync(path)) print(`${path.replace("node_modules/", "")} ${p.version}`, path);

const meta = JSON.parse(execFileSync("cargo", ["metadata", "--format-version", "1", "--filter-platform", "x86_64-pc-windows-msvc"], { maxBuffer: 1e9 }));
for (const p of meta.packages) if (p.source) print(`${p.name} ${p.version}`, dirname(p.manifest_path));
