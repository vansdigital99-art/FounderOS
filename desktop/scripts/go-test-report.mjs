// Turns `go test -json` output into one line per package, then the end of
// each failed test's output. Usage: node go-test-report.mjs <file>
import fs from "node:fs";

const packages = new Map();
for (const line of fs.readFileSync(process.argv[2], "utf8").split("\n")) {
  let e;
  try {
    e = JSON.parse(line);
  } catch {
    continue;
  }
  const name = e.Package ?? e.ImportPath;
  if (!name) continue;
  const p = packages.get(name) ?? { pass: 0, fail: 0, skip: 0, result: "", output: new Map(), failed: [] };
  packages.set(name, p);
  const key = e.Test ?? "";
  if (e.Action === "output" || e.Action === "build-output") p.output.set(key, ((p.output.get(key) ?? "") + e.Output).slice(-1500));
  else if (["pass", "fail", "skip"].includes(e.Action)) {
    if (e.Test) {
      p[e.Action]++;
      if (e.Action === "fail") p.failed.push(e.Test);
    } else p.result = e.Action;
  } else if (e.Action === "build-fail") p.result = "build-fail";
}
const short = (n) => n.replace(/^.*internal\//, "");
console.log("| Package | Result | Passed | Failed | Skipped |\n|---|---|---|---|---|");
for (const [n, p] of packages) if (p.pass + p.fail + p.skip || /fail/.test(p.result)) console.log(`| ${short(n)} | ${p.result || "no result"} | ${p.pass} | ${p.fail} | ${p.skip} |`);
for (const [n, p] of packages) {
  if (!/fail/.test(p.result) && !p.fail) continue;
  // A parent fails with its subtests: show the innermost ones.
  const inner = p.failed.filter((t) => !p.failed.some((o) => o.startsWith(`${t}/`)));
  console.log(`\n### ${short(n)}\n`);
  for (const t of inner.length ? inner : [""]) console.log(`\`\`\`\n${t || n}\n${(p.output.get(t) ?? "").trim()}\n\`\`\``);
}
