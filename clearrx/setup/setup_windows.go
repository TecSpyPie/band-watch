//go:build windows

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

const (
	mbYesNo        = 0x04
	mbYesNoCancel  = 0x03
	mbIconQuestion = 0x20
	mbIconWarning  = 0x30
	mbIconError    = 0x10
	mbIconInfo     = 0x40
	mbDefButton2   = 0x100
	idYes          = 6
	idNo           = 7
	createNoWindow = 0x08000000
)

func messageBox(caption, text string, flags uintptr) int {
	user32 := syscall.NewLazyDLL("user32.dll")
	t, _ := syscall.UTF16PtrFromString(caption)
	m, _ := syscall.UTF16PtrFromString(text)
	r, _, _ := user32.NewProc("MessageBoxW").Call(0, uintptr(unsafe.Pointer(m)), uintptr(unsafe.Pointer(t)), flags)
	return int(r)
}

const (
	answerYes = iota
	answerNo
	answerCancel
)

func askInstallWhere(text string) int {
	switch messageBox(title, text, mbYesNoCancel|mbIconQuestion) {
	case idYes:
		return answerYes
	case idNo:
		return answerNo
	}
	return answerCancel
}

// pickFolder shows Windows' folder picker (drives and folders, with "Make New Folder"). "" if closed.
func pickFolder(description string) string {
	script := `Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form -Property @{TopMost = $true; ShowInTaskbar = $false}
$d = New-Object System.Windows.Forms.FolderBrowserDialog
$d.Description = $env:CRX_PICK_TEXT
$d.ShowNewFolderButton = $true
$d.RootFolder = 'MyComputer'
if ($d.ShowDialog($owner) -eq 'OK') { [Console]::Out.Write($d.SelectedPath) }`
	cmd := hidden(exec.Command("powershell", "-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-Command", script))
	cmd.Env = append(os.Environ(), "CRX_PICK_TEXT="+description)
	out, err := cmd.Output()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(out))
}

// previousLocation is where ClearRX is already installed (from Settings > Apps), or "".
func previousLocation() string {
	out, err := hidden(exec.Command("reg", "query", uninstallKey, "/v", "InstallLocation")).Output()
	if err != nil {
		return ""
	}
	for _, line := range strings.Split(string(out), "\n") {
		if i := strings.Index(line, "REG_SZ"); i >= 0 {
			p := strings.TrimSpace(line[i+len("REG_SZ"):])
			if fileExists(filepath.Join(p, "ClearRX.exe")) {
				return p
			}
		}
	}
	return ""
}

func askYesNo(caption, text string, defYes bool) bool {
	f := uintptr(mbYesNo | mbIconQuestion)
	if !defYes {
		f |= mbDefButton2
	}
	return messageBox(caption, text, f) == idYes
}

func showError(caption, text string)   { messageBox(caption, text, mbIconError) }
func showWarning(caption, text string) { messageBox(caption, text, mbIconWarning) }

func hidden(cmd *exec.Cmd) *exec.Cmd {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: createNoWindow}
	return cmd
}

func systemDrive() string {
	if d := os.Getenv("SystemDrive"); d != "" {
		return d // usually C:
	}
	return "C:"
}

func localAppData() string {
	if d := os.Getenv("LOCALAPPDATA"); d != "" {
		return d
	}
	home, _ := os.UserHomeDir()
	return filepath.Join(home, "AppData", "Local")
}

// stopClearRX closes a running ClearRX before its files are replaced: politely first (ClearRX --stop), then for sure.
func stopClearRX(dest string) {
	if exe := filepath.Join(dest, "ClearRX.exe"); fileExists(exe) {
		_ = hidden(exec.Command(exe, "--stop")).Run()
	}
	time.Sleep(500 * time.Millisecond)
	_ = hidden(exec.Command("taskkill", "/im", "ClearRX.exe", "/f")).Run()
}

func makeShortcuts(dest string) error {
	out, err := hidden(exec.Command("powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
		"-File", filepath.Join(dest, "make-clearrx-shortcuts.ps1"), "-InstallDir", dest)).CombinedOutput()
	if err != nil {
		return &cmdError{err, strings.TrimSpace(string(out))}
	}
	return nil
}

type cmdError struct {
	err error
	out string
}

func (e *cmdError) Error() string {
	if e.out != "" {
		return e.out
	}
	return e.err.Error()
}

const uninstallKey = `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\ClearRXM3vrv`

// registerUninstall lists ClearRX in Settings > Apps (for this user), with its uninstaller.
func registerUninstall(dest, version string, sizeKB int64) {
	set := func(name, typ, value string) {
		_ = hidden(exec.Command("reg", "add", uninstallKey, "/v", name, "/t", typ, "/d", value, "/f")).Run()
	}
	set("DisplayName", "REG_SZ", "ClearRX by M3VRV & King Coder")
	set("DisplayVersion", "REG_SZ", version)
	set("Publisher", "REG_SZ", "M3VRV")
	set("DisplayIcon", "REG_SZ", filepath.Join(dest, "clearrx.ico"))
	set("InstallLocation", "REG_SZ", dest)
	set("UninstallString", "REG_SZ", `"`+filepath.Join(dest, "uninstall-clearrx.bat")+`"`)
	set("URLInfoAbout", "REG_SZ", "https://github.com/TecSpyPie/band-watch")
	set("NoModify", "REG_DWORD", "1")
	set("NoRepair", "REG_DWORD", "1")
	set("EstimatedSize", "REG_DWORD", strconv.FormatInt(sizeKB, 10))
	set("InstallDate", "REG_SZ", time.Now().Format("20060102")) // shown in Settings > Apps
	if buildDate != "" {
		set("Comments", "REG_SZ", "Built "+builtText())
	}
}

func openClearRX(dest string) {
	_ = hidden(exec.Command("cmd", "/c", "start", "", filepath.Join(dest, "ClearRX.exe"))).Start()
}
