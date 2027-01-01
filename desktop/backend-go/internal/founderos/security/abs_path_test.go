package security

import (
	"strings"
	"testing"
)

func TestAbsPath(t *testing.T) {
	for _, v := range []string{"/Users/x/code", "/a b/c", `C:\Users\Jo Smith\code`, `d:\code`, `C:\Program Files (x86)\x.exe`} {
		if !AbsPath(v) {
			t.Errorf("%q refused", v)
		}
	}
	for _, v := range []string{"", "/", "x/y", "/a/../b", "/a/", "/a\nb", `C:`, `C:code`, `C:\a\..\b`, `C:\a\`, `C:\a\\b`, `C:/a`, `C:\a/b`, `C:\a:stream`, `C:\a|b`, "C:\\a\nb", `\\host\share\x`, `\a`, `C:\` + strings.Repeat("a", 1024)} {
		if AbsPath(v) {
			t.Errorf("%q accepted", v)
		}
	}
	for in, want := range map[string]string{"/a/b": "b", `C:\a\b c`: "b c"} {
		if got := PathBase(in); got != want {
			t.Errorf("PathBase(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestHarnessEventWindowsPath(t *testing.T) {
	ev := func(p string) error {
		_, err := HarnessEvent(HarnessLaunch{PresetID: "claude", BinaryRealpath: p, Initiator: "owner"})
		return err
	}
	if err := ev(`C:\Users\x\AppData\Roaming\npm\node_modules\@anthropic-ai\claude-code\cli.js`); err != nil {
		t.Error(err)
	}
	for _, p := range []string{`C:\x\claude.exe -p hi`, `C:\x\$(id)`, `C:\x\a;b`, `C:\x\a&b`, `C:\x\..\y`, `/x/a\b`} {
		if ev(p) == nil {
			t.Errorf("%q accepted", p)
		}
	}
}
