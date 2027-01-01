#!/usr/bin/env node
// Cross-platform launcher for package.json scripts:
//   node scripts/run.mjs [KEY=VALUE ...] command [args ...]
// Sets the KEY=VALUE pairs (cmd.exe has no such syntax) and runs *.sh files
// with bash. On Windows that is Git Bash, never System32\bash.exe (WSL).

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const env = { ...process.env };
while (args.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(args[0])) {
  const pair = args.shift();
  const eq = pair.indexOf("=");
  env[pair.slice(0, eq)] = pair.slice(eq + 1);
}
const command = args.shift();
if (!command) {
  console.error("usage: run.mjs [KEY=VALUE ...] command [args ...]");
  process.exit(2);
}
const win = process.platform === "win32";

export function gitBash() {
  if (!win) return "bash";
  const candidates = [env.FOS_BASH];
  for (const root of [env.ProgramW6432, env.ProgramFiles, env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, "Programs")]) {
    if (root) candidates.push(path.join(root, "Git", "bin", "bash.exe"));
  }
  // git.exe on PATH sits in <Git>\cmd or <Git>\bin.
  for (const dir of (env.PATH ?? env.Path ?? "").split(path.delimiter)) {
    if (dir && fs.existsSync(path.join(dir, "git.exe"))) candidates.push(path.join(path.dirname(dir), "bin", "bash.exe"));
  }
  const found = candidates.find((c) => c && fs.existsSync(c));
  if (!found) {
    console.error("Git Bash was not found. Install Git for Windows, or set FOS_BASH to its bash.exe.");
    process.exit(1);
  }
  return found;
}

const r = command.endsWith(".sh")
  ? spawnSync(gitBash(), [command, ...args], { stdio: "inherit", env })
  : // .cmd shims need a shell on Windows; these arguments come from package.json.
    spawnSync(command, args, { stdio: "inherit", env, shell: win });
if (r.error) console.error(r.error.message);
process.exit(r.status ?? 1);
