#!/usr/bin/env node
// node-pty 1.1.0 on Windows has two memory bugs. Each can end the terminal
// service, and every terminal in it, when many terminals open and close:
//   - closing a terminal twice, or resizing one just closed, uses a console
//     handle that is already freed. Closing now clears the handle.
//   - a finished terminal's record is freed on a waiter thread, with no lock,
//     while the main thread may be using the list. It's now freed on the main
//     thread, where all the other uses are.
//
//   node scripts/patch-node-pty.mjs           edits the source, for a later rebuild
//   node scripts/patch-node-pty.mjs --build   and on Windows compiles it now

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "node_modules", "node-pty");
const file = path.join(dir, "src", "win", "conpty.cc");
const MARK = "// FounderOS: freed on the main thread";
const EDITS = [
  ["struct ExitEvent {\n  int exit_code = 0;\n};", `struct ExitEvent {\n  int exit_code = 0;\n  int pty_id = 0; ${MARK}\n  HANDLE hShell = nullptr;\n};`],
  ["      cb.Call({Napi::Number::New(env, exit_event->exit_code)});", "      CloseHandle(exit_event->hShell);\n      remove_pty_baton(exit_event->pty_id);\n      cb.Call({Napi::Number::New(env, exit_event->exit_code)});"],
  ["    ExitEvent *exit_event = new ExitEvent;\n    // Wait for process to complete.\n    WaitForSingleObject(baton->hShell, INFINITE);\n    // Get process exit code.\n    GetExitCodeProcess(baton->hShell, (LPDWORD)(&exit_event->exit_code));\n    // Clean up handles\n    CloseHandle(baton->hShell);\n    assert(remove_pty_baton(baton->id));\n",
   "    ExitEvent *exit_event = new ExitEvent;\n    exit_event->pty_id = id;\n    exit_event->hShell = hShell;\n    // Wait for process to complete.\n    WaitForSingleObject(hShell, INFINITE);\n    // Get process exit code.\n    GetExitCodeProcess(hShell, (LPDWORD)(&exit_event->exit_code));\n"],
  ["  *th = std::thread([tsfn = std::move(tsfn), baton] {", "  *th = std::thread([tsfn = std::move(tsfn), id = baton->id, hShell = baton->hShell] {"],
  ["  const pty_baton* handle = get_pty_baton(id);\n\n  if (handle != nullptr) {\n    HANDLE hLibrary = LoadConptyDll(info, useConptyDll);\n    bool fLoadedDll = hLibrary != nullptr;\n    if (fLoadedDll)\n    {\n      PFNRESIZEPSEUDOCONSOLE",
   "  const pty_baton* handle = get_pty_baton(id);\n\n  if (handle != nullptr && handle->hpc != nullptr) {\n    HANDLE hLibrary = LoadConptyDll(info, useConptyDll);\n    bool fLoadedDll = hLibrary != nullptr;\n    if (fLoadedDll)\n    {\n      PFNRESIZEPSEUDOCONSOLE"],
  ["  const pty_baton* handle = get_pty_baton(id);\n\n  if (handle != nullptr) {\n    HANDLE hLibrary = LoadConptyDll(info, useConptyDll);\n    bool fLoadedDll = hLibrary != nullptr;\n    if (fLoadedDll)\n    {\n      PFNCLEARPSEUDOCONSOLE",
   "  const pty_baton* handle = get_pty_baton(id);\n\n  if (handle != nullptr && handle->hpc != nullptr) {\n    HANDLE hLibrary = LoadConptyDll(info, useConptyDll);\n    bool fLoadedDll = hLibrary != nullptr;\n    if (fLoadedDll)\n    {\n      PFNCLEARPSEUDOCONSOLE"],
  ["  const pty_baton* handle = get_pty_baton(id);\n\n  if (handle != nullptr) {\n    HANDLE hLibrary = LoadConptyDll(info, useConptyDll);\n    bool fLoadedDll = hLibrary != nullptr;\n    if (fLoadedDll)\n    {\n      PFNCLOSEPSEUDOCONSOLE",
   "  pty_baton* handle = get_pty_baton(id);\n\n  if (handle != nullptr && handle->hpc != nullptr) {\n    HANDLE hLibrary = LoadConptyDll(info, useConptyDll);\n    bool fLoadedDll = hLibrary != nullptr;\n    if (fLoadedDll)\n    {\n      PFNCLOSEPSEUDOCONSOLE"],
  ["        pfnClosePseudoConsole(handle->hpc);", "        HPCON hpc = handle->hpc;\n        handle->hpc = nullptr;\n        pfnClosePseudoConsole(hpc);"],
];

let code = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
if (!code.includes(MARK)) {
  for (const [from, to] of EDITS) {
    if (code.split(from).length !== 2) throw new Error(`node-pty changed: this patch no longer fits ${file}. Check whether it is still needed.`);
    code = code.replace(from, () => to);
  }
  fs.writeFileSync(file, code);
  console.log("node-pty: patched");
}

const stamp = path.join(dir, "build", "Release", "fos-patched");
if (process.argv.includes("--build") && process.platform === "win32" && !fs.existsSync(stamp)) {
  // The project's node-gyp: the one inside npm may be too old for the installed Visual Studio.
  const gyp = createRequire(import.meta.url).resolve("node-gyp/bin/node-gyp.js");
  execFileSync(process.execPath, [gyp, "rebuild"], { cwd: dir, stdio: "inherit" });
  execFileSync(process.execPath, [path.join(dir, "scripts", "post-install.js")], { cwd: dir, stdio: "inherit" });
  fs.writeFileSync(stamp, "");
  console.log("node-pty: built");
}
