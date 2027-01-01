// Updates on Windows. The installer is Squirrel.Windows, which
// electron-updater can't update (it knows NSIS), so this gives Electron's own
// Squirrel client the few calls and events auto-update.ts uses. The feed is
// the same folder (FOUNDEROS_UPDATE_URL): Squirrel reads RELEASES there, and
// the .nupkg it names, both written by `npm run make`.
//
// Squirrel checks and downloads in one step, so update-available says only
// that a newer version exists; its number is known once it is downloaded.

import { EventEmitter } from "node:events";
import { app, autoUpdater } from "electron";

export class SquirrelWindowsUpdater extends EventEmitter {
  private running: Promise<{ isUpdateAvailable: boolean; updateInfo: { version: string | null } }> | null = null;
  private downloaded = false;

  constructor(feed: string) {
    super();
    autoUpdater.setFeedURL({ url: feed.replace(/\/+$/, "") });
    autoUpdater.on("error", (error) => this.emit("error", error));
    autoUpdater.on("checking-for-update", () => this.emit("checking-for-update"));
    autoUpdater.on("update-available", () => this.emit("update-available", { version: null }));
    autoUpdater.on("update-not-available", () => this.emit("update-not-available"));
    autoUpdater.on("update-downloaded", (_event, notes: string, name: string) => {
      this.downloaded = true;
      this.emit("update-downloaded", { version: name || "update", releaseNotes: notes });
    });
  }

  checkForUpdates(): Promise<{ isUpdateAvailable: boolean; updateInfo: { version: string | null } }> {
    if (this.downloaded) return Promise.resolve({ isUpdateAvailable: true, updateInfo: { version: null } });
    this.running ??= new Promise<{ isUpdateAvailable: boolean; updateInfo: { version: string | null } }>((resolve, reject) => {
      const done = (fn: () => void) => {
        autoUpdater.off("update-available", yes);
        autoUpdater.off("update-not-available", no);
        autoUpdater.off("error", failed);
        fn();
      };
      const yes = () => done(() => resolve({ isUpdateAvailable: true, updateInfo: { version: null } }));
      const no = () => done(() => resolve({ isUpdateAvailable: false, updateInfo: { version: app.getVersion() } }));
      const failed = (e: Error) => done(() => reject(e));
      autoUpdater.on("update-available", yes);
      autoUpdater.on("update-not-available", no);
      autoUpdater.on("error", failed);
      autoUpdater.checkForUpdates();
    }).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** The check already downloads. */
  async downloadUpdate(): Promise<void> {
    if (!this.downloaded) await this.checkForUpdates();
  }

  quitAndInstall(): void {
    autoUpdater.quitAndInstall();
  }
}
