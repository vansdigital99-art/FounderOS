package handlers

import (
	"unsafe"

	"golang.org/x/sys/windows"
)

var globalMemoryStatusEx = windows.NewLazySystemDLL("kernel32.dll").NewProc("GlobalMemoryStatusEx")

// windowsMemoryGB is the computer's memory and how much of it is free, in GB.
func windowsMemoryGB() (total, available int64) {
	var m struct {
		length, load                                                            uint32
		totalPhys, availPhys, totalPage, availPage, totalVirt, availVirt, extra uint64
	}
	m.length = uint32(unsafe.Sizeof(m))
	if r, _, _ := globalMemoryStatusEx.Call(uintptr(unsafe.Pointer(&m))); r == 0 {
		return 0, 0
	}
	const gb = 1 << 30
	return int64(m.totalPhys / gb), int64(m.availPhys / gb)
}
