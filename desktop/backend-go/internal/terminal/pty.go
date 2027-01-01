package terminal

import (
	"fmt"
	"io"
	"syscall"
	"time"
)

// hostPTY is a shell's pseudo-terminal: a Unix PTY (pty_host_unix.go) or a
// Windows pseudoconsole (pty_host_windows.go).
type hostPTY interface {
	io.ReadWriteCloser
	Resize(cols, rows int) error
}

// closePTY closes the PTY and kills the process
func closePTY(session *Session) {
	if session.PTY != nil {
		session.PTY.Close()
	}

	if session.Cmd != nil && session.Cmd.Process != nil {
		// Send SIGTERM first
		session.Cmd.Process.Signal(syscall.SIGTERM)

		// Wait briefly for graceful shutdown
		done := make(chan error, 1)
		go func() {
			done <- session.Cmd.Wait()
		}()

		select {
		case <-done:
			// Process exited gracefully
		case <-time.After(2 * time.Second):
			// Force kill if still running
			session.Cmd.Process.Kill()
		}
	}
}

// resizePTY resizes the PTY
func resizePTY(session *Session, cols, rows int) error {
	if session.PTY == nil {
		return fmt.Errorf("PTY not initialized")
	}

	return session.PTY.Resize(cols, rows)
}

// ReadPTY reads from PTY (output from shell)
func ReadPTY(session *Session, buffer []byte) (int, error) {
	if session.PTY == nil {
		return 0, fmt.Errorf("PTY not initialized")
	}
	return session.PTY.Read(buffer)
}

// WritePTY writes to PTY (input to shell)
func WritePTY(session *Session, data []byte) (int, error) {
	if session.PTY == nil {
		return 0, fmt.Errorf("PTY not initialized")
	}
	return session.PTY.Write(data)
}
