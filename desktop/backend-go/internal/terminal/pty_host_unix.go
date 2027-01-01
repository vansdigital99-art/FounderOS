//go:build !fos_hosted && !windows

package terminal

import (
	"fmt"
	"os"
	"os/exec"

	"github.com/creack/pty"
)

type unixPTY struct{ *os.File }

func (p unixPTY) Resize(cols, rows int) error {
	return pty.Setsize(p.File, &pty.Winsize{Rows: uint16(rows), Cols: uint16(cols)})
}

// launchPTY starts cmd on a new PTY of the given size.
func launchPTY(cmd *exec.Cmd, cols, rows int) (hostPTY, *exec.Cmd, error) {
	ptmx, err := pty.Start(cmd)
	if err != nil {
		return nil, nil, err
	}
	p := unixPTY{ptmx}
	if err := p.Resize(cols, rows); err != nil {
		ptmx.Close()
		return nil, nil, fmt.Errorf("failed to set PTY size: %w", err)
	}
	return p, cmd, nil
}
