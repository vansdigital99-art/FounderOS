//go:build !windows

package main

import (
	"fmt"
	"os"
)

func main() {
	fmt.Fprintln(os.Stderr, "fos-ps is for Windows; use ps here")
	os.Exit(1)
}
