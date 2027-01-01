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
- Every window shares one connection per live stream (`web/src/api/sse-worker.ts`). Before, two or three windows used all six connections a browser allows, and the app hung.
- `node-pty` is patched and rebuilt (`desktop/scripts/patch-node-pty.mjs`): closing a terminal twice corrupted memory and ended the terminal service.
- Closing the main window ends the app and its services; the hidden Quick Chat window used to keep them running. Terminals keep running, as on the Mac.
- Updates: Squirrel client on `FOUNDEROS_UPDATE_URL`.

## Decisions

- The installed app runs its own server by default on Windows, unless a server address is set or `FOUNDEROS_ENABLE_LOCAL_BACKEND` is given.
- Uninstalling stops every process and keeps the owner's data (`%APPDATA%\FounderOS`, `~\FounderOS`).
- Canopy's sessions run through `fos-pty.exe` and `Canopy.Sessions.WindowsPty` instead of `erlexec`, which has no Windows support (`services/canopy/PATCHES.md`, patch g). Its database is a second one in the app's own Postgres, cut off from FounderOS's.
- The installer is unsigned. Windows SmartScreen warns on first run until a certificate is given (`WINDOWS_CERT_FILE`, `WINDOWS_CERT_PASSWORD`); buying one is the owner's decision.
- Real model calls stay off until the owner allows spending: `FOS_LIVE_SPEND_OK=1` and `FOS_LIVE_SPEND_CAP_USD` in `%APPDATA%\FounderOS\server\.env`. This is FounderOS's own guard, unchanged.
- `workspace/` is untouched.

## Verification

Run [53139999245](https://github.com/vansdigital99-art/FounderOS/actions/runs/53139999245), commit `d517ec31`, all jobs green, on GitHub's Windows Server runner.

- PASS: seen working on Windows, by the named check.
- PARTIAL: some of it seen working; the row says what was not.
- BLOCKED: needs something only the owner can give.

| Feature | Status | Check |
|---|---|---|
| Postgres build with pgvector | PASS | CI `postgres` |
| Engine build (RocksDB, Exqlite) | PASS | CI `engine` |
| App parts, native modules | PASS | CI `app` |
| Installer (release and a newer version) | PASS | CI `package` |
| Install with Start menu and uninstall entries | PASS | CI `install`, `install` |
| First launch with its own server, database and engine; owner signed in | PASS | `launch`, `account`, `engine` |
| Brain: a note indexed and found, and again after restart and upgrade | PASS | `memory`, `restart`, `upgrade` |
| C++ runtime taken from the package | PASS | `runtime` |
| Terminal: PowerShell runs a command, also after restart and upgrade | PASS | `terminal`, `restart`, `upgrade` |
| Terminal service under 30 simultaneous launches | PASS | CI `test`: 0 of 8 rounds failed; 60 of 60 in a separate run |
| Terminal: cmd, Git Bash, panes, resize | PARTIAL | unit tests in CI `test`; not used in the installed app |
| All 34 pages open without an error | PASS | `modules` |
| Canopy: sets up, migrates, shows its app with its own data | PASS | `canopy` |
| Canopy: sessions on a pseudoconsole | PASS | CI `canopy` |
| No model set: says so | PASS | `no model` |
| An agent's turn on a real model | PASS | `agent`: a free local model (Ollama, qwen2.5:1.5b) under the Claude names |
| Agents on Claude itself | BLOCKED | needs the owner's key |
| Closing the app stops its services; data survives a restart | PASS | `restart` |
| Upgrade 1.0.9 to 1.0.10 by running the newer installer: backup made, data kept | PASS | `upgrade` |
| Updates through the update feed | NOT TESTED | needs a published release |
| Uninstall removes the program and keeps the owner's data | PASS | `uninstall` |
| Modules: agents, approvals, apps, blueprint, brain, burn, chat, compute, connections, funnel, home, lab, notifications, settings, skills, studio, terminals, usage, work | PARTIAL | CI `server`: 1647 tests pass, 0 fail, 39 skipped; every page opens. Each button was not clicked in the installed app |
| Desktop shell | PARTIAL | CI `test`: 389 of 398 unit tests pass, 9 skipped, 0 fail. Tray, shortcuts, notifications and sign-in links were not used in the installed app |
| Studio watcher (scheduled task) | NOT TESTED | on a real PC |
| Claude, Codex and other agent CLIs in Terminals | BLOCKED | need the owner's sign-in |
| Outside integrations, cloud computers, Studio renders | BLOCKED | need the owner's credentials; the app says so when they are missing |
| Redis | NOT TESTED | optional; the app runs without it |
| A real Windows 10 or 11 PC, sleep and wake, several screens | NOT TESTED | needs a PC |
| Signed installer | BLOCKED | needs a certificate; buying one is the owner's decision |

## Next

Install the `FounderOS-Windows-Installer` artifact of that run on a real Windows 10 or 11 PC and go through the PARTIAL and NOT TESTED rows.
