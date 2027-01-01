#!/usr/bin/env bash
# Build the engine's RocksDB library for Windows and put it where the release
# picks it up. The Hex package compiles it from rebar hooks matched on
# "win32", a name OTP 28 no longer reports, so on Windows they are skipped
# without a word and the engine dies at boot. Does nothing elsewhere.
#
# Needs the engine's dependencies fetched and compiled (mix deps.compile).
# The finished library is kept in desktop/.cache/rocksdb.
set -euo pipefail

DESKTOP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
ENGINE_DIR="$(cd "$DESKTOP_DIR/../optimal-engine" && pwd)"
# shellcheck source=copy-tree.sh
. "$DESKTOP_DIR/scripts/copy-tree.sh"
case "$(uname -s)" in MINGW* | MSYS* | CYGWIN*) ;; *) exit 0 ;; esac

DEP="$ENGINE_DIR/deps/rocksdb"
VERSION="$(sed -n 's/.*{vsn, *"\([^"]*\)".*/\1/p' "$DEP/src/rocksdb.app.src")"
[ -n "$VERSION" ] || { echo "ERROR: no RocksDB dependency in $DEP" >&2; exit 1; }
# The same version from its repository: the Hex package leaves out what
# LZ4's bundled build needs. Update both with mix.lock.
SOURCE_VERSION="3.1.1"
SOURCE_COMMIT="1b96c244ca5baa2086af3803d2e0fb3cfbd523c1"
[ "$VERSION" = "$SOURCE_VERSION" ] || { echo "ERROR: the engine uses RocksDB package $VERSION; pin that version's commit here" >&2; exit 1; }
OUT="$DESKTOP_DIR/.cache/rocksdb/$VERSION/liberocksdb.dll"

if [ ! -f "$OUT" ]; then
  # A short path: RocksDB's own build nests past Windows' 260 characters.
  WORK="$(mktemp -d /c/erdb.XXXXXX)"
  trap 'rm -rf "$WORK"' EXIT
  git -c advice.detachedHead=false -c core.longpaths=true -c core.autocrlf=false clone -q --depth 1 \
    --branch "$SOURCE_VERSION" https://github.com/EnkiMultimedia/erlang-rocksdb "$WORK/s"
  [ "$(git -C "$WORK/s" rev-parse HEAD)" = "$SOURCE_COMMIT" ] || { echo "ERROR: $SOURCE_VERSION is not the pinned commit" >&2; exit 1; }
  # Snappy's release flags are replaced by this one, which drops the DLL
  # runtime and the optimizer everything it links with is built with.
  sed -i 's|SNAPPY_RTTI_FLAG "/GR"|SNAPPY_RTTI_FLAG "/MD /O2 /DNDEBUG /GR"|' "$WORK/s/c_src/CMake/build-snappy.cmake"
  grep -q '/MD /O2' "$WORK/s/c_src/CMake/build-snappy.cmake" || { echo "ERROR: Snappy's flags were not found" >&2; exit 1; }
  mkdir -p "$WORK/b"
  # The C++20 probe passes GCC's flag, which MSVC doesn't know; the standard
  # itself is set by CMAKE_CXX_STANDARD. zstd is off: its MSVC library has a
  # name this build doesn't look for, and the engine opens its store with
  # RocksDB's default, Snappy. OpenSSL goes in statically.
  run_msvc "$WORK/b" cmake -A x64 -DCOMPILER_SUPPORTS_CXX20=ON \
    -DWITH_BUNDLE_LZ4=ON -DWITH_BUNDLE_SNAPPY=ON -DWITH_ZSTD=OFF \
    -DOPENSSL_USE_STATIC_LIBS=TRUE -DCMAKE_POLICY_VERSION_MINIMUM=3.5 '..\s\c_src'
  # The binding first: a minute, where RocksDB takes half an hour.
  run_msvc "$WORK/b" cmake --build . --config Release --target croaring lz4 snappy -- -m -v:m
  run_msvc "$WORK/b" msbuild erocksdb.vcxproj -nologo -v:m -m -p:Configuration=Release -p:Platform=x64 -p:BuildProjectReferences=false -t:ClCompile
  run_msvc "$WORK/b" cmake --build . --config Release --target erocksdb -- -m -v:m
  BUILT="$(find "$WORK/s/priv" "$WORK/b" -name liberocksdb.dll 2>/dev/null | head -1)"
  [ -n "$BUILT" ] || { echo "ERROR: the build made no liberocksdb.dll" >&2; exit 1; }
  mkdir -p "$(dirname "$OUT")"
  cp "$BUILT" "$OUT"
fi

# `mix release` copies _build's priv, a link to the package's or a copy of it.
for priv in "$DEP/priv" "$ENGINE_DIR/_build/prod/lib/rocksdb/priv"; do
  mkdir -p "$priv"
  cmp -s "$OUT" "$priv/liberocksdb.dll" || cp "$OUT" "$priv/liberocksdb.dll"
done
echo "RocksDB library $VERSION: $(du -h "$OUT" | awk '{print $1}')"
