//go:build !windows

package watcher

import (
	"os"
	"os/exec"
	"syscall"
)

// ownGroup starts cmd as its own process group, so a cancel reaches all of it.
func ownGroup(cmd *exec.Cmd) { cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true} }

func stopGroup(pgid int) { _ = syscall.Kill(-pgid, syscall.SIGTERM) }
func killGroup(pgid int) { _ = syscall.Kill(-pgid, syscall.SIGKILL) }

func hideWindow(*exec.Cmd) {}

func resolveApp() string { return "/Applications/DaVinci Resolve/DaVinci Resolve.app" }

// pointAt makes link name release, in one step.
func pointAt(link, release string) error {
	tmp := link + ".tmp"
	_ = os.Remove(tmp)
	if err := os.Symlink(release, tmp); err != nil {
		return err
	}
	return os.Rename(tmp, link)
}

func diskFreeGB(path string) (float64, error) {
	var s syscall.Statfs_t
	if err := syscall.Statfs(path, &s); err != nil {
		return 0, err
	}
	return float64(s.Bavail) * float64(s.Bsize) / (1 << 30), nil
}
