// The shells a Windows terminal can run, and which one it does. macOS and
// Linux read /etc/shells and the login shell (terminal/local-pty.ts); Windows
// has neither, so the owner picks one in the Terminal menu, kept in
// <userData>/terminal-shell.json. Without a choice: PowerShell 7, then
// Windows PowerShell, then cmd.exe. A page never names a shell.

import fs from "node:fs";
import path from "node:path";

export type WindowsShellId = "pwsh" | "powershell" | "git-bash" | "cmd";

export interface WindowsShell {
  id: WindowsShellId;
  label: string;
  path: string;
}

type Env = Record<string, string | undefined>;
const join = path.win32.join;

const isFile = (p: string): boolean => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

function pathDirs(env: Env): string[] {
  return (env.Path ?? env.PATH ?? "").split(";").filter((d) => path.win32.isAbsolute(d));
}

/** Git for Windows' bash.exe; never System32\bash.exe, which is WSL. */
export function findGitBash(env: Env = process.env, exists = isFile): string | null {
  const roots = [env.ProgramW6432, env.ProgramFiles, env["ProgramFiles(x86)"]].filter(Boolean).map((r) => join(r!, "Git"));
  if (env.LOCALAPPDATA) roots.push(join(env.LOCALAPPDATA, "Programs", "Git"));
  // git.exe on PATH sits in <Git>\cmd, <Git>\bin or <Git>\mingw64\bin.
  for (const d of pathDirs(env)) {
    if (!exists(join(d, "git.exe"))) continue;
    roots.push(path.win32.dirname(d), path.win32.dirname(path.win32.dirname(d)));
  }
  for (const r of roots) if (exists(join(r, "bin", "bash.exe"))) return join(r, "bin", "bash.exe");
  return null;
}

export function windowsShells(env: Env = process.env, exists = isFile): WindowsShell[] {
  const root = env.SystemRoot ?? "C:\\Windows";
  const out: WindowsShell[] = [];
  const pwsh = [env.ProgramW6432, env.ProgramFiles]
    .filter(Boolean)
    .map((r) => join(r!, "PowerShell", "7", "pwsh.exe"))
    .concat(env.LOCALAPPDATA ? [join(env.LOCALAPPDATA, "Microsoft", "WindowsApps", "pwsh.exe")] : [])
    .find(exists);
  if (pwsh) out.push({ id: "pwsh", label: "PowerShell 7", path: pwsh });
  const ps = join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  if (exists(ps)) out.push({ id: "powershell", label: "Windows PowerShell", path: ps });
  const bash = findGitBash(env, exists);
  if (bash) out.push({ id: "git-bash", label: "Git Bash", path: bash });
  out.push({ id: "cmd", label: "Command Prompt", path: join(root, "System32", "cmd.exe") });
  return out;
}

/** The chosen shell when it is still installed, else the first one. */
export function pickWindowsShell(shells: readonly WindowsShell[], choice: string | null | undefined): WindowsShell {
  return shells.find((s) => s.id === choice) ?? shells[0]!;
}

let choiceFile: string | null = null;
/** Main sets this once: <userData>/terminal-shell.json. */
export function useShellChoiceFile(file: string): void {
  choiceFile = file;
}
export function readShellChoice(): string | null {
  const fromEnv = process.env.FOS_TERMINAL_SHELL?.trim();
  if (fromEnv) return fromEnv;
  if (!choiceFile) return null;
  try {
    const v = (JSON.parse(fs.readFileSync(choiceFile, "utf8")) as { shell?: unknown }).shell;
    return typeof v === "string" ? v : null;
  } catch {
    return null;
  }
}
export function writeShellChoice(id: WindowsShellId): void {
  if (!choiceFile) return;
  fs.mkdirSync(path.dirname(choiceFile), { recursive: true });
  fs.writeFileSync(choiceFile, `${JSON.stringify({ shell: id })}\n`);
}

export function systemWindowsShell(): string {
  return pickWindowsShell(windowsShells(), readShellChoice()).path;
}

/** A program's name without folders or .exe, lower case: "bash", "pwsh". */
export function programName(file: string): string {
  return (file.split(/[\\/]/).pop() ?? "").replace(/\.(exe|cmd|bat|com)$/i, "").toLowerCase();
}

/** Arguments for an interactive shell. */
export function windowsShellArgs(shell: string): string[] {
  const n = programName(shell);
  if (n === "bash" || n === "sh" || n === "zsh") return ["--login", "-i"];
  if (n === "pwsh" || n === "powershell") return ["-NoLogo"];
  return [];
}
