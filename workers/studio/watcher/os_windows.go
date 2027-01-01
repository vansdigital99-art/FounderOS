package watcher

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"unsafe"
)

const createNoWindow = 0x08000000

// hideWindow keeps a console program from opening a window: the watcher has
// no console of its own for it to share.
func hideWindow(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: createNoWindow}
}

func ownGroup(cmd *exec.Cmd) { hideWindow(cmd) }

// stopGroup ends a job's process tree. Windows can't ask a program without a
// console to stop, so this is the same as killGroup; the job's status comes
// from the cancel, not from the program.
func stopGroup(pid int) { killGroup(pid) }

func killGroup(pid int) {
	cmd := exec.Command(system32("taskkill.exe"), "/PID", strconv.Itoa(pid), "/T", "/F")
	hideWindow(cmd)
	_ = cmd.Run()
}

func system32(name string) string {
	root := os.Getenv("SystemRoot")
	if root == "" {
		root = `C:\Windows`
	}
	return filepath.Join(root, "System32", name)
}

func resolveApp() string {
	root := os.Getenv("ProgramFiles")
	if root == "" {
		root = `C:\Program Files`
	}
	return filepath.Join(root, "Blackmagic Design", "DaVinci Resolve", "Resolve.exe")
}

// pointAt makes link name release. A junction, since a symbolic link needs
// administrator rights; the old one goes first, as a junction can't be
// renamed over another.
func pointAt(link, release string) error {
	if fi, err := os.Lstat(link); err == nil {
		if fi.Mode().IsDir() {
			return fmt.Errorf("%s is a folder, not a link to a release", link)
		}
		if err := os.Remove(link); err != nil {
			return err
		}
	}
	cmd := exec.Command(system32("cmd.exe"))
	hideWindow(cmd)
	cmd.SysProcAttr.CmdLine = fmt.Sprintf(`cmd /d /s /c "mklink /J "%s" "%s""`, link, filepath.Join(filepath.Dir(link), release))
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("linking the bundle: %w: %s", err, strings.TrimSpace(string(out)))
	}
	return nil
}

var getDiskFreeSpaceEx = syscall.NewLazyDLL("kernel32.dll").NewProc("GetDiskFreeSpaceExW")

func diskFreeGB(path string) (float64, error) {
	p, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return 0, err
	}
	var free uint64
	if r, _, err := getDiskFreeSpaceEx.Call(uintptr(unsafe.Pointer(p)), uintptr(unsafe.Pointer(&free)), 0, 0); r == 0 {
		return 0, err
	}
	return float64(free) / (1 << 30), nil
}
