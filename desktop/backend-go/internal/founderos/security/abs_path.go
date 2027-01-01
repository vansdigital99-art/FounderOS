package security

import (
	"path"
	"regexp"
	"strings"
)

// A Windows path from its drive letter, in the disk's own spelling (Electron
// main sends the realpath). The names Windows allows never hold these.
var reWinPath = regexp.MustCompile(`^[A-Za-z]:\\[^\x00-\x1f\x7f/:*?"<>|]*$`)

// AbsPath reports whether v is an absolute, clean path of at most 1024 bytes
// on macOS, Linux or Windows. One server holds the paths of several machines,
// so the answer never depends on the system the server runs on.
func AbsPath(v string) bool {
	if len(v) < 2 || len(v) > 1024 || strings.ContainsAny(v, "\x00\r\n") {
		return false
	}
	if strings.HasPrefix(v, "/") {
		return path.Clean(v) == v
	}
	if !reWinPath.MatchString(v) {
		return false
	}
	rest := strings.ReplaceAll(v[2:], `\`, "/")
	return path.Clean(rest) == rest
}

// PathBase is the last name in an AbsPath.
func PathBase(v string) string {
	if reWinPath.MatchString(v) {
		v = strings.ReplaceAll(v[2:], `\`, "/")
	}
	return path.Base(v)
}
