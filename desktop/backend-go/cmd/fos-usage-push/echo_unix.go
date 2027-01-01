//go:build !windows

package main

import (
	"os"
	"os/exec"
)

// hideInput turns the terminal's echo off and returns what turns it back on.
func hideInput(in *os.File) func() {
	stty := func(arg string) {
		c := exec.Command("stty", arg)
		c.Stdin = in
		_ = c.Run()
	}
	stty("-echo")
	return func() { stty("echo") }
}
