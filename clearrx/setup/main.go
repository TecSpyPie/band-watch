// ClearRX by M3VRV & King Coder: Windows installer. ClearRX-Setup.exe carries ClearRX inside it
// (payload.zip) and installs it for the current user, without administrator rights:
//   - copies ClearRX to C:\BandWatch\ClearRX (or a drive or folder you choose), stopping a running copy first
//   - adds desktop and Start menu shortcuts
//   - lists it in Settings > Apps, so it can be removed from there
//
// Your settings (clearrx-settings.json) aren't in the payload, so they're kept on update. ClearRX is a
// receive-only radio audio processor: the installer installs it and nothing else.
//
// "ClearRX-Setup.exe /S" installs with the usual answers and no questions.
package main

import (
	"archive/zip"
	"bytes"
	_ "embed"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
)

//go:embed payload.zip
var payload []byte

var version = "dev"
var buildDate = "" // set at build time (UTC, RFC 3339)

var title = "ClearRX by M3VRV & King Coder - Setup"

// builtText is the build date for people: "16 Nov 2026, 20:50 UTC".
func builtText() string {
	t, err := time.Parse(time.RFC3339, buildDate)
	if err != nil {
		return buildDate
	}
	return t.UTC().Format("2 Jan 2006, 15:04 UTC")
}

// versionText is the version with its build date, for the installer's questions.
func versionText() string {
	if buildDate == "" {
		return version
	}
	return version + " (built " + builtText() + ")"
}

func main() {
	silent := flag.Bool("S", false, "install with the usual answers, no questions")
	dest := flag.String("dest", "", "install folder (default C:\\BandWatch\\ClearRX)")
	flag.Parse()
	for _, a := range os.Args[1:] {
		if strings.EqualFold(a, "/S") || strings.EqualFold(a, "/silent") {
			*silent = true
		}
	}
	chosen := *dest != ""
	update := false
	if !chosen {
		*dest = suggestedDest(previousLocation(), defaultDest())
		update = fileExists(filepath.Join(*dest, "ClearRX.exe"))
	}
	if update && !*silent {
		// An update: one question, then it goes over the old copy in the same folder.
		old := installedVersion(*dest)
		q := fmt.Sprintf("Update ClearRX in %s\n\nfrom %s to %s?\n\nYes: update it (your settings are kept)\nNo: install somewhere else\nCancel: don't install", *dest, old, versionText())
		switch askInstallWhere(q) {
		case answerYes:
			chosen = true
		case answerCancel:
			return
		}
	}
	if err := install(*dest, *silent, chosen); err != nil {
		if errors.Is(err, errCancelled) {
			return
		}
		showError(title, "ClearRX couldn't be installed:\n\n"+err.Error())
		os.Exit(1)
	}
}

var errCancelled = errors.New("cancelled")

func install(dest string, silent, chosen bool) error {
	if !silent && !chosen {
		d, err := chooseDest(dest)
		if err != nil {
			return err
		}
		dest = d
	}
	if err := canWrite(dest); err != nil {
		return err
	}
	files, err := readPayload()
	if err != nil {
		return fmt.Errorf("the installer is damaged (%v). Download it again", err)
	}

	// Close a running ClearRX so its exe can be replaced. clearrx-settings.json isn't in the payload, so it stays.
	stopClearRX(dest)
	_ = os.Remove(filepath.Join(dest, "ClearRX.exe.old"))

	if err := os.MkdirAll(dest, 0o755); err != nil {
		return fmt.Errorf("couldn't create %s: %v", dest, err)
	}
	if err := writeFiles(dest, files); err != nil {
		return err
	}

	if err := makeShortcuts(dest); err != nil {
		showWarning(title, "ClearRX is installed, but the shortcuts couldn't be made:\n"+err.Error()+"\n\nYou can start it from "+filepath.Join(dest, "ClearRX.exe"))
	}
	registerUninstall(dest, version, dirSizeKB(dest))

	done := "ClearRX by M3VRV & King Coder is installed.\n\nUse the \"ClearRX by M3VRV\" shortcut on your desktop or in the Start menu. ClearRX updates itself with the Update button on its toolbar."
	if silent || askYesNo(title, done+"\n\nOpen ClearRX now?", true) {
		openClearRX(dest)
	}
	return nil
}

