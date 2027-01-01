//go:build !fos_hosted && windows

package terminal

// A Windows pseudoconsole (ConPTY, Windows 10 1809 and later). os/exec can't
// attach one, so the shell is started with CreateProcess, inside a job object
// that ends everything the shell started along with it.

import (
	"fmt"
	"io"
	"os"
	"os/exec"
	"sync"
	"unsafe"

	"golang.org/x/sys/windows"
)

type conPTY struct {
	in, out *os.File
	job     windows.Handle

	mu      sync.Mutex // guards console
	console windows.Handle
	once    sync.Once

	pid  uint32
	code uint32 // the program's exit code, once done is closed
	done chan struct{}
}

// Console is a program on its own pseudoconsole, for a caller outside the
// terminal service (cmd/fos-pty).
type Console struct{ *conPTY }

// StartConsole starts cmd on a pseudoconsole. A zero size is 80 by 24.
func StartConsole(cmd *exec.Cmd, cols, rows int) (*Console, error) {
	if cols <= 0 || rows <= 0 {
		cols, rows = 80, 24
	}
	p, _, err := launchPTY(cmd, cols, rows)
	if err != nil {
		return nil, err
	}
	return &Console{p.(*conPTY)}, nil
}

// PID is the program's process id.
func (c *Console) PID() int { return int(c.pid) }

// Wait returns the program's exit code once it has ended.
func (c *Console) Wait() int {
	<-c.done
	return int(int32(c.code))
}

func coord(cols, rows int) windows.Coord {
	clamp := func(n int) int16 { return int16(max(1, min(n, 32767))) }
	return windows.Coord{X: clamp(cols), Y: clamp(rows)}
}

func (p *conPTY) Read(b []byte) (int, error)  { return p.out.Read(b) }
func (p *conPTY) Write(b []byte) (int, error) { return p.in.Write(b) }

func (p *conPTY) Resize(cols, rows int) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.console == 0 {
		return os.ErrClosed
	}
	return windows.ResizePseudoConsole(p.console, coord(cols, rows))
}

// Close ends the shell and what it started. The output is read to its end
// here, since closing a pseudoconsole waits for that on Windows 10.
func (p *conPTY) Close() error {
	p.once.Do(func() {
		p.in.Close()
		_ = windows.TerminateJobObject(p.job, 1)
		go func() {
			_, _ = io.Copy(io.Discard, p.out)
			p.out.Close()
		}()
	})
	return nil
}

// reap closes the pseudoconsole when the shell ends, which is what gives the
// reader its end of file.
func (p *conPTY) reap(process windows.Handle) {
	_, _ = windows.WaitForSingleObject(process, windows.INFINITE)
	if err := windows.GetExitCodeProcess(process, &p.code); err != nil {
		p.code = 1
	}
	close(p.done)
	windows.CloseHandle(process)
	p.mu.Lock()
	console := p.console
	p.console = 0
	p.mu.Unlock()
	windows.ClosePseudoConsole(console)
	windows.CloseHandle(p.job)
}

// launchPTY starts cmd on a new pseudoconsole of the given size. The process
// belongs to the returned hostPTY, so there is no exec.Cmd to hand back.
func launchPTY(cmd *exec.Cmd, cols, rows int) (_ hostPTY, _ *exec.Cmd, err error) {
	if cmd.Err != nil {
		return nil, nil, cmd.Err
	}
	var inR, inW, outR, outW, console windows.Handle
	defer func() {
		// The pseudoconsole has its own copies of these two.
		windows.CloseHandle(inR)
		windows.CloseHandle(outW)
		if err != nil {
			if console != 0 {
				windows.CloseHandle(outR)
				outR = 0
				windows.ClosePseudoConsole(console)
			}
			windows.CloseHandle(inW)
			windows.CloseHandle(outR)
		}
	}()
	if err = windows.CreatePipe(&inR, &inW, nil, 0); err != nil {
		return nil, nil, fmt.Errorf("input pipe: %w", err)
	}
	if err = windows.CreatePipe(&outR, &outW, nil, 0); err != nil {
		return nil, nil, fmt.Errorf("output pipe: %w", err)
	}
	if err = windows.CreatePseudoConsole(coord(cols, rows), inR, outW, 0, &console); err != nil {
		return nil, nil, fmt.Errorf("pseudoconsole: %w", err)
	}

	attrs, err := windows.NewProcThreadAttributeList(1)
	if err != nil {
		return nil, nil, err
	}
	defer attrs.Delete()
	// This attribute's value is the handle itself, not a pointer to it.
	if err = attrs.Update(windows.PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, *(*unsafe.Pointer)(unsafe.Pointer(&console)), unsafe.Sizeof(console)); err != nil {
		return nil, nil, err
	}

	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return nil, nil, err
	}
	defer func() {
		if err != nil {
			windows.CloseHandle(job)
		}
	}()
	limits := windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION{}
	limits.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	if _, err = windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&limits)), uint32(unsafe.Sizeof(limits))); err != nil {
		return nil, nil, err
	}

	app, err := windows.UTF16PtrFromString(cmd.Path)
	if err != nil {
		return nil, nil, err
	}
	line, err := windows.UTF16PtrFromString(windows.ComposeCommandLine(append([]string{cmd.Path}, cmd.Args[1:]...)))
	if err != nil {
		return nil, nil, err
	}
	dir, err := windows.UTF16PtrFromString(cmd.Dir)
	if err != nil {
		return nil, nil, err
	}
	env, err := envBlock(cmd.Env)
	if err != nil {
		return nil, nil, err
	}
	si := windows.StartupInfoEx{ProcThreadAttributeList: attrs.List()}
	si.Cb = uint32(unsafe.Sizeof(si))
	// Without this the shell would take the server's own redirected handles.
	si.Flags = windows.STARTF_USESTDHANDLES
	var pi windows.ProcessInformation
	flags := uint32(windows.EXTENDED_STARTUPINFO_PRESENT | windows.CREATE_UNICODE_ENVIRONMENT | windows.CREATE_SUSPENDED)
	if err = windows.CreateProcess(app, line, nil, nil, false, flags, env, dir, &si.StartupInfo, &pi); err != nil {
		return nil, nil, fmt.Errorf("start %s: %w", cmd.Path, err)
	}
	defer windows.CloseHandle(pi.Thread)
	if err = windows.AssignProcessToJobObject(job, pi.Process); err == nil {
		_, err = windows.ResumeThread(pi.Thread)
	}
	if err != nil {
		_ = windows.TerminateProcess(pi.Process, 1)
		windows.CloseHandle(pi.Process)
		return nil, nil, err
	}

	p := &conPTY{in: os.NewFile(uintptr(inW), "conpty-in"), out: os.NewFile(uintptr(outR), "conpty-out"), job: job, console: console, pid: pi.ProcessId, done: make(chan struct{})}
	go p.reap(pi.Process)
	return p, nil, nil
}

// envBlock is a Unicode environment block: NAME=value, each ended by a zero,
// and one more zero.
func envBlock(env []string) (*uint16, error) {
	var b []uint16
	for _, e := range env {
		u, err := windows.UTF16FromString(e)
		if err != nil {
			return nil, err
		}
		b = append(b, u...)
	}
	b = append(b, 0, 0)
	return &b[0], nil
}
