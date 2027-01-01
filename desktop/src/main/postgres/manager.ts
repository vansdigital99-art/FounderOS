// The app's own Postgres on Windows (resources/postgres/win32-x64, staged by
// scripts/stage-postgres.sh): PostgreSQL 18 with pgvector, on loopback, for
// the local server when nobody set DATABASE_URL. macOS and Linux have no
// staged copy, so there this does nothing and DATABASE_URL stays required.
//
// - Everything lives in <userData>/postgres: data/ (the cluster), state.json
//   (the port, the three logins' generated passwords, the app version that
//   last ran it), backups/ and the server's log. Uninstalling the app or
//   updating it touches none of it.
// - Passwords are SCRAM, never trust, and the cluster listens on 127.0.0.1.
//   The three logins are scripts/fos/db-roles's: founderos owns the tables
//   and migrates, bos_app and fos_app are what the server runs as.
// - Before a different app version first opens the cluster it is stopped and
//   copied to backups/ (the newest two are kept), since the server migrates
//   the schema when it starts. Without room for the copy the update's first
//   start stops with that reason rather than migrating without one.
// - Nothing here ever deletes or resets a cluster. One it can't open is
//   reported with the reason.

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

export const DATABASE = "business_os";
export const OWNER = "founderos";
const KEEP_BACKUPS = 2;
const PREFERRED_PORT = 25442;

export interface PostgresState {
  port: number;
  passwords: { owner: string; bos: string; fos: string; canopy?: string };
  appVersion: string;
}

export interface ManagedDatabase {
  MIGRATE_DATABASE_URL: string;
  DATABASE_URL: string;
  FOS_DATABASE_URL: string;
}

export function databaseUrls(s: PostgresState): ManagedDatabase {
  const url = (user: string, pw: string) => `postgres://${user}:${pw}@127.0.0.1:${s.port}/${DATABASE}?sslmode=disable`;
  return {
    MIGRATE_DATABASE_URL: url(OWNER, s.passwords.owner),
    DATABASE_URL: url("bos_app", s.passwords.bos),
    FOS_DATABASE_URL: url("fos_app", s.passwords.fos),
  };
}

/** Canopy's own database, apart from FounderOS's. */
export function canopyUrl(s: PostgresState): string {
  return `postgres://canopy_app:${s.passwords.canopy}@127.0.0.1:${s.port}/canopy`;
}

/**
 * scripts/fos/canopy-db.sh's statements: Canopy's role can't reach FounderOS's
 * database, and only it (and the owner) can reach Canopy's.
 */
export function canopySql(s: PostgresState): string {
  const pw = s.passwords.canopy;
  if (!pw || !/^[0-9a-f]{32,}$/.test(pw)) throw new Error("not a generated password");
  const attrs = "LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION NOINHERIT";
  return `\\set ON_ERROR_STOP 1
SET client_min_messages = warning;
SELECT 'CREATE ROLE canopy_app ${attrs}' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'canopy_app') \\gexec
ALTER ROLE canopy_app ${attrs} PASSWORD '${pw}';
SELECT format('REVOKE %I FROM canopy_app', g.rolname)
FROM pg_auth_members m JOIN pg_roles g ON g.oid = m.roleid JOIN pg_roles u ON u.oid = m.member WHERE u.rolname = 'canopy_app' \\gexec
SELECT 'CREATE DATABASE canopy OWNER canopy_app ENCODING ''UTF8'' TEMPLATE template0' WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'canopy') \\gexec
ALTER DATABASE canopy OWNER TO canopy_app;
REVOKE CONNECT, TEMPORARY ON DATABASE canopy FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE canopy TO canopy_app;
GRANT CONNECT ON DATABASE ${DATABASE} TO ${OWNER}, bos_app, fos_app;
REVOKE CONNECT ON DATABASE ${DATABASE} FROM PUBLIC;
REVOKE ALL ON DATABASE ${DATABASE} FROM canopy_app;
\\connect canopy
SET client_min_messages = warning;
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
ALTER SCHEMA public OWNER TO canopy_app;
`;
}

