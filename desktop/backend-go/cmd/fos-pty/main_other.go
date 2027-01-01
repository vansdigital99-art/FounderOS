//go:build !windows

package main

import (
	"fmt"
	"os"
)

func main() {
	fmt.Fprintln(os.Stderr, "fos-pty is for Windows; openpty does this here")
	os.Exit(1)
}
