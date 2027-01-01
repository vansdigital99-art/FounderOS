#!/usr/bin/env bash
# Stage the PTY daemon (T §3.1, CR51) into resources/pty-daemon/<platform>-<arch>/
# so electron-forge packages it (forge.config.ts adds resources/pty-daemon when
# it exists):
#
#   pty-daemon.cjs            the daemon bundle (vite.pty-daemon.config.ts)
#   node                      the pinned Node 22 LTS runtime, checked against
#                             the SHA-256 below before it is used
#   node_modules/node-pty/    node-pty for that runtime (N-API, so the same
#                             build Electron loads)
#
# Usage: scripts/stage-pty-daemon.sh [arm64|x64]   (defaults to the host arch)
#
# The bundle is built to .vite/pty-daemon/ first and copied, so the SHA-256
# vite.main.config.ts compiles into main is this file's. The packaged app runs
# the daemon only on this runtime, never Electron as node (the RunAsNode fuse
# stays off). The node binary is signed with the app by forge's osxSign.
set -euo pipefail

DESKTOP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=copy-tree.sh
. "$DESKTOP_DIR/scripts/copy-tree.sh"
NODE_VERSION="22.24.0"
# From https://nodejs.org/dist/v22.24.0/SHASUMS256.txt (fetched 2026-12-11).
sha_for() {
  case "$1" in
    darwin-arm64) echo "3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b" ;;
    darwin-x64) echo "c31d8e8e0312aa534472f9bbc08745cc00df11ec32038a29a52c34a486478741" ;;
    linux-arm64) echo "c43161714546e5d65752727747aa2cec49248b03429bc26d406a8c1b097cee85" ;;
    linux-x64) echo "041b90ba23e6cdf953295aa9eb437e4eba1e161eb492d52b63c1860ae428a463" ;;
    win32-x64) echo "4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366" ;;
    *) echo "" ;;
  esac
}

ARCH="${1:-}"
if [ -z "$ARCH" ]; then
  case "$(uname -m)" in
    arm64 | aarch64) ARCH="arm64" ;;
    x86_64) ARCH="x64" ;;
    *) echo "unknown arch $(uname -m)"; exit 1 ;;
  esac
fi
case "$(uname -s)" in
  Darwin) PLATFORM="darwin" ;;
  Linux) PLATFORM="linux" ;;
  MINGW* | MSYS* | CYGWIN*) PLATFORM="win32" ;;
  *) echo "The PTY daemon is staged for macOS, Linux and Windows only"; exit 1 ;;
esac
TARGET="${PLATFORM}-${ARCH}"
EXPECTED="$(sha_for "$TARGET")"
[ -n "$EXPECTED" ] || { echo "No pinned Node runtime for $TARGET"; exit 1; }
DEST="$DESKTOP_DIR/resources/pty-daemon/$TARGET"
CACHE="$DESKTOP_DIR/.cache/pty-daemon-node"
NODE_BIN="node"
TARBALL="node-v${NODE_VERSION}-${TARGET}.tar.gz"
if [ "$PLATFORM" = "win32" ]; then
  NODE_BIN="node.exe"
  TARBALL="node-v${NODE_VERSION}-win-${ARCH}.zip"
fi

[ "$PLATFORM" != "win32" ] || (cd "$DESKTOP_DIR" && node scripts/patch-node-pty.mjs --build)

echo "Building the daemon bundle"
(cd "$DESKTOP_DIR" && npx vite build -c vite.pty-daemon.config.ts --logLevel warn)

mkdir -p "$CACHE"
if [ ! -f "$CACHE/$TARBALL" ]; then
  echo "Downloading Node $NODE_VERSION ($TARGET)"
  curl -fsSL --proto '=https' --tlsv1.2 -o "$CACHE/$TARBALL.part" "https://nodejs.org/dist/v${NODE_VERSION}/${TARBALL}"
  mv "$CACHE/$TARBALL.part" "$CACHE/$TARBALL"
fi
GOT="$(sha256_of "$CACHE/$TARBALL")"
if [ "$GOT" != "$EXPECTED" ]; then
  echo "ERROR: $TARBALL has SHA-256 $GOT, expected $EXPECTED; refusing it"
  rm -f "$CACHE/$TARBALL"
  exit 1
fi

echo "Staging the PTY daemon -> $DEST"
rm -rf "$DEST"
mkdir -p "$DEST/node_modules"
if [ "$PLATFORM" = "win32" ]; then
  unzip_to "$CACHE/$TARBALL" "$DEST" --strip-components=1 "${TARBALL%.zip}/node.exe" "${TARBALL%.zip}/LICENSE"
  mv "$DEST/LICENSE" "$DEST/node.LICENSE"
else
  tar -xzf "$CACHE/$TARBALL" -C "$DEST" --strip-components=2 "node-v${NODE_VERSION}-${TARGET}/bin/node"
  # Node's licence (MIT, and its bundled components' terms) ships beside it.
  tar -xzf "$CACHE/$TARBALL" -O "node-v${NODE_VERSION}-${TARGET}/LICENSE" > "$DEST/node.LICENSE"
fi
chmod 755 "$DEST/$NODE_BIN"
cp "$DESKTOP_DIR/.vite/pty-daemon/pty-daemon.cjs" "$DEST/pty-daemon.cjs"
mkdir -p "$DEST/node_modules/node-pty"
copy_tree "$DESKTOP_DIR/node_modules/node-pty" "$DEST/node_modules/node-pty" \
  --exclude='deps/' --exclude='src/' --exclude='*.md' --exclude='test/' --exclude='*.pdb'

# The staged runtime loads the staged node-pty and runs a real PTY.
(cd "$DEST" && "./$NODE_BIN" -e "
  const pty = require('./node_modules/node-pty');
  const win = process.platform === 'win32';
  const p = win
    ? pty.spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'echo staged-ok'], { cols: 80, rows: 24 })
    : pty.spawn('/bin/sh', ['-c', 'echo staged-ok'], { cols: 80, rows: 24 });
  let out = '';
  p.onData((d) => (out += d));
  p.onExit(() => setTimeout(() => { if (!out.includes('staged-ok')) { console.error('node-pty did not run'); process.exit(1); } console.log('node ' + process.version + ' runs node-pty'); process.exit(0); }, win ? 500 : 0));
")
SUM="$(sha256_of "$DEST/pty-daemon.cjs")"
echo "Staged the PTY daemon ($TARGET): node $NODE_VERSION, bundle sha256 $SUM"
