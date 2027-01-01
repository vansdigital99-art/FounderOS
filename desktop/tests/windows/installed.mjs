// The installed Windows app, end to end, on a machine that never built it:
//   install    the setup .exe, silently; program, shortcut and uninstall entry exist
//   launch     the window loads the web app from the app's own server and database
//   account    the owner is signed in, with a workspace
//   engine     the bundled OptimalEngine answers, and refuses a call without its key
//   memory     a note is taken in by the engine and search finds it again
//   modules    every page opens, with no error screen and no failing request
//   canopy     the coding-agents workspace starts and shows its app
//   runtime    the C++ runtime in use is the package's, not one this PC had
//   terminal   a real shell through the terminal service runs a typed command
//   no model   an agent asked to run without a model key says so
//   restart    quitting stops every service; the next start keeps the session and data
//   agent      an agent does a turn on a real model (Ollama on this runner)
//   upgrade    a newer setup over it keeps both, with a database backup taken first
//   uninstall  the program and its processes go; the owner's data stays
// Usage: node installed.mjs <release folder> <upgrade folder>
// Writes report/: results.json, screenshots and the app's own log.

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const [releaseDir, upgradeDir] = process.argv.slice(2);
const report = path.resolve("report");
fs.mkdirSync(report, { recursive: true });
const installRoot = path.join(process.env.LOCALAPPDATA, "FounderOS");
const userData = path.join(process.env.APPDATA, "FounderOS");
let CDP = 9333;
const MARK = `fos-${Date.now()}`;