// chooseDest asks where to install: the suggested folder, or any drive or folder the user picks.
func chooseDest(suggested string) (string, error) {
	dest := suggested
	for {
		switch askInstallWhere(fmt.Sprintf("Install ClearRX %s in this folder?\n\n%s\n\nYes: install there\nNo: choose another drive or folder\nCancel: don't install", versionText(), dest)) {
		case answerYes:
			return dest, nil
		case answerCancel:
			return "", errCancelled
		}
		picked := pickFolder("Choose the drive or folder for ClearRX. A \"ClearRX\" folder is made inside it.")
		if picked == "" {
			continue // closed the picker: ask again
		}
		if !strings.EqualFold(filepath.Base(picked), "ClearRX") {
			picked = filepath.Join(picked, "ClearRX")
		}
		if err := canWrite(picked); err != nil {
			showWarning(title, err.Error()+"\n\nChoose another drive or folder.")
			continue
		}
		dest = picked
	}
}

// suggestedDest is where to install: where ClearRX already is, else the default.
func suggestedDest(previous, def string) string {
	if previous == "" {
		return def
	}
	return previous
}

// defaultDest is C:\BandWatch\ClearRX (the canonical ClearRX spot, shared with HamShack when it's there),
// or the user's own folder if that drive's top level can't be written.
func defaultDest() string {
	if d := systemDrive(); d != "" {
		p := filepath.Join(d+string(filepath.Separator), "BandWatch", "ClearRX")
		_, statErr := os.Stat(p)
		ok := canWrite(p) == nil
		if os.IsNotExist(statErr) {
			_ = os.Remove(p)             // only checking: don't leave an empty ClearRX folder behind
			_ = os.Remove(filepath.Dir(p)) // nor an empty BandWatch, if we just made it (fails harmlessly if it has other files)
		}
		if ok {
			return p
		}
	}
	return filepath.Join(localAppData(), "BandWatch", "ClearRX")
}

// installedVersion reads the version of the copy in a folder (clearrx-version.txt), or "the version you have".
func installedVersion(dir string) string {
	b, err := os.ReadFile(filepath.Join(dir, "clearrx-version.txt"))
	if err == nil {
		if v := strings.TrimSpace(string(b)); v != "" {
			return v
		}
	}
	return "the version you have"
}

// canWrite checks ClearRX can be installed in dir (it may not exist yet).
func canWrite(dir string) error {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("ClearRX can't be installed in %s (%v). Folders like Program Files need administrator rights; your own folders or another drive (for example D:\\ClearRX) don't", dir, err)
	}
	f, err := os.CreateTemp(dir, ".crx-write-test-*")
	if err != nil {
		return fmt.Errorf("ClearRX can't write to %s. Folders like Program Files need administrator rights; your own folders or another drive (for example D:\\ClearRX) don't", dir)
	}
	name := f.Name()
	f.Close()
	os.Remove(name)
	return nil
}

func readPayload() (map[string][]byte, error) {
	zr, err := zip.NewReader(bytes.NewReader(payload), int64(len(payload)))
	if err != nil {
		return nil, err
	}
	out := map[string][]byte{}
	for _, f := range zr.File {
		if f.FileInfo().IsDir() {
			continue
		}
		name := filepath.ToSlash(filepath.Clean(f.Name))
		if strings.HasPrefix(name, "../") || strings.HasPrefix(name, "/") || strings.Contains(name, "/../") {
			return nil, fmt.Errorf("bad path %q", f.Name)
		}
		rc, err := f.Open()
		if err != nil {
			return nil, err
		}
		data, err := io.ReadAll(rc)
		rc.Close()
		if err != nil {
			return nil, err
		}
		out[name] = data
	}
	if _, ok := out["ClearRX.exe"]; !ok {
		return nil, errors.New("ClearRX.exe is missing")
	}
	return out, nil
}

// writeFiles copies ClearRX into dest. A file still in use (ClearRX closing) is retried for a few seconds.
func writeFiles(dest string, files map[string][]byte) error {
	for name, data := range files {
		path := filepath.Join(dest, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			return err
		}
		var err error
		for i := 0; i < 20; i++ {
			if err = os.WriteFile(path, data, 0o644); err == nil {
				break
			}
			time.Sleep(250 * time.Millisecond)
		}
		if err != nil {
			return fmt.Errorf("couldn't write %s (%v). Close ClearRX and try again", name, err)
		}
	}
	return nil
}

func dirSizeKB(dir string) int64 {
	var n int64
	_ = filepath.Walk(dir, func(_ string, info os.FileInfo, err error) error {
		if err == nil && !info.IsDir() {
			n += info.Size()
		}
		return nil
	})
	return n / 1024
}

func fileExists(p string) bool { st, err := os.Stat(p); return err == nil && !st.IsDir() }
