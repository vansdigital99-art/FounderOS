// Temporary: finds why the installed app's window stops answering.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const say = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}]`, ...a);
const within = (ms, p) => Promise.race([p, sleep(ms).then(() => { throw new Error(`no answer in ${ms}`); })]);
const dir = process.argv[2];
execFileSync(path.join(dir, fs.readdirSync(dir).find((f) => f.endsWith(".exe"))), ["--silent"], { stdio: "inherit" });
await sleep(20000);
const root = path.join(process.env.LOCALAPPDATA, "FounderOS");
const exe = path.join(root, fs.readdirSync(root).find((d) => d.startsWith("app-")), "FounderOS.exe");
const log = fs.createWriteStream("app.log");
const child = spawn(exe, ["--remote-debugging-port=9333"], { stdio: ["ignore", "pipe", "pipe"] });
child.stdout.pipe(log); child.stderr.pipe(log);
let browser, page;
for (let i = 0; i < 300 && !page; i++) {
  await sleep(1000);
  browser ??= await chromium.connectOverCDP("http://127.0.0.1:9333").catch(() => undefined);
  page = browser?.contexts().flatMap((c) => c.pages()).find((p) => /^http:\/\/127/.test(p.url()));
}
say("page", page?.url());
page.on("console", (m) => say("console", m.type(), m.text().slice(0, 300)));
page.on("pageerror", (e) => say("pageerror", e.message.slice(0, 300)));
page.on("crash", () => say("CRASH"));
page.on("close", () => say("page closed"));
page.on("dialog", (d) => { say("dialog", d.type(), d.message().slice(0, 200)); d.dismiss().catch(() => undefined); });
page.on("framenavigated", (f) => f === page.mainFrame() && say("navigated", f.url()));
page.on("requestfailed", (r) => say("failed", r.url().slice(0, 120), r.failure()?.errorText));
const targets = async () => say("targets", (await (await fetch("http://127.0.0.1:9333/json")).json()).map((t) => `${t.type} ${t.url.slice(0, 90)}`).join(" | "));
await sleep(10000);
await targets();
const origin = new URL(page.url()).origin;
for (const at of ["home", "chat", "agents"]) {
  say("goto", at);
  await within(40000, page.goto(`${origin}/${at}`, { waitUntil: "domcontentloaded" })).then(() => say("loaded"), (e) => say("goto:", e.message.slice(0, 300)));
  await within(20000, page.evaluate(() => document.body.innerText.slice(0, 200))).then((t) => say("text", JSON.stringify(t)), (e) => say("evaluate:", e.message.slice(0, 300)));
  await within(40000, page.screenshot({ path: `${at}.png` })).then(() => say("shot"), (e) => say("shot:", e.message.slice(0, 300)));
  await targets();
}
console.log(execFileSync("powershell.exe", ["-NoProfile", "-Command", "Get-Process FounderOS,founderos-server,erl,postgres -ErrorAction SilentlyContinue | Select-Object Name,Id,CPU,WorkingSet64,Responding,MainWindowTitle | Format-Table -AutoSize | Out-String -Width 200"], { encoding: "utf8" }));
console.log(fs.readFileSync("app.log", "utf8").split("\n").filter((l) => !/GIN-debug|\| 200 \|/.test(l)).slice(-120).join("\n").slice(-12000));
process.exit(0);
