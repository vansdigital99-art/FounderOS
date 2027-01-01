// Windows has no ps or lsof. The process table comes from fos-ps.exe
// (backend-go/cmd/fos-ps, a Toolhelp snapshot shipped in resources/bin), and
// in a development build without it from PowerShell; listeners from netstat.

import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import { programName } from "./shells";
import { system32 } from "./spawn";

export interface WinProcess {
  pid: number;
  ppid: number;
  name: string;
}

let helper: () => string | null = () => null;
export function useProcessHelper(path: () => string | null): void {
  helper = path;
}

const POWERSHELL = "Get-CimInstance Win32_Process | ForEach-Object { '{0} {1} {2}' -f $_.ProcessId, $_.ParentProcessId, $_.Name }";

function run(file: string, args: string[], timeout: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { encoding: "utf8", windowsHide: true, timeout, maxBuffer: 10 << 20 }, (err, out) => (err ? reject(err) : resolve(out)));
  });
}

/** "pid ppid name" lines. */
export function parseWinProcesses(text: string): WinProcess[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
    return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), name: m[3]! }] : [];
  });
}

export async function winProcesses(): Promise<WinProcess[]> {
  const p = helper();
  const text = p && fs.existsSync(p) ? await run(p, [], 5000) : await run(system32("WindowsPowerShell\\v1.0\\powershell.exe"), ["-NoProfile", "-NonInteractive", "-Command", POWERSHELL], 15_000);
  return parseWinProcesses(text);
}

/** Who owns a path and who may write to it (fos-ps check). "not_owner" when it can't be told. */
export function winPathCheck(p: string): "ok" | "not_owner" | "writable" {
  const exe = helper();
  if (!exe) return "not_owner";
  try {
    const a = execFileSync(exe, ["check", p], { encoding: "utf8", windowsHide: true, timeout: 5000 }).trim();
    return a === "ok" || a === "writable" ? a : "not_owner";
  } catch {
    return "not_owner";
  }
}

const SHELLS = new Set(["cmd", "powershell", "pwsh", "bash", "sh", "zsh", "conhost", "openconsole"]);

/**
 * The commands running below each shell, by name without .exe, or null at an
 * idle prompt. Windows consoles have no foreground group: what a shell waits
 * for is what it started.
 */
export function foregroundOf(table: readonly WinProcess[], shellPids: readonly number[]): Map<number, string[] | null> {
  const children = new Map<number, WinProcess[]>();
  for (const p of table) if (p.pid !== p.ppid) children.set(p.ppid, [...(children.get(p.ppid) ?? []), p]);
  const out = new Map<number, string[] | null>();
  for (const root of shellPids) {
    const names: string[] = [];
    const seen = new Set([root]);
    const queue = [root];
    for (const pid of queue) {
      for (const c of children.get(pid) ?? []) {
        if (seen.has(c.pid)) continue;
        seen.add(c.pid);
        queue.push(c.pid);
        const n = programName(c.name);
        if (!SHELLS.has(n)) names.push(n);
      }
    }
    out.set(root, names.length ? names : null);
  }
  return out;
}

export async function winForeground(pids: number[]): Promise<Map<number, string[] | null>> {
  try {
    return foregroundOf(await winProcesses(), pids);
  } catch {
    return new Map(pids.map((p) => [p, null]));
  }
}

export interface WinListener {
  port: number;
  pid: number;
  address: string;
}

/**
 * netstat -ano's listeners. The state column is translated, so a listener is
 * told by its foreign address, which is port 0 only while listening.
 */
export function parseNetstat(text: string, pids: ReadonlySet<number>): WinListener[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const c = line.trim().split(/\s+/);
    if (c[0] !== "TCP" || c.length < 4 || !/:0$/.test(c[2] ?? "")) return [];
    const pid = Number(c[c.length - 1]);
    const m = /^(?:\[([^\]]+)\]|([^:]+)):(\d+)$/.exec(c[1] ?? "");
    if (!m || !pids.has(pid)) return [];
    return [{ port: Number(m[3]), pid, address: (m[1] ?? m[2])!.replace(/%.*$/, "") }];
  });
}

export async function winListeners(pids: number[]): Promise<WinListener[]> {
  return parseNetstat(await run(system32("netstat.exe"), ["-ano", "-p", "TCP"], 5000).then(async (v4) => v4 + (await run(system32("netstat.exe"), ["-ano", "-p", "TCPv6"], 5000).catch(() => ""))), new Set(pids));
}
