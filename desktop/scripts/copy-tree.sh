# Sourced by the stage scripts. copy_tree SRC DEST [--exclude=PATTERN ...]
# copies SRC's contents into DEST: rsync where there is one, else tar (Git
# Bash on Windows has no rsync). A trailing / on a pattern names a folder.
copy_tree() {
  local src="$1" dest="$2" x
  shift 2
  if command -v rsync >/dev/null 2>&1; then
    rsync -a "$@" "$src"/ "$dest"/
    return
  fi
  local opts=()
  for x in "$@"; do opts+=("${x%/}"); done
  (cd "$src" && tar -cf - "${opts[@]}" .) | (cd "$dest" && tar -xf -)
}

# sha256_of FILE: its SHA-256 in hex.
sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum <"$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

# unzip_to ZIP DEST PATH...: extracts PATHs (files or folders) from ZIP on
# Windows, with the tar.exe that ships with it (bsdtar reads zip files; Git
# Bash has no unzip).
unzip_to() {
  local zip="$1" dest="$2"
  shift 2
  /c/Windows/System32/tar.exe -xf "$(cygpath -w "$zip")" -C "$(cygpath -w "$dest")" "$@"
}

# run_msvc DIR COMMAND...: runs COMMAND in DIR in cmd.exe with the MSVC x64
# tools set up, and Git Bash's own folders moved to the end of PATH so its
# link.exe is never the one found, while `git submodule` still finds sh
# (Windows only). Exported variables reach it.
run_msvc() {
  local dir="$1" clean vs script rc
  shift
  vs="$("/c/Program Files (x86)/Microsoft Visual Studio/Installer/vswhere.exe" -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath | tr -d '\r')"
  [ -n "$vs" ] || { echo "Visual Studio's C++ x64 tools were not found" >&2; return 1; }
  clean="$(printf '%s' "$PATH" | tr ':' '\n' | grep -vE '^(/usr/bin|/bin|/mingw64/bin|/usr/local/bin)$|^/usr/bin/|/Git/(usr/|mingw64/)?bin$' | paste -sd: -):/mingw64/bin:/usr/bin"
  script="$(mktemp --suffix=.cmd)"
  printf '@echo off\r\ncall "%s\\VC\\Auxiliary\\Build\\vcvars64.bat" >nul || exit /b 1\r\ncd /d "%s" || exit /b 1\r\ncall %s\r\n' \
    "$vs" "$(cygpath -w "$dir")" "$*" > "$script"
  rc=0
  PATH="$clean" /c/Windows/System32/cmd.exe //d //c "$(cygpath -w "$script")" || rc=$?
  rm -f "$script"
  return $rc
}

# copy_vcruntime DIR: puts Microsoft's C++ runtime beside the programs in DIR
# (Windows only). A PC without the Visual C++ Redistributable can't start them
# otherwise, and installing that needs an administrator.
copy_vcruntime() {
  local vs crt dll
  vs="$("/c/Program Files (x86)/Microsoft Visual Studio/Installer/vswhere.exe" -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath | tr -d '\r')"
  crt="$(find "$(cygpath -u "$vs")/VC/Redist/MSVC" -type d -path '*/x64/Microsoft.VC*.CRT' ! -path '*onecore*' ! -path '*debug*' 2>/dev/null | sort -V | tail -1)"
  [ -n "$crt" ] || { echo "Visual Studio's C++ runtime was not found" >&2; return 1; }
  # RocksDB also needs msvcp140_atomic_wait.dll.
  for dll in vcruntime140.dll vcruntime140_1.dll msvcp140.dll msvcp140_1.dll msvcp140_2.dll msvcp140_atomic_wait.dll; do
    [ -f "$1/$dll" ] || cp "$crt/$dll" "$1/$dll" || return 1
  done
}
