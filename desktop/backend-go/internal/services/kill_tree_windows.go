package services

import (
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
)

// killTree ends p and everything it started: npm is a batch file on Windows,
// and killing it alone leaves the app it runs holding its port.
func killTree(p *os.Process) error {
	taskkill := filepath.Join(os.Getenv("SystemRoot"), "System32", "taskkill.exe")
	if exec.Command(taskkill, "/PID", strconv.Itoa(p.Pid), "/T", "/F").Run() == nil {
		return nil
	}
	return p.Kill()
}