/** scripts/fos/db-roles's statements. Passwords are hex, made here. */
export function rolesSql(s: PostgresState): string {
  for (const p of [s.passwords.owner, s.passwords.bos, s.passwords.fos]) if (!/^[0-9a-f]{32,}$/.test(p)) throw new Error("not a generated password");
  const attrs = "LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION";
  const role = (name: string, pw: string) => `
SELECT 'CREATE ROLE ${name} ${attrs}' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${name}') \\gexec
ALTER ROLE ${name} ${attrs} PASSWORD '${pw}';`;
  return `\\set ON_ERROR_STOP 1
SET client_min_messages = warning;${role("fos_app", s.passwords.fos)}${role("bos_app", s.passwords.bos)}
ALTER ROLE fos_app SET app.workspace_id = '';
ALTER ROLE fos_app SET app.user_id = '';
ALTER ROLE fos_app SET app.machine_id = '';
SELECT format('REVOKE %I FROM %I', g.rolname, u.rolname)
FROM pg_auth_members m JOIN pg_roles g ON g.oid = m.roleid JOIN pg_roles u ON u.oid = m.member
WHERE u.rolname IN ('fos_app', 'bos_app') \\gexec
SELECT format('REVOKE fos_app FROM %I', current_user)
WHERE EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.roleid = 'fos_app'::regrole
              AND m.member = (SELECT oid FROM pg_roles WHERE rolname = current_user)) \\gexec
SELECT 'CREATE DATABASE ${DATABASE}' WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = '${DATABASE}') \\gexec
`;
}

/** Folders in backups/ to drop after a new one, oldest first. Names sort by date. */
export function staleBackups(names: readonly string[], keep = KEEP_BACKUPS): string[] {
  const mine = names.filter((n) => /^\d{8}T\d{6}Z-/.test(n)).sort();
  return mine.slice(0, Math.max(0, mine.length - keep));
}

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once("error", () => resolve(false));
    s.listen(port, "127.0.0.1", () => s.close(() => resolve(true)));
  });
}

async function freePort(first: number): Promise<number> {
  for (const p of [first, ...Array.from({ length: 40 }, (_, i) => PREFERRED_PORT + i)]) if (await portFree(p)) return p;
  throw new Error("No free port for the app's own Postgres.");
}

export class PostgresManager {
  private readonly bin: string;
  private readonly dir: string;
  private readonly data: string;
  private starting: Promise<ManagedDatabase> | null = null;
  private running = false;

  constructor(
    private readonly opts: { resourcesPath: string; userData: string; appVersion: string; log?: (l: string) => void },
  ) {
    this.bin = path.join(opts.resourcesPath, "postgres", `${process.platform}-${process.arch}`, "bin");
    this.dir = path.join(opts.userData, "postgres");
    this.data = path.join(this.dir, "data");
  }

  /** Whether this build carries a Postgres of its own. */
  isAvailable(): boolean {
    return fs.existsSync(this.tool("postgres"));
  }

  private tool(name: string): string {
    return path.join(this.bin, process.platform === "win32" ? `${name}.exe` : name);
  }

  private log(l: string): void {
    (this.opts.log ?? console.log)(`[postgres] ${l}`);
  }

  private env(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {};
    for (const [k, v] of Object.entries(process.env)) if (!/^PG/i.test(k)) env[k] = v;
    return { ...env, ...extra };
  }

