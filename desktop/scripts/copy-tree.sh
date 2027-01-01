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

# run_msvc DIR COMMAND...: runs COMMAND in DIR in cmd.exe with the MSVC x64
# tools set up, and Git Bash's own folders taken off PATH so nmake never picks
# up its link.exe (Windows only). Exported variables reach it.
run_msvc() {
  local dir="$1" clean vs script rc
  shift
  vs="$("/c/Program Files (x86)/Microsoft Visual Studio/Installer/vswhere.exe" -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath | tr -d '\r')"
  [ -n "$vs" ] || { echo "Visual Studio's C++ x64 tools were not found" >&2; return 1; }
  clean="$(printf '%s' "$PATH" | tr ':' '\n' | grep -vE '^(/usr/bin|/bin|/mingw64/bin|/usr/local/bin)$|^/usr/bin/|/Git/(usr/|mingw64/)?bin$' | paste -sd: -)"
  script="$(mktemp --suffix=.cmd)"
  printf '@echo off\r\ncall "%s\\VC\\Auxiliary\\Build\\vcvars64.bat" >nul || exit /b 1\r\ncd /d "%s" || exit /b 1\r\ncall %s\r\n' \
    "$vs" "$(cygpath -w "$dir")" "$*" > "$script"
  rc=0
  PATH="$clean" /c/Windows/System32/cmd.exe //d //c "$(cygpath -w "$script")" || rc=$?
  rm -f "$script"
  return $rc
}
