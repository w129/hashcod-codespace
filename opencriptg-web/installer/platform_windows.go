//go:build windows

package main

import (
	"errors"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

const createNoWindow = 0x08000000

func hidden(c *exec.Cmd) *exec.Cmd {
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: createNoWindow}
	return c
}

func osName() string { return "Windows" }

func defaultInstallDir() string {
	base := os.Getenv("LOCALAPPDATA")
	if base == "" {
		base, _ = os.UserCacheDir()
	}
	return filepath.Join(base, "Programs", "OpencriptG")
}

func dataDir() string {
	c, err := os.UserConfigDir() // %APPDATA%, la misma que usa el programa
	if err != nil {
		c = os.Getenv("APPDATA")
	}
	return filepath.Join(c, "OpencriptG")
}

func systemDirs() []string {
	return []string{os.Getenv("WINDIR"), os.Getenv("ProgramFiles"), os.Getenv("ProgramFiles(x86)"), os.Getenv("USERPROFILE"), os.Getenv("LOCALAPPDATA"), os.Getenv("APPDATA"),
		filepath.Join(os.Getenv("LOCALAPPDATA"), "Programs"), filepath.Join(os.Getenv("USERPROFILE"), "Desktop"), filepath.Join(os.Getenv("USERPROFILE"), "Documents")}
}

func existingInstall() (string, string) {
	k, err := registry.OpenKey(registry.CURRENT_USER, RegKey, registry.QUERY_VALUE)
	if err != nil {
		return "", ""
	}
	defer k.Close()
	dir, _, _ := k.GetStringValue("InstallLocation")
	ver, _, _ := k.GetStringValue("DisplayVersion")
	if dir != "" {
		if _, err := os.Stat(filepath.Join(dir, ExeName)); err != nil {
			return "", ""
		}
	}
	return dir, ver
}

func driveOf(dir string) string {
	if v := filepath.VolumeName(dir); v != "" {
		return v
	}
	return "C:"
}

func freeSpace(dir string) (uint64, error) {
	p := filepath.Clean(dir)
	for {
		if _, err := os.Stat(p); err == nil {
			break
		}
		parent := filepath.Dir(p)
		if parent == p {
			return 0, errors.New("unidad no disponible")
		}
		p = parent
	}
	var free, total, totalFree uint64
	ptr, err := windows.UTF16PtrFromString(p)
	if err != nil {
		return 0, err
	}
	if err := windows.GetDiskFreeSpaceEx(ptr, &free, &total, &totalFree); err != nil {
		return 0, err
	}
	return free, nil
}

func canBrowse() bool { return true }

const browsePS = `[Console]::OutputEncoding=[Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$d = New-Object System.Windows.Forms.FolderBrowserDialog
$d.Description = 'Elige la carpeta donde instalar OpencriptG'
$d.ShowNewFolderButton = $true
if ($env:OCG_START -and (Test-Path -LiteralPath $env:OCG_START)) { $d.SelectedPath = $env:OCG_START }
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($d.SelectedPath) }`

func browseFolder(start string) (string, error) {
	for start != "" {
		if _, err := os.Stat(start); err == nil {
			break
		}
		if filepath.Dir(start) == start {
			break
		}
		start = filepath.Dir(start)
	}
	c := hidden(exec.Command("powershell", "-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-Command", browsePS))
	c.Env = append(os.Environ(), "OCG_START="+start)
	out, err := c.Output()
	if err != nil {
		return "", errors.New("no se pudo abrir el selector de carpetas")
	}
	return strings.TrimSpace(string(out)), nil
}

var reJava = regexp.MustCompile(`version "([^"]+)"`)

func javaVersion() string {
	if _, err := exec.LookPath("java"); err != nil {
		return ""
	}
	out, _ := hidden(exec.Command("java", "-version")).CombinedOutput()
	if m := reJava.FindSubmatch(out); m != nil {
		return string(m[1])
	}
	return ""
}

