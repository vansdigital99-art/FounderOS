//go:build darwin || linux

package importglados_test

import (
	"golang.org/x/sys/unix"

	"github.com/rhl/businessos-backend/internal/founderos/studio/importglados"
)

func setDriveXattr(p, id string) error {
	return unix.Setxattr(p, importglados.DriveIDAttr, []byte(id), 0)
}

func driveXattr(p string) string {
	buf := make([]byte, 256)
	n, _ := unix.Getxattr(p, importglados.DriveIDAttr, buf)
	if n <= 0 {
		return ""
	}
	return string(buf[:n])
}
