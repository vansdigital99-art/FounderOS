// fos-pty runs one program on a Windows pseudoconsole for a caller that has
// only pipes: Canopy's sessions (services/canopy/backend/lib/canopy/sessions/
// windows_pty.ex), where erlexec does this on a Mac.
//
// Frames both ways are a 4-byte big-endian length, a kind byte and a body:
//
//	in   s  {"argv":[...],"env":{...},"cwd":"","cols":80,"rows":24}, once, first
//	     i  bytes typed
//	     r  cols and rows, 2 bytes each
//	out  s  the program's pid, 4 bytes
//	     e  why it didn't start
//	     o  output bytes
//	     x  the exit code, 4 bytes, last
//
// When its input closes, the program and everything it started end.
package main

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"strings"
	"sync"

	"github.com/rhl/businessos-backend/internal/terminal"
)

const maxFrame = 64 << 20

var outMu sync.Mutex

func put(kind byte, body []byte) {
	outMu.Lock()
	defer outMu.Unlock()
	b := make([]byte, 5, 5+len(body))
	binary.BigEndian.PutUint32(b, uint32(len(body)+1))
	b[4] = kind
	if _, err := os.Stdout.Write(append(b, body...)); err != nil {
		os.Exit(1)
	}
}

func put32(kind byte, v uint32) { put(kind, binary.BigEndian.AppendUint32(nil, v)) }

func get() (byte, []byte, error) {
	var n uint32
	if err := binary.Read(os.Stdin, binary.BigEndian, &n); err != nil {
		return 0, nil, err
	}
	if n == 0 || n > maxFrame {
		return 0, nil, errors.New("bad frame")
	}
	b := make([]byte, n)
	if _, err := io.ReadFull(os.Stdin, b); err != nil {
		return 0, nil, err
	}
	return b[0], b[1:], nil
}

func fail(err error) {
	put('e', []byte(err.Error()))
	os.Exit(1)
}

// environ is this process's environment with over's names replaced; Windows
// names don't differ by case.
func environ(over map[string]string) []string {
	var env []string
	for _, kv := range os.Environ() {
		k, _, _ := strings.Cut(kv, "=")
		kept := true
		for o := range over {
			if strings.EqualFold(o, k) {
				kept = false
				break
			}
		}
		if kept {
			env = append(env, kv)
		}
	}
	for k, v := range over {
		env = append(env, k+"="+v)
	}
	return env
}

func main() {
	kind, body, err := get()
	if err != nil {
		os.Exit(1)
	}
	var s struct {
		Argv []string          `json:"argv"`
		Env  map[string]string `json:"env"`
		Cwd  string            `json:"cwd"`
		Cols int               `json:"cols"`
		Rows int               `json:"rows"`
	}
	if kind != 's' || json.Unmarshal(body, &s) != nil || len(s.Argv) == 0 {
		fail(errors.New("the first frame names the program to run"))
	}
	if l := strings.ToLower(s.Argv[0]); strings.HasSuffix(l, ".cmd") || strings.HasSuffix(l, ".bat") {
		// cmd.exe would read the arguments a second time.
		fail(errors.New("a batch file can't be started here"))
	}
	cmd := exec.Command(s.Argv[0], s.Argv[1:]...)
	cmd.Env = environ(s.Env)
	cmd.Dir = s.Cwd
	if cmd.Dir == "" {
		if cmd.Dir, err = os.Getwd(); err != nil {
			fail(err)
		}
	}
	c, err := terminal.StartConsole(cmd, s.Cols, s.Rows)
	if err != nil {
		fail(err)
	}
	put32('s', uint32(c.PID()))
	go func() {
		for {
			kind, body, err := get()
			if err != nil {
				c.Close()
				os.Exit(0)
			}
			switch kind {
			case 'i':
				_, _ = c.Write(body)
			case 'r':
				if len(body) == 4 {
					_ = c.Resize(int(binary.BigEndian.Uint16(body)), int(binary.BigEndian.Uint16(body[2:])))
				}
			}
		}
	}()
	buf := make([]byte, 32<<10)
	for {
		n, err := c.Read(buf)
		if n > 0 {
			put('o', buf[:n])
		}
		if err != nil {
			break
		}
	}
	put32('x', uint32(c.Wait()))
}
