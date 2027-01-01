import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { buildSessionEnv } from "../terminals/env";
import { windowsScriptProgram } from "../terminals/scripts";
import { daemonEndpoint } from "../pty-daemon/endpoint";
import { pathsFor } from "../worker/local";
import { localServerByDefault } from "../backend/sidecar";
import { parseShim, resolveShim, windowsCandidates } from "./npm-shim";
import { paneHostArgv } from "./pane-host";
import { parseNetstat } from "./process-table";
import { pickWindowsShell, programName, windowsShellArgs, windowsShells } from "./shells";
import { launcherPlan } from "./spawn";
import { parseRegNames } from "./user-env";
import { taskXml } from "./watcher-task";

const CLAUDE_CMD = '@ECHO off\r\nGOTO start\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n)\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*\r\n';

test("a batch file goes through cmd.exe; a program, and every other system, does not", () => {
  const p = launcherPlan("C:\\x y\\optimal.bat", ["start"], "win32");
  assert.match(p.file, /cmd\.exe$/i);
  assert.ok(p.options.windowsVerbatimArguments);
  assert.equal(launcherPlan("C:\\x\\a.exe", ["start"], "win32").file, "C:\\x\\a.exe");
  assert.deepEqual([launcherPlan("/x/optimal", ["start"], "linux").file, launcherPlan("/x/optimal", ["start"], "linux").args], ["/x/optimal", ["start"]]);
});

test("an npm .cmd is read for the program it starts, never run", () => {
  assert.equal(parseShim(CLAUDE_CMD), "node_modules\\@anthropic-ai\\claude-code\\cli.js");
  const files = new Set(["C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js", "C:\\node\\node.exe"]);
  const io = { read: () => CLAUDE_CMD, isFile: (p: string) => files.has(p) };
  assert.deepEqual(resolveShim("C:\\npm\\claude.cmd", ["C:\\node"], io), { file: "C:\\node\\node.exe", prefix: ["C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js"] });
  assert.equal(resolveShim("C:\\npm\\claude.cmd", [], io), null);
  assert.equal(resolveShim("C:\\npm\\odd.cmd", ["C:\\node"], { ...io, read: () => "@echo hi" }), null);
  assert.deepEqual(windowsCandidates("claude"), ["claude.exe", "claude.cmd"]);
});

test("the shell list and choice", () => {
  const env = { SystemRoot: "C:\\Windows", ProgramFiles: "C:\\Program Files" };
  const have = new Set(["C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", "C:\\Program Files\\Git\\bin\\bash.exe"]);
  const shells = windowsShells(env, (p) => have.has(p));
  assert.deepEqual(shells.map((s) => s.id), ["powershell", "git-bash", "cmd"]);
  assert.equal(pickWindowsShell(shells, "git-bash").id, "git-bash");
  assert.equal(pickWindowsShell(shells, "pwsh").id, "powershell", "a shell no longer installed falls back");
  assert.equal(programName("C:\\Program Files\\Git\\bin\\bash.EXE"), "bash");
  assert.deepEqual(windowsShellArgs("C:\\Windows\\System32\\cmd.exe"), []);
});

test("a Windows terminal gets what programs need and none of the server's secrets", () => {
  const env = buildSessionEnv({
    platform: "win32",
    parent: { Path: "C:\\bin;relative;.;D:\\t", SystemRoot: "C:\\Windows", APPDATA: "C:\\u\\AppData\\Roaming", DATABASE_URL: "x", database_url: "x", FOS_SECRET: "x", fos_secret2: "x", MY_TOOL: "mine", OTHER: "no", SHELL: "/bin/sh" },
    shell: "C:\\Windows\\System32\\cmd.exe",
    serverEnvKeys: new Set(["DATABASE_URL"]),
    ownNames: ["My_Tool", "DATABASE_URL", "FOS_SECRET"],
  });
  assert.equal(env.SystemRoot, "C:\\Windows");
  assert.equal(env.MY_TOOL, "mine");
  assert.match(env.PATH!, /^C:\\bin;D:\\t/);
  for (const k of Object.keys(env)) assert.ok(!/^(path|database_url|fos_.*|other|shell)$/i.test(k) || k === "PATH", k);
});

