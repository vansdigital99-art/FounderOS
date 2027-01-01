#!/usr/bin/env node
// The Windows server's messages say PC where they name the computer it runs
// on, as the Windows web build does (web/vite-wording.ts). Writes changed
// copies of the Go files and a `go build -overlay` file; sources stay as they are.
// Usage: node scripts/pc-wording.mjs <backend folder> <output folder>

import fs from "node:fs";
import path from "node:path";

const [backend, out] = process.argv.slice(2).map((p) => path.resolve(p));
const OWN = /\b(this|your|your own|owner's|owner’s) Mac(?![A-Za-z])/gi;
const ADD = /\b(add|register) a Mac(?![A-Za-z])/gi;
// Comments are skipped; only string literals change.
const TOKEN = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\\n])+'|"(?:\\.|[^"\\\n])*"|`[^`]*`/g;
export const pcLiterals = (code) => code.replace(TOKEN, (t) => (/^["`]/.test(t) ? t.replace(OWN, "$1 PC").replace(ADD, "$1 a PC") : t));

const Replace = {};
fs.rmSync(out, { recursive: true, force: true });
for (const e of fs.readdirSync(path.join(backend, "internal"), { recursive: true, withFileTypes: true })) {
  if (!e.isFile() || !e.name.endsWith(".go") || e.name.endsWith("_test.go")) continue;
  const file = path.join(e.parentPath, e.name);
  const code = fs.readFileSync(file, "utf8");
  const pc = pcLiterals(code);
  if (pc === code) continue;
  const copy = path.join(out, path.relative(backend, file));
  fs.mkdirSync(path.dirname(copy), { recursive: true });
  fs.writeFileSync(copy, pc);
  Replace[file] = copy;
}
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "overlay.json"), JSON.stringify({ Replace }, null, 1));
console.log(`PC wording in ${Object.keys(Replace).length} files`);
