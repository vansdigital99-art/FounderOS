// What the desktop tests need to run for real on Windows too: a shell, a
// program, a parent environment and the pane host a packaged app brings.
// Not used by the app.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { usePaneHost } from "./pane-host";
import { useProcessHelper } from "./process-table";
import { system32 } from "./spawn";

export const WIN = process.platform === "win32";

/** The pane's shell, and a program that exists. */
export const SHELL = WIN ? system32("WindowsPowerShell\\v1.0\\powershell.exe") : "/bin/zsh";
export const PROGRAM = WIN ? process.execPath : "/bin/echo";
/** The folder in home that holds other apps' data. */
export const APP_DATA = WIN ? "AppData" : "Library";

/** Windows programs don't start without Windows' own variables. */
export function parentEnv(home: string): Record<string, string> {
  return WIN ? { ...(process.env as Record<string, string>), HOME: home } : { PATH: "/usr/bin:/bin", HOME: home };
}

/** The harness's own arguments, after what starts it in a pane. */
export function harnessArgs(argv: string[], from: number): string[] {
  return WIN ? (JSON.parse(argv.at(-1)!) as { run: { args: string[] } }).run.args : argv.slice(from);
}

/** Mode bits; Windows has none, the profile folder's own ACL does this job. */
export function assertMode(p: string, mode: number): void {
  if (!WIN) assert.equal(fs.statSync(p).mode & 0o777, mode, path.basename(p));
}

/** Lets everyone write to a path: a mode on a Mac, an ACL entry on Windows. */
export function openToAll(p: string, mode: number): void {
  if (WIN) execFileSync(system32("icacls.exe"), [p, "/grant", "*S-1-1-0:(M)"], { stdio: "ignore", windowsHide: true });
  else fs.chmodSync(p, mode);
}

if (WIN) {
  usePaneHost(() => process.execPath);
  // CI builds backend-go/cmd/fos-ps, the packaged app's own helper.
  useProcessHelper(() => process.env.FOS_TEST_PS ?? null);
}
