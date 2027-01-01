//go:build !fos_hosted && windows

package terminal

import (
	"strings"
	"testing"
	"time"
)

// A real shell on a real pseudoconsole: it runs what is typed, keeps the
// server's secrets out, takes a new size, and ends when closed.
func TestConPTYShell(t *testing.T) {
	t.Setenv("DATABASE_URL", "postgres://secret-value")
	for _, shell := range []string{"cmd", "powershell"} {
		t.Run(shell, func(t *testing.T) {
			s := &Session{ID: "t", Shell: shell, Cols: 100, Rows: 30, WorkingDir: t.TempDir()}
			if err := startPTY(s); err != nil {
				t.Fatal(err)
			}
			out := make(chan string, 1000)
			go func() {
				defer close(out)
				b := make([]byte, 4096)
				for {
					n, err := ReadPTY(s, b)
					if n > 0 {
						out <- string(b[:n])
					}
					if err != nil {
						return
					}
				}
			}()
			line := "echo fos-%DATABASE_URL%-%CD:~0,0%done\r"
			if shell == "powershell" {
				line = "echo \"fos-$env:DATABASE_URL-done\"\r"
			}
			if _, err := WritePTY(s, []byte(line)); err != nil {
				t.Fatal(err)
			}
			want := map[string]string{"cmd": "fos-%DATABASE_URL%-done", "powershell": "fos--done"}[shell]
			var seen strings.Builder
			deadline := time.After(60 * time.Second)
			for !strings.Contains(seen.String(), want) {
				select {
				case chunk, ok := <-out:
					if !ok {
						t.Fatalf("shell ended early: %q", seen.String())
					}
					seen.WriteString(chunk)
				case <-deadline:
					t.Fatalf("no %q in %q", want, seen.String())
				}
			}
			if strings.Contains(seen.String(), "secret-value") {
				t.Fatal("the server's secret reached the shell")
			}
			if err := resizePTY(s, 120, 40); err != nil {
				t.Fatal(err)
			}
			closePTY(s)
			for {
				select {
				case _, ok := <-out:
					if !ok {
						return
					}
				case <-time.After(20 * time.Second):
					t.Fatal("the reader did not end after closing")
				}
			}
		})
	}
}
