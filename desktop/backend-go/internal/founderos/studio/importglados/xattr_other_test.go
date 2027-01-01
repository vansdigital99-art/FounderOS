//go:build !darwin && !linux

package importglados_test

import "errors"

func setDriveXattr(string, string) error { return errors.New("no extended attributes here") }

func driveXattr(string) string { return "" }
