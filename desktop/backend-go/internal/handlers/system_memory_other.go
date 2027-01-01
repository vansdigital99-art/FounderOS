//go:build !windows

package handlers

func windowsMemoryGB() (total, available int64) { return 0, 0 }
