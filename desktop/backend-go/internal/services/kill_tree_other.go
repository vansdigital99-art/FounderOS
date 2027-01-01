//go:build !windows

package services

import "os"

func killTree(p *os.Process) error { return p.Kill() }
