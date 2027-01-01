// Uninstall (Squirrel runs the app once with --squirrel-uninstall, then
// deletes its folder): end what was started from that folder and outlives
// the app. The owner's data in userData and ~/FounderOS stays.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { daemonPaths } from "../terminals/supervisor";
import { system32 } from "./spawn";
import { removeWatcherTask } from "./watcher-task";

function run(file: string, args: string[], timeout: number): void {
  try {
    execFileSync(file, args, { windowsHide: true, stdio: "ignore", timeout });
  } catch {
    // Not running, or already gone.
  }
}

export function stopBackgroundProcesses(o: { userData: string; resourcesPath: string }): void {
  // The terminal service: its marker holds its pid, and it is our node.exe.
  try {
    const pid = Number(fs.readFileSync(daemonPaths().socket, "utf8"));
    if (Number.isInteger(pid) && pid > 4) run(system32("taskkill.exe"), ["/PID", String(pid), "/T", "/F", "/FI", "IMAGENAME eq node.exe"], 10_000);
    fs.rmSync(daemonPaths().socket, { force: true });
  } catch {
    // No terminal service.
  }
  const data = path.join(o.userData, "postgres", "data");
  if (fs.existsSync(path.join(data, "postmaster.pid"))) {
    run(path.join(o.resourcesPath, "postgres", "win32-x64", "bin", "pg_ctl.exe"), ["stop", "-D", data, "-m", "fast", "-w", "-t", "20"], 25_000);
  }
  removeWatcherTask();
}
