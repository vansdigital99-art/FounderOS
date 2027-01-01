package main

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func frame(kind byte, body []byte) []byte {
	b := binary.BigEndian.AppendUint32(nil, uint32(len(body)+1))
	return append(append(b, kind), body...)
}

// A real shell: typed input runs, a resize is taken, the exit code comes back.
func TestShell(t *testing.T) {
	exe := filepath.Join(t.TempDir(), "fos-pty.exe")
	if out, err := exec.Command("go", "build", "-o", exe, ".").CombinedOutput(); err != nil {
		t.Fatalf("%v %s", err, out)
	}
	cmd := exec.Command(exe)
	in, _ := cmd.StdinPipe()
	out, _ := cmd.StdoutPipe()
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer time.AfterFunc(60*time.Second, func() { _ = cmd.Process.Kill() }).Stop()
	start, _ := json.Marshal(map[string]any{"argv": []string{filepath.Join(os.Getenv("SystemRoot"), "System32", "cmd.exe"), "/d"}, "env": map[string]string{"FOS_X": "fos-env-ok"}, "cwd": os.TempDir(), "cols": 100, "rows": 30})
	_, _ = in.Write(frame('s', start))
	var text bytes.Buffer
	var pid, typed bool
	for {
		var n uint32
		if err := binary.Read(out, binary.BigEndian, &n); err != nil {
			t.Fatalf("ended without an exit code: %v %q", err, text.String())
		}
		b := make([]byte, n)
		if _, err := io.ReadFull(out, b); err != nil {
			t.Fatal(err)
		}
		switch b[0] {
		case 's':
			pid = binary.BigEndian.Uint32(b[1:]) > 0
		case 'e':
			t.Fatalf("%s", b[1:])
		case 'o':
			text.Write(b[1:])
			if !typed && strings.Contains(text.String(), ">") {
				typed = true
				_, _ = in.Write(frame('r', []byte{0, 120, 0, 40}))
				_, _ = in.Write(frame('i', []byte("echo %FOS_X%-%FOS_X%& exit 7\r")))
			}
		case 'x':
			if code := binary.BigEndian.Uint32(b[1:]); code != 7 || !pid || !strings.Contains(text.String(), "fos-env-ok-fos-env-ok") {
				t.Fatalf("code %d pid %v %q", code, pid, text.String())
			}
			return
		}
	}
}
