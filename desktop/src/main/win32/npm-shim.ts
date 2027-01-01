// npm, pnpm and yarn install a command-line tool on Windows as <name>.cmd, a
// batch file that runs a script with Node. cmd.exe would parse the harness's
// arguments (a prompt) a second time, so FounderOS never runs the batch file:
// it reads the program the shim names and starts that.

import fs from "node:fs";
import path from "node:path";

export interface ShimTarget {
  /** What to start, then the arguments that come before the harness's own. */
  file: string;
  prefix: string[];
}

const TARGET = /"(?:%~dp0|%dp0%)\\?([^"%]+\.(?:js|cjs|mjs|exe))"(?:\s+%\*)/i;

export function parseShim(text: string): string | null {
  const m = TARGET.exec(text);
  return m?.[1] ? m[1].replace(/\//g, "\\") : null;
}

const isFile = (p: string): boolean => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

export function resolveShim(shim: string, pathDirs: readonly string[], io: { read: (p: string) => string; isFile: (p: string) => boolean } = { read: (p) => fs.readFileSync(p, "utf8"), isFile }): ShimTarget | null {
  let rel: string | null;
  try {
    rel = parseShim(io.read(shim));
  } catch {
    return null;
  }
  if (!rel) return null;
  const dir = path.win32.dirname(shim);
  const target = path.win32.resolve(dir, rel);
  if (!io.isFile(target)) return null;
  if (/\.exe$/i.test(target)) return { file: target, prefix: [] };
  const node = [dir, ...pathDirs].map((d) => path.win32.join(d, "node.exe")).find((p) => path.win32.isAbsolute(p) && io.isFile(p));
  return node ? { file: node, prefix: [target] } : null;
}

/** The names Windows would run for a bare command, in order. */
export function windowsCandidates(command: string): string[] {
  return /\.(exe|cmd|com)$/i.test(command) ? [command] : [`${command}.exe`, `${command}.cmd`];
}
