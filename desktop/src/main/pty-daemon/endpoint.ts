// Where the PTY daemon listens (T §3.1). On macOS and Linux it is the Unix
// socket path itself. Windows has no Unix sockets in Node, so the daemon
// listens on a named pipe and leaves a marker file (its pid) at the socket
// path, which is what the supervisor looks for.
//
// A pipe has no private folder around it, and any local user can read the
// pipe list, so its name is an HMAC of the socket path under the daemon's
// token: another user can't work it out and listen there first. The hello
// still needs the token (S §6).

import * as crypto from "node:crypto";
import * as path from "node:path";

export function daemonEndpoint(socketPath: string, token: Uint8Array, platform: string = process.platform): string {
  if (platform !== "win32") return socketPath;
  const name = crypto.createHmac("sha256", token).update(path.win32.resolve(socketPath).toLowerCase()).digest("hex").slice(0, 40);
  return `\\\\.\\pipe\\founderos-pty-${name}`;
}
