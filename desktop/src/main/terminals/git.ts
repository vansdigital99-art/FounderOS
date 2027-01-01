// Git, run so that no repository's own code runs (S I5, S-I-06): fsmonitor
// and hooks off, no protocol for network transports unless the caller asks
// for one (Pull to local's fetch), no system config, and an env built from an
// allowlist, never from process.env. Every call has a timeout. Used by
// projects, worktrees, the importer's disk source and the detector.

import { execFile } from "node:child_process";
import path from "node:path";

export const GIT_HARDENING = ["-c", "core.fsmonitor=", "-c", "core.hooksPath=/dev/null", "-c", "protocol.allow=never"] as const;

export interface GitResult {
  code: number;
  stdout: string;
}

export interface GitOptions {
  cwd: string;
  home: string;
  path?: string;
  timeoutMs?: number;
  // Allow one transport (Pull to local's fetch of an https remote).
  allowProtocol?: "https";
}

// The env git runs with: enough to find itself and the user's identity, and
// nothing FounderOS holds.
export function gitEnv(o: { home: string; path?: string }, platform: string = process.platform): Record<string, string> {
  if (platform === "win32") {
    // Git for Windows sits wherever PATH says, needs Windows' own variables to
    // start, and keeps its CA bundle, line-ending rule and credential manager
    // in its system config, so that one is read. GIT_HARDENING's -c settings
    // win over every config file.
    const keep = ["SystemRoot", "SystemDrive", "ComSpec", "PATHEXT", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "ProgramData", "ProgramFiles", "TEMP", "TMP"];
    const env: Record<string, string> = {};
    for (const k of keep) if (process.env[k]) env[k] = process.env[k]!;
    return { ...env, HOME: o.home, PATH: o.path ?? process.env.PATH ?? "", GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_OPTIONAL_LOCKS: "0", LANG: "C", LC_ALL: "C" };
  }
  return {
    HOME: o.home,
    PATH: o.path ?? "/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    GIT_OPTIONAL_LOCKS: "0",
    LANG: "C",
    LC_ALL: "C",
  };
}

export function gitArgs(args: readonly string[], allowProtocol?: "https"): string[] {
  const hard: string[] = [...GIT_HARDENING];
  if (allowProtocol) hard.push("-c", `protocol.${allowProtocol}.allow=always`);
  return [...hard, ...args];
}

export type GitRunner = (args: readonly string[], o: GitOptions) => Promise<GitResult>;

export const runGit: GitRunner = (args, o) =>
  new Promise((resolve) => {
    execFile(
      "git",
      gitArgs(args, o.allowProtocol),
      { cwd: o.cwd, env: gitEnv(o), timeout: o.timeoutMs ?? 10_000, maxBuffer: 4 << 20, windowsHide: true },
      (err, stdout) => {
        const code = err ? (typeof (err as { code?: unknown }).code === "number" ? ((err as { code: number }).code as number) : 1) : 0;
        resolve({ code, stdout: String(stdout ?? "") });
      },
    );
  });

export interface WorktreeEntry {
  path: string;
  head: string | null;
  branch: string | null; // null: detached
  bare: boolean;
  prunable: boolean;
}

// Parses `git worktree list --porcelain` (path, HEAD, branch; detached and
// bare entries marked).
export function parseWorktreeList(out: string): WorktreeEntry[] {
  const entries: WorktreeEntry[] = [];
  let cur: WorktreeEntry | null = null;
  for (const line of out.split("\n")) {
    if (line.startsWith("worktree ")) {
      if (cur) entries.push(cur);
      // Git prints forward slashes on Windows too.
      cur = { path: process.platform === "win32" ? path.win32.normalize(line.slice("worktree ".length)) : line.slice("worktree ".length), head: null, branch: null, bare: false, prunable: false };
    } else if (!cur) {
      continue;
    } else if (line.startsWith("HEAD ")) {
      cur.head = line.slice(5);
    } else if (line.startsWith("branch ")) {
      cur.branch = line.slice(7).replace(/^refs\/heads\//, "");
    } else if (line === "bare") {
      cur.bare = true;
    } else if (line.startsWith("prunable")) {
      cur.prunable = true;
    }
  }
  if (cur) entries.push(cur);
  return entries;
}
