// The environment variables the owner set for themselves (HKCU\\Environment)
// or the computer sets for everyone: names only. A Windows shell has no login
// profile that sets them again, so a terminal takes their values from the
// app's own environment, less T-10's strip list (terminals/env.ts).

import { execFileSync } from "node:child_process";
import { system32 } from "./spawn";

const KEYS = ["HKCU\\Environment", "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment"];

/** Names from `reg query`: "    NAME    REG_SZ    value". */
export function parseRegNames(text: string): string[] {
  return text.split(/\r?\n/).flatMap((l) => /^ {4}(.+?) {4}REG_\w+/.exec(l)?.[1] ?? []);
}

let cached: string[] | null = null;
export function ownEnvNames(): string[] {
  if (process.platform !== "win32") return [];
  cached ??= KEYS.flatMap((k) => {
    try {
      return parseRegNames(execFileSync(system32("reg.exe"), ["query", k], { encoding: "utf8", windowsHide: true, timeout: 5000 }));
    } catch {
      return [];
    }
  });
  return cached;
}