test("the pane host starts the program with its arguments exactly, then the shell", { skip: process.platform === "win32" }, () => {
  const hostile = ['a "b" c', "%PATH%", "x & calc", "line\nbreak", "'; rm -rf ~", "--flag"];
  const argv = paneHostArgv({ file: process.execPath, args: ["-e", "console.log(JSON.stringify(process.argv.slice(1)))", "--", ...hostile] }, "/bin/true");
  const out = execFileSync(process.execPath, argv, { encoding: "utf8" });
  assert.deepEqual(JSON.parse(out.trim()), hostile);
});

test("project scripts run in Git Bash, or in cmd.exe without it", () => {
  const cmds = [{ command: "./setup.sh", cwd: "C:\\p q" }, { command: "npm ci" }] as never[];
  const withBash = JSON.parse(windowsScriptProgram("C:\\Windows\\System32\\cmd.exe", cmds, "C:\\Git\\bin\\bash.exe", "node.exe").at(-1)!);
  assert.equal(withBash.run.file, "C:\\Git\\bin\\bash.exe");
  assert.equal(withBash.run.args.at(-1), "(cd 'C:\\p q' && ./setup.sh) && (npm ci)");
  const withCmd = JSON.parse(windowsScriptProgram("C:\\Windows\\System32\\cmd.exe", cmds, null, "node.exe").at(-1)!);
  assert.ok(withCmd.run.verbatim);
});

test("the daemon's pipe depends on its token and folder", () => {
  const a = daemonEndpoint("C:\\u\\FounderOS\\run\\d.sock", Buffer.from("t1"), "win32");
  assert.match(a, /^\\\\\.\\pipe\\founderos-pty-[0-9a-f]{40}$/);
  assert.equal(a, daemonEndpoint("c:\\U\\founderos\\run\\d.sock", Buffer.from("t1"), "win32"));
  assert.notEqual(a, daemonEndpoint("C:\\u\\FounderOS\\run\\d.sock", Buffer.from("t2"), "win32"));
  assert.equal(daemonEndpoint("/r/d.sock", Buffer.from("t1"), "linux"), "/r/d.sock");
});

test("netstat and reg output", () => {
  const net = "  Proto  Local Address          Foreign Address        State           PID\r\n  TCP    0.0.0.0:3000           0.0.0.0:0              LISTENING       42\r\n  TCP    [::1]:5173             [::]:0                 LISTENING       43\r\n  TCP    127.0.0.1:9            127.0.0.1:10           ESTABLISHED     44\r\n";
  assert.deepEqual(parseNetstat(net, new Set([42, 43, 44])).map((l) => [l.port, l.pid]), [[3000, 42], [5173, 43]]);
  assert.deepEqual(parseRegNames("\r\nHKEY_CURRENT_USER\\Environment\r\n    Path    REG_EXPAND_SZ    C:\\x\r\n    MY_KEY    REG_SZ    v\r\n"), ["Path", "MY_KEY"]);
});

test("the watcher's task needs no administrator and never runs twice", () => {
  const x = taskXml({ user: "PC\\a&b", program: "C:\\w\\fos-watcher.exe", args: ["--config", "C:\\w x\\worker.json"], cwd: "C:\\w" });
  assert.match(x, /<RunLevel>LeastPrivilege<\/RunLevel>/);
  assert.match(x, /IgnoreNew/);
  assert.ok(x.includes("PC\\a&amp;b") && x.includes("&quot;C:\\w x\\worker.json&quot;"));
  const p = pathsFor("C:\\Users\\u", { LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local" }, "win32");
  assert.equal(p.configPath, "C:\\Users\\u\\AppData\\Local\\FounderOS Worker\\worker.json");
});

test("only an installed Windows app with its own Postgres and no named server runs one by default", () => {
  const o = { env: {}, isPackaged: true, platform: "win32", hasPostgres: true, apiUrl: "a", defaultApiUrl: "a" };
  assert.equal(localServerByDefault(o), true);
  for (const no of [{ platform: "darwin" }, { isPackaged: false }, { hasPostgres: false }, { apiUrl: "b" }, { env: { FOUNDEROS_ENABLE_LOCAL_BACKEND: "0" } }, { env: { FOUNDEROS_API_URL: "a" } }])
    assert.equal(localServerByDefault({ ...o, ...no }), false, JSON.stringify(no));
});
