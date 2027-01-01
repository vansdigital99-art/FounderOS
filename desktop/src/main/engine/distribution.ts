// How the bundled engine's Erlang node is named and reached on Windows.
//
// Stopping the release goes through Erlang distribution (`optimal.bat stop`
// is an rpc), which needs epmd, Erlang's name registry. Its defaults don't
// suit an app on someone's computer: epmd on the shared port 4369, and both
// it and the node listening on every interface. So the app's engine uses an
// epmd of its own on its own port, a node name of its own, and 127.0.0.1 for
// both. The release's cookie, which distribution requires, is set per
// install.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";

export function distributionEnv(o: { install: string; epmdPort: number; releaseTmp: string }): Record<string, string> {
  return {
    ERL_EPMD_PORT: String(o.epmdPort),
    ERL_EPMD_ADDRESS: "127.0.0.1",
    ERL_AFLAGS: "-kernel inet_dist_use_interface {127,0,0,1}",
    RELEASE_DISTRIBUTION: "name",
    RELEASE_NODE: `optimal_${o.install}@127.0.0.1`,
    RELEASE_COOKIE: loadOrCreateCookie(path.join(o.releaseTmp, "node_cookie")),
    RELEASE_TMP: o.releaseTmp,
  };
}

/** Anyone holding the cookie can run code in the engine: 32 random bytes, kept beside its data. */
export function loadOrCreateCookie(file: string): string {
  try {
    const v = fs.readFileSync(file, "utf8").trim();
    if (/^[A-Za-z0-9_]{32,}$/.test(v)) return v;
  } catch {
    // Made below.
  }
  const v = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(file, v, { mode: 0o600 });
  return v;
}

/** Ends our own epmd (it outlives the node, and would hold the install folder open). */
export function releaseEpmd(releaseRoot: string, env: Record<string, string>): Promise<void> {
  let erts: string | undefined;
  try {
    erts = fs.readdirSync(releaseRoot).find((d) => d.startsWith("erts-"));
  } catch {
    return Promise.resolve();
  }
  if (!erts || !env.ERL_EPMD_PORT) return Promise.resolve();
  const epmd = path.join(releaseRoot, erts, "bin", "epmd.exe");
  return new Promise((resolve) => {
    execFile(epmd, ["-port", env.ERL_EPMD_PORT!, "-kill"], { env: { ...process.env, ...env }, windowsHide: true, timeout: 5000 }, () => resolve());
  });
}