func knownFolder(id *windows.KNOWNFOLDERID) string {
	p, err := windows.KnownFolderPath(id, 0)
	if err != nil {
		return ""
	}
	return p
}

func shortcutPaths() (desktop, menuDir string) {
	return filepath.Join(knownFolder(windows.FOLDERID_Desktop), "OpencriptG.lnk"), filepath.Join(knownFolder(windows.FOLDERID_Programs), "OpencriptG")
}

const shortcutPS = `$ws = New-Object -ComObject WScript.Shell
$s = $ws.CreateShortcut($env:OCG_LNK)
$s.TargetPath = $env:OCG_TARGET
$s.Arguments = $env:OCG_ARGS
$s.WorkingDirectory = $env:OCG_DIR
$s.IconLocation = $env:OCG_ICON + ',0'
$s.Description = $env:OCG_DESC
$s.Save()`

func makeShortcut(lnk, target, args, dir, icon, desc string) error {
	c := hidden(exec.Command("powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", shortcutPS))
	c.Env = append(os.Environ(), "OCG_LNK="+lnk, "OCG_TARGET="+target, "OCG_ARGS="+args, "OCG_DIR="+dir, "OCG_ICON="+icon, "OCG_DESC="+desc)
	if out, err := c.CombinedOutput(); err != nil {
		return errors.New(strings.TrimSpace(string(out)))
	}
	return nil
}

func createShortcuts(dir string, desktop, startMenu bool) ([]string, error) {
	exe, ico := filepath.Join(dir, ExeName), filepath.Join(dir, "OpencriptG.ico")
	d, menu := shortcutPaths()
	var made []string
	if desktop && d != "OpencriptG.lnk" {
		if err := makeShortcut(d, exe, "", dir, ico, "OpencriptG Desktop - laboratorio criptográfico local"); err != nil {
			return made, err
		}
		made = append(made, d)
	}
	if startMenu && menu != "OpencriptG" {
		if err := os.MkdirAll(menu, 0o755); err != nil {
			return made, err
		}
		l := filepath.Join(menu, "OpencriptG.lnk")
		if err := makeShortcut(l, exe, "", dir, ico, "OpencriptG Desktop"); err != nil {
			return made, err
		}
		u := filepath.Join(menu, "Desinstalar OpencriptG.lnk")
		if err := makeShortcut(u, filepath.Join(dir, UninstExe), "--uninstall", dir, ico, "Desinstalar OpencriptG Desktop"); err != nil {
			return made, err
		}
		made = append(made, l, u)
	}
	return made, nil
}

func removeShortcuts() {
	d, menu := shortcutPaths()
	_ = os.Remove(d)
	if filepath.Base(menu) == "OpencriptG" {
		_ = os.Remove(filepath.Join(menu, "OpencriptG.lnk"))
		_ = os.Remove(filepath.Join(menu, "Desinstalar OpencriptG.lnk"))
		_ = os.Remove(menu)
	}
}

