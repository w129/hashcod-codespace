package main

// Exportar resultados de la bóveda sin depender del gestor de descargas del navegador:
//   - "downloads": copia directa a la carpeta Descargas del usuario (sin diálogos).
//   - "saveas": diálogo nativo «Guardar como» de Windows lanzado por la app.
// El diálogo de Edge falla con «No se encuentra el archivo» en algunos equipos con nombres
// de doble extensión (.pdf.ocge); estas dos vías lo evitan.

import (
	"errors"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"

	"opencriptg.local/desktop/internal/engine"
)

var (
	downloadsOnce sync.Once
	downloadsPath string
)

// downloadsDir devuelve la carpeta Descargas real (respeta la redirección a OneDrive u otra unidad).
func downloadsDir() string {
	if v := os.Getenv("OCG_DOWNLOADS_DIR"); v != "" { // pruebas: se lee siempre (no se guarda en caché)
		return v
	}
	downloadsOnce.Do(func() {
		if runtime.GOOS == "windows" {
			out, err := exec.Command("powershell", "-NoProfile", "-NonInteractive", "-Command",
				"[Console]::OutputEncoding=[Text.Encoding]::UTF8;(New-Object -ComObject Shell.Application).NameSpace('shell:Downloads').Self.Path").Output()
			if p := strings.TrimSpace(string(out)); err == nil && p != "" && filepath.IsAbs(p) {
				downloadsPath = p
				return
			}
		}
		home, _ := os.UserHomeDir()
		downloadsPath = filepath.Join(home, "Downloads")
	})
	return downloadsPath
}

const saveDialogPS = `[Console]::OutputEncoding=[Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$d = New-Object System.Windows.Forms.SaveFileDialog
$d.Title = 'Guardar archivo de OpencriptG'
$d.FileName = $env:OCG_SAVE_NAME
$d.InitialDirectory = $env:OCG_SAVE_DIR
$d.Filter = 'Todos los archivos (*.*)|*.*'
$d.AddExtension = $false
$d.CheckPathExists = $true
$d.OverwritePrompt = $true
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($d.FileName) }`

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	tmp := dst + ".ocg-partial"
	out, err := os.OpenFile(tmp, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0600)
	if err != nil {
		return err
	}
	if _, err = io.Copy(out, in); err != nil {
		out.Close()
		os.Remove(tmp)
		return err
	}
	if err = out.Close(); err != nil {
		os.Remove(tmp)
		return err
	}
	_ = os.Remove(dst) // el diálogo ya pidió confirmación para sobrescribir
	return os.Rename(tmp, dst)
}

var errNoDialog = errors.New("el diálogo «Guardar como» solo está disponible en Windows")

func (a *api) registerExport(mux *http.ServeMux) {
	mux.HandleFunc("/api/export", a.tokenGuard(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" {
			http.Error(w, "method", 405)
			return
		}
		var req struct {
			Path string `json:"path"`
			Name string `json:"name"`
			Mode string `json:"mode"`
		}
		if er := decode(w, r, &req); er != nil {
			return
		}
		src, err := a.vaultFile(req.Path)
		if err != nil {
			jsonOut(w, 404, map[string]string{"error": "archivo no encontrado en la bóveda"})
			return
		}
		name, err := engine.CleanFileName(req.Name)
		if err != nil {
			name = filepath.Base(src)
		}
		var target string
		switch req.Mode {
		case "downloads":
			dir := downloadsDir()
			if err = os.MkdirAll(dir, 0700); err != nil {
				jsonOut(w, 500, map[string]string{"error": "no se pudo usar la carpeta Descargas: " + err.Error()})
				return
			}
			target = engine.UniquePath(dir, name)
		case "saveas":
			if runtime.GOOS != "windows" {
				jsonOut(w, 501, map[string]string{"error": errNoDialog.Error()})
				return
			}
			cmd := exec.Command("powershell", "-NoProfile", "-NonInteractive", "-STA", "-Command", saveDialogPS)
			cmd.Env = append(os.Environ(), "OCG_SAVE_NAME="+name, "OCG_SAVE_DIR="+downloadsDir())
			out, err := cmd.Output()
			if err != nil {
				jsonOut(w, 500, map[string]string{"error": "no se pudo abrir el diálogo: " + err.Error()})
				return
			}
			target = strings.TrimSpace(string(out))
			if target == "" {
				jsonOut(w, 200, map[string]any{"ok": false, "cancelled": true})
				return
			}
			if !filepath.IsAbs(target) {
				jsonOut(w, 400, map[string]string{"error": "ruta no válida"})
				return
			}
		default:
			jsonOut(w, 400, map[string]string{"error": "modo no válido"})
			return
		}
		if err = copyFile(src, target); err != nil {
			jsonOut(w, 500, map[string]string{"error": "no se pudo guardar: " + err.Error()})
			return
		}
		jsonOut(w, 200, map[string]any{"ok": true, "saved": target})
	}))
	// Mostrar en el Explorador un archivo ya exportado (solo rutas devueltas por /api/export).
	mux.HandleFunc("/api/reveal-export", a.tokenGuard(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" {
			http.Error(w, "method", 405)
			return
		}
		var req struct {
			Path string `json:"path"`
		}
		if er := decode(w, r, &req); er != nil {
			return
		}
		st, err := os.Stat(req.Path)
		if err != nil || !st.Mode().IsRegular() || !filepath.IsAbs(req.Path) {
			jsonOut(w, 404, map[string]string{"error": "archivo no encontrado"})
			return
		}
		if webEnabled() {
			if rel, err := filepath.Rel(downloadsDir(), filepath.Clean(req.Path)); err != nil || strings.HasPrefix(rel, "..") {
				jsonOut(w, 404, map[string]string{"error": "archivo no encontrado"})
				return
			}
			jsonOut(w, 200, map[string]any{"ok": true, "__download": webTicket(req.Path, "")})
			return
		}
		if err := revealPath(req.Path); err != nil {
			jsonOut(w, 500, map[string]string{"error": "no se pudo abrir la carpeta: " + err.Error()})
			return
		}
		jsonOut(w, 200, map[string]bool{"ok": true})
	}))
}

func revealPath(abs string) error {
	var c *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		c = exec.Command("explorer.exe", "/select,", abs)
	case "darwin":
		c = exec.Command("open", "-R", abs)
	default:
		c = exec.Command("xdg-open", filepath.Dir(abs))
	}
	if err := c.Start(); err != nil {
		return err
	}
	go func() { _ = c.Wait() }()
	return nil
}
