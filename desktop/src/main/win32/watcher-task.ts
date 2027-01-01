// The Studio watcher on Windows: a scheduled task of the signed-in user, in
// place of the LaunchAgent. It needs no administrator: the trigger is a time
// with a repetition, so the task starts within five minutes of signing in,
// and starts the watcher again if it ended; while it runs, nothing happens.

import { execFile, execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { winProcesses } from "./process-table";
import { killTree, system32 } from "./spawn";

export const TASK_NAME = "FounderOS\\Watcher";

const xml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function taskXml(o: { user: string; program: string; args: string[]; cwd: string }): string {
  const args = o.args.map((a) => `"${a}"`).join(" ");
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Takes FounderOS Studio work on this PC.</Description></RegistrationInfo>
  <Triggers>
    <TimeTrigger>
      <Repetition><Interval>PT5M</Interval><StopAtDurationEnd>false</StopAtDurationEnd></Repetition>
      <StartBoundary>2020-01-01T00:00:00</StartBoundary>
      <Enabled>true</Enabled>
    </TimeTrigger>
  </Triggers>
  <Principals><Principal id="Author"><UserId>${xml(o.user)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Enabled>true</Enabled>
  </Settings>
  <Actions Context="Author"><Exec><Command>${xml(o.program)}</Command><Arguments>${xml(args)}</Arguments><WorkingDirectory>${xml(o.cwd)}</WorkingDirectory></Exec></Actions>
</Task>
`;
}

function schtasks(args: string[]): Promise<{ code: number; text: string }> {
  return new Promise((resolve) => {
    execFile(system32("schtasks.exe"), args, { windowsHide: true, timeout: 20_000 }, (err, stdout, stderr) =>
      resolve({ code: err ? 1 : 0, text: String(stderr || stdout).trim() }),
    );
  });
}

/** What worker/local.ts asks of whatever keeps the watcher running. */
export interface WatcherService {
  stop(): Promise<void>;
  start(run: { program: string; args: string[]; cwd: string; file: string }): Promise<void>;
  remove(): Promise<void>;
  state(program: string): Promise<{ loaded: boolean; pid: number | null }>;
  /** Makes a folder readable by this user only. */
  lock(dir: string): Promise<void>;
}

const userName = (): string => `${process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\` : ""}${process.env.USERNAME ?? ""}`;

async function watcherPid(program: string): Promise<number | null> {
  const name = path.win32.basename(program).toLowerCase();
  return (await winProcesses()).find((p) => p.name.toLowerCase() === name)?.pid ?? null;
}

export function windowsWatcherService(program: string): WatcherService {
  const stop = async () => {
    await schtasks(["/End", "/TN", TASK_NAME]);
    const pid = await watcherPid(program);
    if (pid) await killTree(pid);
  };
  return {
    stop,
    async start(run) {
      // schtasks reads its XML as UTF-16 with a byte order mark.
      await fs.writeFile(run.file, `\ufeff${taskXml({ user: userName(), ...run })}`, "utf16le");
      const made = await schtasks(["/Create", "/TN", TASK_NAME, "/XML", run.file, "/F"]);
      if (made.code !== 0) throw new Error(`Windows couldn't schedule the watcher: ${made.text.slice(0, 300)}`);
      const ran = await schtasks(["/Run", "/TN", TASK_NAME]);
      if (ran.code !== 0) throw new Error(`Windows couldn't start the watcher: ${ran.text.slice(0, 300)}`);
    },
    async remove() {
      await stop();
      await schtasks(["/Delete", "/TN", TASK_NAME, "/F"]);
    },
    async state() {
      const q = await schtasks(["/Query", "/TN", TASK_NAME]);
      return { loaded: q.code === 0, pid: await watcherPid(program) };
    },
    lock(dir) {
      return new Promise((resolve, reject) => {
        execFile(
          system32("icacls.exe"),
          [dir, "/inheritance:r", "/grant:r", `${userName()}:(OI)(CI)F`, "*S-1-5-18:(OI)(CI)F"],
          { windowsHide: true, timeout: 10_000 },
          (err) => (err ? reject(new Error("The watcher's folder couldn't be made private to you.")) : resolve()),
        );
      });
    },
  };
}

/** At uninstall: the task and its process go; the settings and logs stay. */
export function removeWatcherTask(): void {
  for (const args of [["/End", "/TN", TASK_NAME], ["/Delete", "/TN", TASK_NAME, "/F"]]) {
    try {
      execFileSync(system32("schtasks.exe"), args, { windowsHide: true, stdio: "ignore", timeout: 10_000 });
    } catch {
      // No such task.
    }
  }
}
