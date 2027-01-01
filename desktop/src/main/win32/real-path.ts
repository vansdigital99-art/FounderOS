import fs from "node:fs";

/**
 * fs.realpathSync in the disk's own spelling. On Windows, case and 8.3 short
 * names (RUNNER~1) make one folder look like two, and only the native call
 * settles them. Throws when p doesn't exist, as fs.realpathSync does.
 */
export function realPath(p: string): string {
  return process.platform === "win32" ? fs.realpathSync.native(p) : fs.realpathSync(p);
}
