# Windows port status

Branch `claude/festive-meitner-c1fftz`. CI: `.github/workflows/windows-desktop.yml` (GitHub `windows-latest`); the installer is the `FounderOS-Windows-Installer` artifact of its `package` job.

## Done

- Build: scripts run through `desktop/scripts/run.mjs`; server, watcher, PTY daemon, web, Postgres and engine stage on Windows.
- Postgres 18 with pgvector is bundled and managed by the app (`desktop/src/main/postgres/manager.ts`): own data folder, backup before each upgrade, refuses rather than resets.
- Engine, server and Postgres start and stop cleanly (`engine/distribution.ts`, `backend/manager.ts`, Go `waitForStop`).
- Terminals: PTY daemon on a named pipe, ConPTY, PowerShell, cmd and Git Bash (File > Terminal Shell), harnesses started without a shell in between, process and port scans through `fos-ps.exe`. The Go server's own terminal has a ConPTY backend.
- Studio watcher (`workers/studio`): per-user scheduled task, "Add a PC".
- Updates: Squirrel client on `FOUNDEROS_UPDATE_URL`.

## Decisions

- The installed app runs its own server by default on Windows, unless a server address is set or `FOUNDEROS_ENABLE_LOCAL_BACKEND` is given.
- Uninstalling stops every process and keeps the owner's data (`%APPDATA%\FounderOS`, `~\FounderOS`).
- Canopy is not in the Windows build: its `erlexec` dependency has no Windows support. The app says it is not available.
- The installer is unsigned. Windows SmartScreen warns on first run until a certificate is given (`WINDOWS_CERT_FILE`, `WINDOWS_CERT_PASSWORD`); buying one is the owner's decision.
- `workspace/` is untouched.

## Verification

PASS means seen working on Windows, by the named check.

| Feature | Status | Check |
|---|---|---|
| Postgres build with pgvector | PASS | CI `postgres` |
| Engine build (RocksDB, Exqlite) | NOT TESTED | CI `engine` |
| App parts, native modules | NOT TESTED | CI `app` |
| Install, launch, account, engine, terminal, restart, upgrade, uninstall | NOT TESTED | CI `install` (`desktop/tests/windows/installed.mjs`) |
| Go terminal (ConPTY) | NOT TESTED | CI `test` |
| Agents running a real task | NOT TESTED | needs a provider key or a signed-in CLI |
| Integrations, cloud computers, Studio jobs | NOT TESTED | need their own credentials |
| Canopy | BLOCKED | `erlexec` has no Windows support |

## Next

Read the `package` and `install` results and fix what they show.