const results = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, ms, fn) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      last = e;
    }
    await sleep(1000);
  }
  throw new Error(`timed out waiting for ${what}${last ? `: ${last.message}` : ""}`);
}
function assert(ok, message) {
  if (!ok) throw new Error(message);
}
async function step(name, fn) {
  const t = Date.now();
  let timer;
  try {
    const late = new Promise((_, no) => (timer = setTimeout(() => no(new Error("still not done after 15 minutes")), 900_000)));
    const detail = await Promise.race([fn(), late]);
    results.push({ name, result: "pass", seconds: Math.round((Date.now() - t) / 1000), detail });
    console.log(`PASS ${name} (${Math.round((Date.now() - t) / 1000)} s)${detail ? ` ${JSON.stringify(detail)}` : ""}`);
  } catch (e) {
    results.push({ name, result: "fail", error: e.message });
    console.log(`FAIL ${name}: ${e.message}`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
/** Playwright gives evaluate() no time limit of its own. */
const within = (ms, what, p) => {
  let timer;
  return Promise.race([p, new Promise((_, no) => (timer = setTimeout(() => no(new Error(`${what}: no answer in ${ms / 1000} s`)), ms)))]).finally(() => clearTimeout(timer));
};

/** A step whose failure is recorded without stopping the ones after it. */
const check = (name, fn) =>
  step(name, fn).catch(() => {
    process.exitCode = 1;
  });

const ps = (script) => execFileSync("powershell.exe", ["-NoProfile", "-Command", script], { encoding: "utf8" }).trim();
/** Processes whose program is inside the install folder. */
function ours() {
  const out = ps(`Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like '${installRoot}\\*' } | ForEach-Object { "$($_.ProcessId) $($_.Name)" }`);
  return out ? out.split(/\r?\n/) : [];
}
const setupIn = (dir) => path.join(dir, fs.readdirSync(dir).find((f) => f.endsWith(".exe")));
function appDir() {
  const dirs = fs.readdirSync(installRoot).filter((d) => d.startsWith("app-"));
  const key = (d) => d.slice(4).split(".").map((n) => n.padStart(6, "0")).join(".");
  return path.join(installRoot, dirs.sort((a, b) => key(a).localeCompare(key(b))).at(-1));
}

async function install(dir) {
  const before = fs.existsSync(installRoot) ? appDir() : "";
  execFileSync(setupIn(dir), ["--silent"], { stdio: "inherit", timeout: 600_000 });
  const exe = await until("the installed program", 300_000, () => {
    const d = appDir();
    const f = path.join(d, "FounderOS.exe");
    return d !== before && fs.existsSync(f) && f;
  });
  // Squirrel may start the app itself at the end.
  await sleep(15_000);
  return exe;
}

let browser, page;
const log = fs.createWriteStream(path.join(report, "app.log"), { flags: "a" });
async function launch() {
  if (ours().some((p) => p.endsWith(" FounderOS.exe"))) await quit();
  const exe = path.join(appDir(), "FounderOS.exe");
  CDP++;
  const child = spawn(exe, [`--remote-debugging-port=${CDP}`], { stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });
  browser = await until("the app's window", 120_000, () => chromium.connectOverCDP(`http://127.0.0.1:${CDP}`)).catch((e) => {
    console.log(ps(`Get-NetTCPConnection -State Listen | Where-Object { $_.LocalPort -ge 9333 -and $_.LocalPort -le 9340 } | ForEach-Object { "port $($_.LocalPort): $($_.OwningProcess) $((Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue).Path)" }`));
    console.log(fs.readFileSync(path.join(report, "app.log"), "utf8").slice(-6000));
    throw e;
  });
  page = await until("the web app from the app's own server", 400_000, async () => {
    const pages = browser.contexts().flatMap((c) => c.pages());
    return pages.find((p) => /^http:\/\/127\.0\.0\.1:\d+\//.test(p.url()));
  }).catch(async (e) => {
    const pages = browser.contexts().flatMap((c) => c.pages());
    for (const [i, p] of pages.entries()) await p.screenshot({ path: path.join(report, `stuck-${i}.png`) }).catch(() => undefined);
    throw new Error(`${e.message}; pages: ${pages.map((p) => p.url()).join(", ")}`);
  });
  await page.waitForLoadState("domcontentloaded");
}
async function quit() {
  await browser?.close().catch(() => undefined);
  browser = undefined;
  // No /F: this closes the window, as the owner would.
  ps("Get-Process FounderOS -ErrorAction SilentlyContinue | ForEach-Object { [void]$_.CloseMainWindow() }");
  await until("the app and its services to stop", 90_000, () => !ours().some((p) => / (FounderOS|founderos-server|postgres|erl|epmd)\.exe$/.test(p))).catch((e) => {
    throw new Error(`${e.message}; still running: ${ours().join(", ")}`);
  });
}
const call = (method, url, body) =>
  page.evaluate(
    async ([m, u, b]) => {
      const headers = { "content-type": "application/json" };
      const ws = localStorage.getItem("fos-workspace-id");
      if (ws) headers["x-workspace-id"] = ws;
      if (m !== "GET") {
        headers["idempotency-key"] = crypto.randomUUID();
        headers["x-csrf-token"] = (await (await fetch("/api/v1/auth/csrf", { credentials: "include" })).json()).csrf_token;
      }
      const send = () => fetch(u, { method: m, headers, credentials: "include", body: b ? JSON.stringify(b) : undefined });
      let r = await send();
      // As the app's own reads do (web/src/api/client.ts).
      for (let i = 0; i < 2 && r.status === 429 && m === "GET"; i++) {
        await new Promise((ok) => setTimeout(ok, 1500));
        r = await send();
      }
      const t = await r.text();
      let json = null;
      try {
        json = JSON.parse(t);
      } catch {}
      return { status: r.status, json, text: t.slice(0, 400) };
    },
    [method, url, body],
  );
const shot = (name) => page.screenshot({ path: path.join(report, `${name}.png`) });

const PAGES = ["home", "chat", "agents", "approvals", "work", "brain", "brain/files", "brain/tree", "brain/ask", "blueprint", "studio", "lab", "lab/ideas", "lab/radar", "lab/ledger", "lab/playbook", "lab/breakouts", "funnel", "funnel/attribution", "funnel/journeys", "funnel/lead-magnets", "connections", "skills", "apps", "compute", "compute/this-mac", "terminals", "usage", "notifications", "settings", "settings/models", "settings/people", "settings/security", "settings/appearance"];
async function modules() {
  const origin = new URL(page.url()).origin;
  const bad = [];
  let at = "";
  const onResponse = (r) => r.status() >= 500 && bad.push(`${at}: ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
  const onError = (e) => bad.push(`${at}: ${e.message.slice(0, 200)}`);
  page.on("response", onResponse);
  page.on("pageerror", onError);
  const landed = {};
  for (at of PAGES) {
    const started = Date.now();
    await page.goto(`${origin}/${at}`, { waitUntil: "domcontentloaded" }).catch((e) => bad.push(`${at}: ${e.message.slice(0, 200)}`));
    await sleep(2500);
    const text = await within(30_000, at, page.evaluate(() => document.body.innerText)).catch((e) => (bad.push(e.message), ""));
    if (/Something went wrong|Page not found/i.test(text)) bad.push(`${at}: error screen`);
    if (text.trim().length < 20) bad.push(`${at}: an empty page`);
    const where = new URL(page.url()).pathname.slice(1);
    if (where !== at) landed[at] = where;
    await shot(`page-${at.replaceAll("/", "-")}`).catch((e) => bad.push(`${at}: screenshot: ${e.message.slice(0, 120)}`));
    console.log(`  ${at} (${Math.round((Date.now() - started) / 1000)} s)`);
  }
  page.off("response", onResponse);
  page.off("pageerror", onError);
  fs.writeFileSync(path.join(report, "modules.json"), JSON.stringify({ bad, landed }, null, 2));
  // A service that isn't set up answers 503 with its reason; that is the honest state, and listed.
  const broken = bad.filter((b) => !/: 503 /.test(b));
  assert(!broken.length, broken.join("; ").slice(0, 3000));
  return { pages: PAGES.length, landed, notSetUp: [...new Set(bad.map((b) => b.split(" ").slice(2).join(" ")))] };
}
const findNote = async () => {
  const r = await call("GET", `/api/v1/fos/brain/search?q=${encodeURIComponent("walrus harbor pricing")}&limit=5`);
  if (r.status !== 200) throw new Error(`search: ${r.status} ${r.text}`);
  return JSON.stringify(r.json).includes(MARK);
};
// Ollama's OpenAI-compatible endpoint, as an owner would set a gateway. The
// workflow gives its model the names the agents ask for.
// Written to the server's .env, where an owner sets them. FounderOS runs no
// live model until it is allowed to spend; this one is free.
const LOCAL_MODEL = { LLM_GATEWAY_URL: "http://127.0.0.1:11434/v1", LLM_GATEWAY_KEY: "ollama", FOS_LIVE_SPEND_OK: "1", FOS_LIVE_SPEND_CAP_USD: "1" };
async function startRun() {
  const list = await call("GET", "/api/v1/fos/agents");
  const agent = (list.json?.items ?? [])[0];
  assert(agent, `no agents: ${list.status} ${list.text}`);
  return { agent, r: await call("POST", `/api/v1/fos/agents/${agent.id}/run`, { prompt: "In one short sentence, say hello to the team." }) };
}
async function agentRun() {
  const { agent, r } = await startRun();
  assert(r.status === 202, `run: ${r.status} ${r.text}`);
  const run = await until("the agent's turn to end", 600_000, async () => {
    const d = await call("GET", `/api/v1/fos/agents/runs/${r.json.run_id}`);
    return ["done", "failed", "cancelled", "interrupted", "waiting_approval"].includes(d.json?.status) && d.json;
  });
  assert(run.status === "done", `${run.status}: ${run.error_code} ${run.error_message}`);
  return { agent: agent.name, model: run.model, summary: run.summary, usage: run.usage };
}
/** Canopy, from "not set up" to its app on screen with data from its own database. */
async function canopy() {
  const status = async () => (await call("GET", "/api/v1/fos/canopy/status")).json;
  const before = await status();
  const on = await call("POST", "/api/v1/fos/canopy/instance", {});
  assert(on.status < 300, `attach: ${on.status} ${on.text}; before: ${JSON.stringify(before)}`);
  let last;
  await until("Canopy to be ready", 180_000, async () => (last = await status())?.state === "ready").catch((e) => {
    throw new Error(`${e.message}: ${JSON.stringify(last)}`);
  });
  const origin = new URL(page.url()).origin;
  const answers = {};
  page.on("response", (r) => {
    const p = new URL(r.url()).pathname;
    if (p.startsWith("/canopy/api/")) answers[p] = r.status();
  });
  // As the app's "Open Canopy" button does: the page belongs to a workspace.
  const ws = await page.evaluate(() => localStorage.getItem("fos-workspace-id"));
  await page.goto(`${origin}/canopy/?ws=${ws}`, { waitUntil: "domcontentloaded" });
  await sleep(8000);
  await shot("canopy");
  const text = await page.evaluate(() => document.body.innerText);
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  const failed = Object.entries(answers).filter(([, s]) => s >= 500);
  assert(!failed.length, JSON.stringify(failed));
  assert(Object.values(answers).includes(200), `its app got nothing from Canopy: ${JSON.stringify(answers)}; it shows: ${text.slice(0, 300)}`);
  assert(text.trim().length > 20, "an empty page");
  return { answers };
}
/** Programs of ours that took the C++ runtime from Windows instead of the package. */
function foreignRuntime() {
  return ps(`Get-Process erl,postgres -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '${installRoot}\\*' } | ForEach-Object { $n = $_.ProcessName; $_.Modules } | Where-Object { $_.ModuleName -match '^(vcruntime|msvcp)[0-9]' -and $_.FileName -notlike '${installRoot}\\*' } | ForEach-Object { $_.FileName } | Sort-Object -Unique`);
}

async function terminal() {
  const out = await page.evaluate(async (mark) => {
    const term = window.fos.term;
    const a = await term.available();
    if (!a.ok) return { error: a.reason };
    let text = "";
    const off = term.onOutput((e) => (text += e.data));
    const s = await term.open({ cols: 120, rows: 30 });
    const id = s.sessionId ?? s.id ?? s;
    await term.attach(id);
    await new Promise((r) => setTimeout(r, 4000));
    await term.input(id, `echo "${mark}-$(40+2)"\r`);
    const end = Date.now() + 40000;
    while (Date.now() < end && !text.includes(`${mark}-42`)) await new Promise((r) => setTimeout(r, 300));
    off();
    await term.kill(id);
    return { ran: text.includes(`${mark}-42`), text: text.slice(-400) };
  }, MARK);
  assert(!out.error, out.error);
  assert(out.ran, `no output from the shell: ${JSON.stringify(out.text)}`);
}

try {
  await step("install", async () => {
    const exe = await install(releaseDir);
    const entry = ps("(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\FounderOS').DisplayVersion");
    assert(entry, "no uninstall entry");
    const links = ps("Get-ChildItem -Recurse \"$env:APPDATA\\Microsoft\\Windows\\Start Menu\" -Filter FounderOS.lnk | ForEach-Object FullName");
    assert(links, "no Start menu shortcut");
    return { version: entry, exe };
  });
  await step("launch", async () => {
    await launch();
    const health = await call("GET", "/health");
    assert(health.status === 200, `GET /health: ${health.status} ${health.text}`);
    await sleep(3000);
    await shot("1-first-launch");
    return { url: page.url() };
  });
  await step("account", async () => {
    // On its own computer the app signs the owner in by itself.
    let ws;
    await until("the owner to be signed in", 60_000, async () => (ws = await call("GET", "/api/v1/workspaces")).status === 200).catch((e) => {
      throw new Error(`${e.message}: ${ws?.status} ${ws?.text}`);
    });
    await shot("2-signed-in");
    assert(ws.status === 200, `workspaces: ${ws.status} ${ws.text}`);
    const list = Array.isArray(ws.json) ? ws.json : (ws.json.workspaces ?? ws.json.items ?? []);
    assert(list.length > 0, `no workspace: ${ws.text}`);
    await page.evaluate((id) => localStorage.setItem("fos-workspace-id", id), list[0].id);
    await page.reload();
    await sleep(8000);
    await shot("3-workspace");
    return { workspace: list[0].name, url: page.url() };
  });
  await check("engine", async () => {
    await until("the engine's process", 120_000, () => ours().some((p) => p.endsWith(" erl.exe")));
    const code = await until("the engine's answer", 180_000, async () => (await fetch("http://127.0.0.1:4200/api/health")).status);
    assert(code === 401, `the engine answered ${code} without its key`);
  });
  await check("memory", async () => {
    const r = await call("POST", "/api/v1/fos/brain/ingest/text", { title: `Install note ${MARK}`, text: `The walrus harbor pricing decision is ${MARK}: nine dollars a month.` });
    assert(r.status < 300, `ingest: ${r.status} ${r.text}`);
    await until("the note to be indexed", 90_000, async () => {
      const l = await call("GET", "/api/v1/fos/brain/ingests");
      const row = (l.json?.items ?? []).find((i) => i.title.includes(MARK));
      if (row?.status === "failed") throw new Error(`ingest failed: ${row.error_message}`);
      return row?.status === "indexed";
    });
    await until("search to find the note", 60_000, findNote);
  });
  await check("runtime", async () => {
    const foreign = foreignRuntime();
    assert(!foreign, `loaded from outside the package: ${foreign}`);
  });
  await check("terminal", terminal);
  await check("modules", modules);
  await check("canopy", canopy);
  await check("no model", async () => {
    const { r } = await startRun();
    assert(r.status === 503 && /not_configured/.test(r.text), `run without a model: ${r.status} ${r.text}`);
  });
  await step("restart", async () => {
    await quit();
    const env = path.join(userData, "server", ".env");
    fs.appendFileSync(env, Object.entries(LOCAL_MODEL).map(([k, v]) => `${k}=${v}\n`).join(""));
    await launch();
    const me = await call("GET", "/api/v1/workspaces");
    assert(me.status === 200, `the session or data did not survive: ${me.status} ${me.text}`);
    await until("the note to be found again", 180_000, findNote);
    await sleep(5000);
    await shot("4-after-restart");
    await terminal();
  });
  await check("agent", agentRun);
  await step("upgrade", async () => {
    const before = path.basename(appDir());
    await quit();
    await install(upgradeDir);
    const after = path.basename(appDir());
    assert(after !== before, `still ${before}`);
    await launch();
    const me = await call("GET", "/api/v1/workspaces");
    assert(me.status === 200, `the session or data did not survive: ${me.status} ${me.text}`);
    await until("the note to be found again", 180_000, findNote);
    const backups = fs.readdirSync(path.join(userData, "postgres", "backups"));
    assert(backups.length > 0, "no database backup before the upgrade");
    await sleep(5000);
    await shot("5-after-upgrade");
    await terminal();
    return { before, after, backups };
  });
  await step("uninstall", async () => {
    await quit();
    execFileSync(path.join(installRoot, "Update.exe"), ["--uninstall", "-s"], { timeout: 300_000 });
    await until("the program to go", 120_000, () => !fs.readdirSync(installRoot, { recursive: true }).some((f) => String(f).endsWith("FounderOS.exe"))).catch(() => {
      if (fs.existsSync(installRoot)) throw new Error(`left behind: ${fs.readdirSync(installRoot).join(", ")}`);
    });
    assert(ours().length === 0, `still running: ${ours().join(", ")}`);
    assert(fs.existsSync(path.join(userData, "postgres", "data", "PG_VERSION")), "the owner's database was removed");
  });
} catch {
  process.exitCode = 1;
} finally {
  if (page) await shot("last").catch(() => undefined);
  for (const f of [path.join(userData, "postgres", "postgres.log"), path.join(installRoot, "SquirrelSetup.log"), path.join(os.homedir(), "FounderOS", "run", "daemon.log")]) {
    if (fs.existsSync(f)) fs.copyFileSync(f, path.join(report, path.basename(f)));
  }
  fs.writeFileSync(path.join(report, "processes.txt"), ours().join("\n"));
  fs.writeFileSync(path.join(report, "results.json"), JSON.stringify(results, null, 2));
  log.end();
  process.exit();
}
