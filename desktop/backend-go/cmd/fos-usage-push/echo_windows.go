package main

import (
	"os"

	"golang.org/x/sys/windows"
)

// hideInput turns the console's echo off and returns what turns it back on.
func hideInput(in *os.File) func() {
	h := windows.Handle(in.Fd())
	var mode uint32
	if windows.GetConsoleMode(h, &mode) != nil {
		return func() {}
	}
	_ = windows.SetConsoleMode(h, mode&^windows.ENABLE_ECHO_INPUT)
	return func() { _ = windows.SetConsoleMode(h, mode) }
}
