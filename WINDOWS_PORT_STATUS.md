# Windows port status

Branch `claude/festive-meitner-c1fftz`. CI: `.github/workflows/windows-desktop.yml` (GitHub `windows-latest`); the installer is the `FounderOS-Windows-Installer` artifact of its `package` job.

## Done

- Build: scripts run through `desktop/scripts/run.mjs`; server, watcher, PTY daemon, web, Postgres and engine stage on Windows.
- Postgres 18 with pgvector is bundled and managed by the app (`desktop/src/main/postgres/manager.ts`): own data folder, backup before each upgrade, refuses rather than resets.
- Engine, server and Postgres start and stop cleanly (`engine/distribution.ts`, `backend/manager.ts`, Go `waitForStop`).
- Terminals: PTY daemon on a named pipe, ConPTY, PowerShell, cmd and Git Bash (File > Terminal Shell), harnesses started without a shell in between, process and port scans through `fos-ps.exe`. The Go server's own terminal has a ConPTY backend.
- Studio watcher (`workers/studio`): per-user scheduled task, "Add a PC".
- RocksDB is compiled by `desktop/scripts/build-rocksdb-nif.sh`: on OTP 28 the Hex package skips its own Windows build without an error.
- The C++ runtime ships beside Postgres and the engine, so a PC without the Visual C++ Redistributable works.
- Uploads are stored in the app's data folder; the copy in Windows builds says PC (`web/vite-wording.ts`).
- Updates: Squirrel client on `FOUNDEROS_UPDATE_URL`.

## Decisions

- The installed app runs its own server by default on Windows, unless a server address is set or `FOUNDEROS_ENABLE_LOCAL_BACKEND` is given.
- Uninstalling stops every process and keeps the owner's data (`%APPDATA%\FounderOS`, `~\FounderOS`).
- Canopy's sessions run through `fos-pty.exe` and `Canopy.Sessions.WindowsPty` instead of `erlexec`, which has no Windows support (`services/canopy/PATCHES.md`, patch g). Its database is a second one in the app's own Postgres, cut off from FounderOS's.
- The installer is unsigned. Windows SmartScreen warns on first run until a certificate is given (`WINDOWS_CERT_FILE`, `WINDOWS_CERT_PASSWORD`); buying one is the owner's decision.
- `workspace/` is untouched.

## Verification

PASS means seen working on Windows, by the named check.

| Feature | Status | Check |
|---|---|---|
| Postgres build with pgvector | PASS | CI `postgres` |
| Engine build (RocksDB, Exqlite) | PASS | CI `engine` |
| App parts, native modules | NOT TESTED | CI `app` |
| Install, launch, account, engine, no-model message, terminal, every page, restart, upgrade, uninstall | NOT TESTED | CI `install` (`desktop/tests/windows/installed.mjs`) |
| Brain: a note indexed, found, and found again after restart and upgrade | NOT TESTED | CI `install`, `memory` |
| C++ runtime taken from the package | NOT TESTED | CI `install`, `runtime` |
| An agent's turn on a real model | NOT TESTED | CI `install`, `agent` (Ollama, qwen2.5:1.5b) |
| Server modules (agents, approvals, apps, blueprint, brain, burn, chat, compute, connections, funnel, home, lab, notifications, settings, skills, studio, terminals, usage, work) | NOT TESTED | CI `server`: each package's own tests on the bundled Postgres |
| Go terminal (ConPTY), desktop unit tests | NOT TESTED | CI `test` |
| Claude, Codex and other agent CLIs in Terminals | NOT TESTED | need their sign-in |
| Outside integrations, cloud computers, Studio renders | NOT TESTED | need their own credentials; the app says so when they are missing |
| Canopy: sessions on a pseudoconsole | NOT TESTED | CI `canopy` |
| Canopy: starts, migrates, shows its app in the installed app | NOT TESTED | CI `install`, `canopy` |

## Next

Read the `engine`, `app`, `test`, `server`, `package` and `install` results and fix what they show.
