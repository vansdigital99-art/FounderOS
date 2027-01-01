// What a Windows pane runs when it starts something before its shell: a
// harness launch (S §3 H4) or a project's scripts (T §3.7).
//
// On macOS and Linux that is `<shell> -l -c '"$@"; exec "$SHELL" -l'`: a
// constant script, with the program and its arguments (the prompt included)
// as argv. PowerShell and cmd.exe can't be given argv that way; both parse a
// command line again. So the pinned Node runtime that runs the daemon is the
// host instead: a constant script, one JSON argument, each program started
// with its arguments as argv and no shell in between. When the program ends,
// the pane becomes the owner's shell.

import { windowsShellArgs } from "./shells";

export interface PaneRun {
  file: string;
  args: string[];
  /** args are one raw command line (cmd.exe's own syntax), ours only. */
  verbatim?: boolean;
}

// Ctrl+C goes to every program in the console; the host outlives it, as the
// outer shell does on a Mac.
export const PANE_HOST_SCRIPT = [
  `const{spawn}=require("node:child_process"),p=JSON.parse(process.argv[1]);`,
  `process.on("SIGINT",()=>{});process.on("SIGBREAK",()=>{});`,
  `const go=(r)=>new Promise((d)=>{const c=spawn(r.file,r.args,{stdio:"inherit",windowsVerbatimArguments:!!r.verbatim});`,
  `c.once("error",(e)=>{console.error(e.message);d(1)});c.once("exit",(x)=>d(x??1))});`,
  `go(p.run).then(()=>go(p.shell)).then((x)=>process.exit(x));`,
].join("");

export function paneHostArgv(run: PaneRun, shell: string): string[] {
  return ["-e", PANE_HOST_SCRIPT, "--", JSON.stringify({ run, shell: { file: shell, args: windowsShellArgs(shell) } })];
}

/** Windows gives a process at most 32,767 characters of command line. */
export const MAX_COMMAND_LINE = 30_000;
export function commandLineLength(args: readonly string[]): number {
  return args.reduce((n, a) => n + a.length + (a.match(/["\\]/g)?.length ?? 0) * 2 + 3, 0);
}

let hostPath: () => string | null = () => null;
export function usePaneHost(path: () => string | null): void {
  hostPath = path;
}
export function paneHost(): string {
  const p = hostPath();
  if (!p) throw new Error("The terminal service's runtime isn't part of this build.");
  return p;
}
