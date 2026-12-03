package main

import (
	"os"
	"path/filepath"
	"testing"
)

// Installs into an empty folder and over an older copy, silently, and checks the payload is complete.
func TestInstall(t *testing.T) {
	files, err := readPayload()
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"ClearRX.exe", "clearrx.ico", "README-ClearRX.txt", "LICENSE",
		"make-clearrx-shortcuts.ps1", "uninstall-clearrx.bat", "clearrx-version.txt"} {
		if _, ok := files[want]; !ok {
			t.Errorf("payload is missing %s", want)
		}
	}
	dest := filepath.Join(t.TempDir(), "BandWatch", "ClearRX")
	// an older copy, with a leftover .old file from a previous update
	os.MkdirAll(dest, 0o755)
	os.WriteFile(filepath.Join(dest, "ClearRX.exe"), []byte("old"), 0o644)
	os.WriteFile(filepath.Join(dest, "ClearRX.exe.old"), []byte("older"), 0o644)
	if err := install(dest, true, true); err != nil {
		t.Fatal(err)
	}
	for name, data := range files {
		got, err := os.ReadFile(filepath.Join(dest, filepath.FromSlash(name)))
		if err != nil || len(got) != len(data) {
			t.Errorf("%s not installed correctly", name)
		}
	}
	if _, err := os.Stat(filepath.Join(dest, "ClearRX.exe.old")); !os.IsNotExist(err) {
		t.Error("stale ClearRX.exe.old left behind")
	}
}

// The user's settings (clearrx-settings.json) aren't in the payload, so an update must leave them untouched.
func TestInstallKeepsSettings(t *testing.T) {
	if _, err := readPayload(); err != nil {
		t.Skipf("no payload built: %v", err)
	}
	dest := filepath.Join(t.TempDir(), "ClearRX")
	os.MkdirAll(dest, 0o755)
	os.WriteFile(filepath.Join(dest, "ClearRX.exe"), []byte("old"), 0o644)
	settings := filepath.Join(dest, "clearrx-settings.json")
	os.WriteFile(settings, []byte(`{"preset":"Weak DX"}`), 0o644)
	if err := install(dest, true, true); err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile(settings)
	if err != nil || string(got) != `{"preset":"Weak DX"}` {
		t.Error("the install wiped or changed clearrx-settings.json")
	}
}

func TestCanWrite(t *testing.T) {
	if err := canWrite(filepath.Join(t.TempDir(), "a", "ClearRX")); err != nil {
		t.Fatal(err)
	}
	ro := t.TempDir()
	os.Chmod(ro, 0o500)
	defer os.Chmod(ro, 0o700)
	if os.Geteuid() != 0 { // root can write anywhere
		if err := canWrite(filepath.Join(ro, "ClearRX")); err == nil {
			t.Fatal("expected an error for a read-only folder")
		}
	}
}

// defaultDest should name a ClearRX folder, and the picker-path logic puts ClearRX inside a chosen folder.
func TestSuggestedDest(t *testing.T) {
	if got := suggestedDest("", "C:\\BandWatch\\ClearRX"); got != "C:\\BandWatch\\ClearRX" {
		t.Errorf("suggestedDest with no previous = %q", got)
	}
	if got := suggestedDest("D:\\ClearRX", "C:\\BandWatch\\ClearRX"); got != "D:\\ClearRX" {
		t.Errorf("suggestedDest should prefer the existing install, got %q", got)
	}
}
