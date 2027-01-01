#!/usr/bin/env bash
# Stage PostgreSQL 18 with pgvector into resources/postgres/win32-x64/ so the
# Windows app can run its own database (src/main/postgres/manager.ts): there
# is no system Postgres to rely on there. macOS and Linux builds keep using
# the Postgres named by DATABASE_URL, so this does nothing on them.
#
# The server comes from the EDB Windows binaries; the archive is checked
# against the SHA-256 below. pgvector is compiled against it with MSVC from
# the pinned commit.
set -euo pipefail

DESKTOP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=copy-tree.sh
. "$DESKTOP_DIR/scripts/copy-tree.sh"

case "$(uname -s)" in
  MINGW* | MSYS* | CYGWIN*) ;;
  *) echo "PostgreSQL is bundled on Windows only; nothing to stage here"; exit 0 ;;
esac

PG_VERSION="18.7-1"
# postgres.exe of 18.7, as Maven Central's embedded-postgres-binaries 18.7.0
# (a repackage of the same build) carries it.
PG_EXE_SHA256="4e67c961ac182a36c44a18fefcb5548d1ad5b40b252abb9cfa1259112d7faf75"
PGVECTOR_TAG="v0.8.7"
PGVECTOR_COMMIT="f37c13f68b57d2c3472b2214fbcff699d6d34876"

CACHE="$DESKTOP_DIR/.cache/postgres"
DEST="$DESKTOP_DIR/resources/postgres/win32-x64"
ZIP="$CACHE/postgresql-${PG_VERSION}-windows-x64-binaries.zip"
mkdir -p "$CACHE"

if [ ! -f "$ZIP" ]; then
  echo "Downloading PostgreSQL $PG_VERSION"
  curl -fsSL --proto '=https' --tlsv1.2 --retry 3 -o "$ZIP.part" \
    "https://get.enterprisedb.com/postgresql/$(basename "$ZIP")"
  mv "$ZIP.part" "$ZIP"
fi
rm -rf "$CACHE/pgsql" "$CACHE/pgvector"
unzip_to "$ZIP" "$CACHE" pgsql/bin pgsql/lib pgsql/share pgsql/include 'pgsql/*license*'
GOT="$(sha256_of "$CACHE/pgsql/bin/postgres.exe")"
if [ "$GOT" != "$PG_EXE_SHA256" ]; then
  echo "ERROR: postgres.exe has SHA-256 $GOT, expected $PG_EXE_SHA256; refusing it" >&2
  rm -f "$ZIP"
  exit 1
fi
echo "PostgreSQL archive sha256 $(sha256_of "$ZIP")"

echo "Building pgvector $PGVECTOR_TAG"
git -c advice.detachedHead=false clone -q --depth 1 --branch "$PGVECTOR_TAG" https://github.com/pgvector/pgvector "$CACHE/pgvector"
[ "$(git -C "$CACHE/pgvector" rev-parse HEAD)" = "$PGVECTOR_COMMIT" ] || { echo "ERROR: $PGVECTOR_TAG is not the pinned commit" >&2; exit 1; }
PGROOT="$(cygpath -w "$CACHE/pgsql")"
export PGROOT
run_msvc "$CACHE/pgvector" nmake /NOLOGO /F Makefile.win
run_msvc "$CACHE/pgvector" nmake /NOLOGO /F Makefile.win install

echo "Staging PostgreSQL -> $DEST"
rm -rf "$DEST"
mkdir -p "$DEST"
# The server, its tools and every extension; not pgAdmin's and StackBuilder's
# wxWidgets DLLs, import libraries or headers.
copy_tree "$CACHE/pgsql" "$DEST" \
  --exclude='include/' --exclude='*.lib' --exclude='wx*.dll' --exclude='stackbuilder.exe' --exclude='*.pdb' --exclude='pgxs/'
copy_vcruntime "$DEST/bin"
cp "$CACHE/pgvector/LICENSE" "$DEST/pgvector.LICENSE"
"$DEST/bin/postgres.exe" --version
[ -f "$DEST/lib/vector.dll" ] && [ -f "$DEST/share/extension/vector.control" ] || { echo "ERROR: pgvector is missing" >&2; exit 1; }
echo "Staged $(du -sh "$DEST" | awk '{print $1}')"
