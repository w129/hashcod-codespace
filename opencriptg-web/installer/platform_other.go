//go:build !windows

package main

// Implementación de prueba fuera de Windows: todo ocurre dentro de OCG_SETUP_ROOT
// (accesos directos y «registro» como archivos) para poder probar el asistente de punta a punta.

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"syscall"
)

func root() string {
	if r := os.Getenv("OCG_SETUP_ROOT"); r != "" {
		return r
	}
	return filepath.Join(os.TempDir(), "ocg-setup-root")
}

func osName() string            { return "Linux (modo de prueba)" }
func defaultInstallDir() string { return filepath.Join(root(), "Programs", "OpencriptG") }
func dataDir() string           { return filepath.Join(root(), "AppData", "OpencriptG") }
func systemDirs() []string      { return []string{root(), filepath.Join(root(), "Programs")} }
func driveOf(string) string     { return "/" }
func canBrowse() bool           { return false }
func browseFolder(string) (string, error) {
	return "", errors.New("el selector de carpetas solo está en Windows")
}
func appRunning(string) bool { return false }

func freeSpace(dir string) (uint64, error) {
	p := filepath.Clean(dir)
	for {
		if _, err := os.Stat(p); err == nil {
			break
		}
		if filepath.Dir(p) == p {
			return 0, errors.New("ruta no disponible")
		}
		p = filepath.Dir(p)
	}
	var st syscall.Statfs_t
	if err := syscall.Statfs(p, &st); err != nil {
		return 0, err
	}
	return st.Bavail * uint64(st.Bsize), nil
}

var reJava = regexp.MustCompile(`version "([^"]+)"`)

func javaVersion() string {
	out, err := exec.Command("java", "-version").CombinedOutput()
	if err != nil {
		return ""
	}
	if m := reJava.FindSubmatch(out); m != nil {
		return string(m[1])
	}
	return ""
}

func regPath() string { return filepath.Join(root(), "registry.json") }

func existingInstall() (string, string) {
	b, err := os.ReadFile(regPath())
	if err != nil {
		return "", ""
	}
	var m map[string]string
	_ = json.Unmarshal(b, &m)
	if _, err := os.Stat(filepath.Join(m["InstallLocation"], ExeName)); err != nil {
		return "", ""
	}
	return m["InstallLocation"], m["DisplayVersion"]
}

func createShortcuts(dir string, desktop, startMenu bool) ([]string, error) {
	var made []string
	write := func(p, target string) error {
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			return err
		}
		made = append(made, p)
		return os.WriteFile(p, []byte(target), 0o644)
	}
	if desktop {
		if err := write(filepath.Join(root(), "Desktop", "OpencriptG.lnk"), filepath.Join(dir, ExeName)); err != nil {
			return made, err
		}
	}
	if startMenu {
		if err := write(filepath.Join(root(), "StartMenu", "OpencriptG", "OpencriptG.lnk"), filepath.Join(dir, ExeName)); err != nil {
			return made, err
		}
		if err := write(filepath.Join(root(), "StartMenu", "OpencriptG", "Desinstalar OpencriptG.lnk"), filepath.Join(dir, UninstExe)+" --uninstall"); err != nil {
			return made, err
		}
	}
	return made, nil
}

func removeShortcuts() {
	_ = os.Remove(filepath.Join(root(), "Desktop", "OpencriptG.lnk"))
	_ = os.RemoveAll(filepath.Join(root(), "StartMenu", "OpencriptG"))
}

func registerUninstall(dir string, sizeKB int64) error {
	b, _ := json.MarshalIndent(map[string]string{"DisplayName": AppName, "DisplayVersion": Version, "Publisher": Publisher, "InstallLocation": dir,
		"UninstallString": fmt.Sprintf("%q --uninstall", filepath.Join(dir, UninstExe)), "EstimatedSize": fmt.Sprint(sizeKB)}, "", "  ")
	return os.WriteFile(regPath(), b, 0o644)
}

func unregisterUninstall() error { return os.Remove(regPath()) }

func setAutostart(dir string, on bool) error {
	p := filepath.Join(root(), "Run.txt")
	if !on {
		_ = os.Remove(p)
		return nil
	}
	return os.WriteFile(p, []byte(filepath.Join(dir, ExeName)), 0o644)
}

func launchApp(dir string) error {
	return os.WriteFile(filepath.Join(root(), "launched.txt"), []byte(filepath.Join(dir, ExeName)), 0o644)
}

func scheduleSelfDelete(dir string) {
	_ = os.Remove(filepath.Join(dir, UninstExe))
	_ = os.Remove(dir)
}

func openWindow(url string) { _ = exec.Command("xdg-open", url).Start() }
func noWindow(url string)   { fmt.Fprintln(os.Stderr, "abre el instalador en:", url) }

func fatal(msg string) {
	fmt.Fprintln(os.Stderr, msg)
	os.Exit(1)
}
