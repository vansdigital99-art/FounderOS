// Package testdir is t.TempDir for folders a test's server keeps open. A
// static server holds its build folder (os.Root) for the life of the process,
// and Windows won't delete an open folder, so t.TempDir would fail the test
// at cleanup.
package testdir

import (
	"os"
	"runtime"
	"testing"
)

// New makes a folder the test removes when it can.
func New(t testing.TB) string {
	t.Helper()
	if runtime.GOOS != "windows" {
		return t.TempDir()
	}
	dir, err := os.MkdirTemp("", "fos-test-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	return dir
}
