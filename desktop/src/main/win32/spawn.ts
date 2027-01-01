// Windows process helpers for the services main starts (the engine, the local
// server, Postgres). Plain Node, no electron import.

import { execFile, type SpawnOptions } from "node:child_process";
import path from "node:path";

export interface SpawnPlan {
  file: string;
  args: string[];
  options: SpawnOptions;
}

/**
 * How to start a program that may be a .bat or .cmd launcher. Node refuses to
 * spawn those directly (CVE-2024-27980), so they run through cmd.exe with one
 * verbatim, quoted command line. `args` are ours (fixed words), never input.
 */
export function launcherPlan(file: string, args: string[], platform: string = process.platform): SpawnPlan {
  if (platform !== "win32") return { file, args, options: {} };
  if (!/\.(bat|cmd)$/i.test(file)) return { file, args, options: { windowsHide: true } };
  for (const a of args) if (!/^[A-Za-z0-9_.-]+$/.test(a)) throw new Error(`not a plain launcher argument: ${a}`);
  return {
    file: path.win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "cmd.exe"),
    args: ["/d", "/s", "/c", `"${[`"${file}"`, ...args].join(" ")}"`],
    options: { windowsVerbatimArguments: true, windowsHide: true },
  };
}

export function system32(name: string): string {
  return path.win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", name);
}

/** Ends a process and everything it started. Never rejects. */
export function killTree(pid: number | undefined): Promise<void> {
  if (!pid || pid <= 4) return Promise.resolve();
  return new Promise((resolve) => {
    execFile(system32("taskkill.exe"), ["/PID", String(pid), "/T", "/F"], { windowsHide: true, timeout: 10_000 }, () => resolve());
  });
}
