// fos-ps reads what the desktop app needs of Windows and Node has no call for.
//
//	fos-ps               every process as "pid ppid name", one per line: what
//	                     the app reads from ps on a Mac
//	                     (desktop/src/main/win32/process-table.ts)
//	fos-ps check PATH... for each path "ok", "not_owner" or "writable", one per
//	                     line: the owner and mode checks of S-H-07 on a file
//	                     system that has ACLs in place of them
//	                     (desktop/src/main/security/binary-resolve.ts)
package main

import (
	"bufio"
	"fmt"
	"os"
	"unsafe"

	"golang.org/x/sys/windows"
)

func main() {
	if len(os.Args) > 2 && os.Args[1] == "check" {
		for _, p := range os.Args[2:] {
			fmt.Println(check(p))
		}
		return
	}
	if err := processes(); err != nil {
		fmt.Fprintln(os.Stderr, "fos-ps:", err)
		os.Exit(1)
	}
}

func processes() error {
	snap, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(snap)
	out := bufio.NewWriter(os.Stdout)
	defer out.Flush()
	var e windows.ProcessEntry32
	e.Size = uint32(unsafe.Sizeof(e))
	for err = windows.Process32First(snap, &e); err == nil; err = windows.Process32Next(snap, &e) {
		fmt.Fprintf(out, "%d %d %s\n", e.ProcessID, e.ParentProcessID, windows.UTF16ToString(e.ExeFile[:]))
	}
	return nil
}

// TrustedInstaller owns what Windows itself installs. It has no well-known
// SID constant.
const trustedInstaller = "S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464"

// A right that changes the file, its children, its ACL or its owner.
const writeRights = windows.FILE_WRITE_DATA | windows.FILE_APPEND_DATA | windows.FILE_WRITE_EA |
	windows.DELETE | windows.WRITE_DAC | windows.WRITE_OWNER | windows.GENERIC_WRITE | windows.GENERIC_ALL | fileDeleteChild

const fileDeleteChild = 0x40

func trusted(sid *windows.SID) bool {
	if sid.IsWellKnown(windows.WinLocalSystemSid) || sid.IsWellKnown(windows.WinBuiltinAdministratorsSid) || sid.String() == trustedInstaller {
		return true
	}
	u, err := windows.GetCurrentProcessToken().GetTokenUser()
	return err == nil && sid.Equals(u.User.Sid)
}

// check answers "ok" only when the path is owned by this user, SYSTEM,
// Administrators or TrustedInstaller, and nobody else may write to it.
// Anything it can't read is a refusal.
func check(path string) string {
	sd, err := windows.GetNamedSecurityInfo(path, windows.SE_FILE_OBJECT, windows.OWNER_SECURITY_INFORMATION|windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		return "not_owner"
	}
	owner, _, err := sd.Owner()
	if err != nil || owner == nil || !trusted(owner) {
		return "not_owner"
	}
	acl, _, err := sd.DACL()
	if err != nil || acl == nil { // no DACL: everyone may do everything
		return "writable"
	}
	for i := uint32(0); i < uint32(acl.AceCount); i++ {
		var ace *windows.ACCESS_ALLOWED_ACE
		if windows.GetAce(acl, i, &ace) != nil {
			return "writable"
		}
		if ace.Header.AceType != windows.ACCESS_ALLOWED_ACE_TYPE || ace.Header.AceFlags&windows.INHERIT_ONLY_ACE != 0 {
			continue
		}
		sid := (*windows.SID)(unsafe.Pointer(&ace.SidStart))
		if uint32(ace.Mask)&uint32(writeRights) != 0 && !trusted(sid) && !sid.IsWellKnown(windows.WinCreatorOwnerSid) {
			return "writable"
		}
	}
	return "ok"
}