  private run(name: string, args: string[], o: { input?: string; env?: Record<string, string>; timeoutMs?: number; quiet?: boolean } = {}): Promise<{ code: number; out: string }> {
    return new Promise((resolve, reject) => {
      // pg_ctl's server inherits open pipes and would keep them open, so its
      // own output isn't read; the server writes to postgres.log.
      const child = spawn(this.tool(name), args, {
        cwd: this.dir,
        env: this.env(o.env),
        windowsHide: true,
        stdio: [o.input === undefined ? "ignore" : "pipe", o.quiet ? "ignore" : "pipe", o.quiet ? "ignore" : "pipe"],
      });
      let out = "";
      child.stdout?.on("data", (d: Buffer) => (out += d));
      child.stderr?.on("data", (d: Buffer) => (out += d));
      const timer = setTimeout(() => child.kill(), o.timeoutMs ?? 120_000);
      child.once("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
      child.once("close", (code) => {
        clearTimeout(timer);
        resolve({ code: code ?? 1, out: out.trim().slice(-2000) });
      });
      if (o.input !== undefined) child.stdin!.end(o.input);
    });
  }

  private readState(): PostgresState | null {
    try {
      return JSON.parse(fs.readFileSync(path.join(this.dir, "state.json"), "utf8")) as PostgresState;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw new Error(`The app's Postgres settings can't be read (${path.join(this.dir, "state.json")}): ${(e as Error).message}`);
    }
  }

  private writeState(s: PostgresState): void {
    const file = path.join(this.dir, "state.json");
    fs.writeFileSync(`${file}.new`, `${JSON.stringify(s, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(`${file}.new`, file);
  }

  /** Starts the cluster (making it the first time); the server's three logins. */
  start(): Promise<ManagedDatabase> {
    this.starting ??= this.startOnce().finally(() => (this.starting = null));
    return this.starting;
  }

  private async startOnce(): Promise<ManagedDatabase> {
    fs.mkdirSync(path.join(this.dir, "backups"), { recursive: true });
    let state = this.readState();
    if (!fs.existsSync(this.data)) {
      if (!state) {
        const pw = () => crypto.randomBytes(24).toString("hex");
        state = { port: PREFERRED_PORT, passwords: { owner: pw(), bos: pw(), fos: pw() }, appVersion: this.opts.appVersion };
        this.writeState(state);
      }
      await this.init(state);
    }
    if (!state) {
      throw new Error(`The app's Postgres data is in ${this.data}, but its settings (state.json) are missing, so it can't sign in. Restore state.json from a backup; nothing was changed.`);
    }
    const major = (d: string) => fs.readFileSync(path.join(d, "PG_VERSION"), "utf8").trim();
    const mine = /(\d+)/.exec((await this.run("postgres", ["--version"])).out)?.[1];
    if (mine && major(this.data) !== mine) {
      throw new Error(`The app's data was made by Postgres ${major(this.data)} and this build runs Postgres ${mine}. Nothing was changed.`);
    }

    let up = (await this.run("pg_ctl", ["status", "-D", this.data])).code === 0;
    if (state.appVersion !== this.opts.appVersion) {
      if (up) await this.pgStop();
      up = false;
      this.backup(state.appVersion);
      state = { ...state, appVersion: this.opts.appVersion };
    }
    if (up) {
      // Left running by an app that was killed: postmaster.pid line 4 is its port.
      const port = Number(fs.readFileSync(path.join(this.data, "postmaster.pid"), "utf8").split("\n")[3]);
      if (Number.isInteger(port) && port > 0) state = { ...state, port };
      this.log(`already running on :${state.port}`);
    } else {
      state = { ...state, port: await freePort(state.port) };
      const log = path.join(this.dir, "postgres.log");
      try {
        if (fs.statSync(log).size > 10 << 20) fs.renameSync(log, `${log}.old`);
      } catch {
        // No log yet.
      }
      const r = await this.run("pg_ctl", ["start", "-D", this.data, "-l", log, "-w", "-t", "90", "-o", `-p ${state.port} -c listen_addresses=127.0.0.1`], { quiet: true });
      if (r.code !== 0) throw new Error(`The app's own Postgres didn't start: ${lastLine(log) ?? `pg_ctl exit ${r.code}`} (log: ${log})`);
      this.log(`running on :${state.port}`);
    }
    this.running = true;
    await this.sql(state, rolesSql(state));
    this.writeState(state);
    return databaseUrls(state);
  }

  private async sql(state: PostgresState, input: string): Promise<void> {
    const r = await this.run("psql", ["-X", "-q", "-w", "-h", "127.0.0.1", "-p", String(state.port), "-U", OWNER, "-d", "postgres", "-f", "-"], {
      input,
      env: { PGPASSWORD: state.passwords.owner, PGCLIENTENCODING: "UTF8" },
    });
    if (r.code !== 0) throw new Error(`The app's own Postgres couldn't be set up: ${mask(r.out.split("\n").pop() ?? "", state)}`);
  }

  /** Starts this Postgres if need be, makes Canopy's database and returns its URL. */
  async canopyDatabase(): Promise<string> {
    await this.start();
    let state = this.readState()!;
    if (!state.passwords.canopy) {
      state = { ...state, passwords: { ...state.passwords, canopy: crypto.randomBytes(24).toString("hex") } };
      this.writeState(state);
    }
    await this.sql(state, canopySql(state));
    return canopyUrl(state);
  }

  private async init(state: PostgresState): Promise<void> {
    this.log(`creating ${this.data}`);
    // Made beside its place and moved there whole, so a first start that was
    // cut short leaves nothing that looks like a cluster.
    const fresh = path.join(this.dir, `data.new-${process.pid}`);
    const pw = path.join(this.dir, `init-${process.pid}.pw`);
    fs.writeFileSync(pw, state.passwords.owner, { mode: 0o600 });
    try {
      const r = await this.run("initdb", ["-D", fresh, "-U", OWNER, "-A", "scram-sha-256", `--pwfile=${pw}`, "-E", "UTF8", "--locale=C", "--locale-provider=builtin", "--builtin-locale=C.UTF-8", "--no-instructions"], { timeoutMs: 300_000 });
      if (r.code !== 0) throw new Error(`The app's own Postgres couldn't be created: ${r.out.split("\n").pop()}`);
      fs.renameSync(fresh, this.data);
    } finally {
      fs.rmSync(pw, { force: true });
    }
  }

  private backup(fromVersion: string): void {
    const root = path.join(this.dir, "backups");
    const name = `${new Date().toISOString().replace(/[-:]|\.\d+/g, "")}-${fromVersion.replace(/[^\w.-]/g, "_")}`;
    const part = path.join(root, `partial-${name}`);
    this.log(`backing up to ${path.join(root, name)}`);
    try {
      fs.cpSync(this.data, path.join(part, "data"), { recursive: true });
      fs.copyFileSync(path.join(this.dir, "state.json"), path.join(part, "state.json"));
      fs.renameSync(part, path.join(root, name));
    } catch (e) {
      fs.rmSync(part, { recursive: true, force: true });
      throw new Error(`FounderOS was updated, and its database couldn't be backed up first (${(e as Error).message}). Free some disk space and open it again; your data is unchanged.`);
    }
    for (const old of staleBackups(fs.readdirSync(root))) fs.rmSync(path.join(root, old), { recursive: true, force: true });
  }

  private async pgStop(): Promise<void> {
    const r = await this.run("pg_ctl", ["stop", "-D", this.data, "-m", "fast", "-w", "-t", "30"], { timeoutMs: 40_000 });
    if (r.code !== 0) this.log(`stop: ${r.out}`);
  }

  async stop(): Promise<void> {
    if (!this.running) return;
    this.running = false;
    await this.pgStop();
    this.log("stopped");
  }
}

function lastLine(file: string): string | undefined {
  try {
    return fs.readFileSync(file, "utf8").trim().split("\n").pop()?.slice(0, 300);
  } catch {
    return undefined;
  }
}

function mask(text: string, s: PostgresState): string {
  return Object.values(s.passwords).reduce((t, p) => t.replaceAll(p, "***"), text).slice(0, 300);
}

/**
 * The secrets the local server needs beside its database, as
 * scripts/dev-local.sh makes them: written into <userData>/server/.env when
 * missing, never changed once there.
 */
export function ensureServerSecrets(envFile: string, read: (key: string) => string | undefined): void {
  const want: Record<string, () => string> = {
    SECRET_KEY: () => crypto.randomBytes(48).toString("hex"),
    TOKEN_ENCRYPTION_KEY: () => crypto.randomBytes(32).toString("base64"),
    REDIS_KEY_HMAC_SECRET: () => crypto.randomBytes(32).toString("hex"),
  };
  const missing = Object.entries(want).filter(([k]) => !read(k));
  if (missing.length === 0) return;
  fs.mkdirSync(path.dirname(envFile), { recursive: true });
  let text = "";
  try {
    text = fs.readFileSync(envFile, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  if (text && !text.endsWith("\n")) text += "\n";
  if (!text) text = "# FounderOS's local server on this computer. The keys below were generated once;\n# losing them signs you out and makes saved connections unreadable.\n";
  fs.writeFileSync(envFile, text + missing.map(([k, make]) => `${k}=${make()}\n`).join(""), { mode: 0o600 });
}
