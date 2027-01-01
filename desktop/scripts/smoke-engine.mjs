#!/usr/bin/env node
// Starts the staged OptimalEngine release the way the app does
// (src/main/engine/manager.ts and, on Windows, distribution.ts), checks that it
// answers 200 with its key and 401 without, stops it, and does it again on the
// same data.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const win = process.platform === "win32";
const bin = path.join(root, "resources", "engine", `${process.platform}-${process.arch}`, "bin", win ? "optimal.bat" : "optimal");
const data = fs.mkdtempSync(path.join(os.tmpdir(), "fos engine ")); // a space on purpose
const key = "oe_0123456789abcdef01234567_" + "a".repeat(48);
const port = 4290;
const env = {
  ...process.env,
  OPTIMAL_API_ENABLED: "true",
  OPTIMAL_API_PORT: String(port),
  OPTIMAL_API_INTERFACE: "127.0.0.1",
  OPTIMAL_ENGINE_DB: path.join(data, "index.db"),
  OPTIMAL_ENGINE_ROOT: path.join(data, "workspaces"),
  OPTIMAL_ENGINE_CACHE: path.join(data, "cache"),
  OPTIMAL_KNOWLEDGE_BACKEND: "rocksdb",
  OPTIMAL_KNOWLEDGE_ROCKSDB_PATH: path.join(data, "knowledge-rocksdb"),
  CONNECTOR_KEY: "b".repeat(64),
  RELEASE_TMP: data,
  OPTIMAL_AUTH_REQUIRED: "true",
  OPTIMAL_BOOTSTRAP_KEY: key,
  OPTIMAL_BOOTSTRAP_SCOPES: "*",
  OPTIMAL_BOOTSTRAP_WORKSPACES: "*",
  ...(win
    ? {
        ERL_EPMD_PORT: "24370",
        ERL_EPMD_ADDRESS: "127.0.0.1",
        ERL_AFLAGS: "-kernel inet_dist_use_interface {127,0,0,1}",
        RELEASE_DISTRIBUTION: "name",
        RELEASE_NODE: "optimal_smoke@127.0.0.1",
        RELEASE_COOKIE: "c".repeat(64),
      }
    : {}),
};
const release = (command) =>
  win
    ? spawn(process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", `""${bin}" ${command}"`], { env, stdio: ["ignore", "inherit", "inherit"], windowsVerbatimArguments: true })
    : spawn(bin, [command], { env, stdio: ["ignore", "inherit", "inherit"] });
const status = async (withKey, route = "/api/health") => {
  try {
    const r = await fetch(`http://127.0.0.1:${port}${route}`, { headers: withKey ? { Authorization: `Bearer ${key}` } : {}, signal: AbortSignal.timeout(5000) });
    return { code: r.status, body: await r.text() };
  } catch {
    return { code: 0, body: "" };
  }
};
const fail = (m) => {
  console.error(`FAIL: ${m}`);
  process.exitCode = 1;
};

for (const d of ["workspaces", "cache"]) fs.mkdirSync(path.join(data, d));
for (const pass of [1, 2]) {
  const child = release("start");
  const exited = new Promise((res) => child.once("exit", res));
  let up = { code: 0, body: "" };
  for (let i = 0; i < 120 && up.code !== 200; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    up = await status(true);
  }
  console.log(`pass ${pass}: health ${up.code} ${up.body.slice(0, 1500)}`);
  if (up.code !== 200) fail("the engine never became healthy");
  const anon = await status(false);
  if (anon.code !== 401) fail(`without a key it answered ${anon.code}`);
  if (!fs.existsSync(path.join(data, "knowledge-rocksdb", "CURRENT"))) fail("no RocksDB store was created");
  release("stop");
  const gone = await Promise.race([exited.then(() => true), new Promise((r) => setTimeout(() => r(false), 30_000))]);
  if (!gone) {
    fail("the engine did not stop");
    break;
  }
  console.log(`pass ${pass}: stopped`);
}
if (!process.exitCode) console.log("engine OK");
process.exit(process.exitCode ?? 0);