func registerUninstall(dir string, sizeKB int64) error {
	k, _, err := registry.CreateKey(registry.CURRENT_USER, RegKey, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer k.Close()
	un := `"` + filepath.Join(dir, UninstExe) + `" --uninstall`
	for name, v := range map[string]string{"DisplayName": AppName, "DisplayVersion": Version, "Publisher": Publisher, "InstallLocation": dir,
		"DisplayIcon": filepath.Join(dir, "OpencriptG.ico"), "UninstallString": un, "URLInfoAbout": "https://hashcodcodespace.dev", "InstallDate": time.Now().Format("20060102")} {
		if err := k.SetStringValue(name, v); err != nil {
			return err
		}
	}
	_ = k.SetDWordValue("EstimatedSize", uint32(sizeKB))
	_ = k.SetDWordValue("NoModify", 1)
	_ = k.SetDWordValue("NoRepair", 1)
	return nil
}

func unregisterUninstall() error { return registry.DeleteKey(registry.CURRENT_USER, RegKey) }

const runKey = `Software\Microsoft\Windows\CurrentVersion\Run`

func setAutostart(dir string, on bool) error {
	k, _, err := registry.CreateKey(registry.CURRENT_USER, runKey, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer k.Close()
	if !on {
		_ = k.DeleteValue("OpencriptG")
		return nil
	}
	return k.SetStringValue("OpencriptG", `"`+filepath.Join(dir, ExeName)+`"`)
}

// appRunning: un .exe en ejecución no se puede abrir para escritura.
func appRunning(exe string) bool {
	if _, err := os.Stat(exe); err != nil {
		return false
	}
	f, err := os.OpenFile(exe, os.O_RDWR, 0)
	if err != nil {
		return true
	}
	f.Close()
	return false
}

func launchApp(dir string) error {
	c := exec.Command(filepath.Join(dir, ExeName))
	c.Dir = dir
	c.SysProcAttr = &syscall.SysProcAttr{CreationFlags: 0x00000010} // CREATE_NEW_CONSOLE
	if err := c.Start(); err != nil {
		return err
	}
	return c.Process.Release()
}

// scheduleSelfDelete borra el desinstalador y la carpeta (si quedó vacía) cuando este proceso termine.
func scheduleSelfDelete(dir string) {
	un := filepath.Join(dir, UninstExe)
	c := hidden(exec.Command("cmd", "/c", `ping 127.0.0.1 -n 4 >nul & del /f /q "`+un+`" & rmdir "`+dir+`"`))
	_ = c.Start()
}

func edgePath() string {
	for _, base := range []string{os.Getenv("ProgramFiles(x86)"), os.Getenv("ProgramFiles"), os.Getenv("LOCALAPPDATA")} {
		if base == "" {
			continue
		}
		p := filepath.Join(base, "Microsoft", "Edge", "Application", "msedge.exe")
		if _, err := os.Stat(p); err == nil {
			return p
		}
	}
	if p, err := exec.LookPath("msedge"); err == nil {
		return p
	}
	return ""
}

func openWindow(url string) {
	if e := edgePath(); e != "" {
		prof := filepath.Join(os.TempDir(), "OpencriptG-Setup-UI")
		c := exec.Command(e, "--app="+url, "--window-size=880,640", "--user-data-dir="+prof, "--no-first-run", "--no-default-browser-check", "--disable-features=Translate,msEdgeSidebarV2", "--disable-extensions")
		err := c.Start()
		log.Printf("Edge: %s · %v", e, err)
		if err == nil {
			return
		}
	} else {
		log.Printf("Edge no encontrado: se usa el navegador predeterminado")
	}
	openDefault(url)
}

func openDefault(url string) {
	err := exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
	log.Printf("navegador predeterminado: %v", err)
}

// noWindow avisa de que la ventana no apareció y abre el asistente en el navegador predeterminado.
func noWindow(url string) {
	t, _ := windows.UTF16PtrFromString("Instalador de OpencriptG")
	m, _ := windows.UTF16PtrFromString("La ventana del instalador no se abrió (Microsoft Edge no respondió).\n\nPulsa Aceptar para abrir el instalador en tu navegador predeterminado.\n\nSi tampoco se abre, copia esta dirección en el navegador:\n" + url + "\n\nRegistro: " + logPath())
	windows.MessageBox(0, m, t, windows.MB_OK|windows.MB_ICONINFORMATION|windows.MB_TOPMOST)
	openDefault(url)
}

func fatal(msg string) {
	t, _ := windows.UTF16PtrFromString("Instalador de OpencriptG")
	m, _ := windows.UTF16PtrFromString(msg)
	windows.MessageBox(0, m, t, windows.MB_OK|windows.MB_ICONERROR)
	os.Exit(1)
}
