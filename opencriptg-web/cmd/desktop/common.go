package main

// Piezas compartidas por las herramientas nuevas: guardar fuera del espacio de trabajo,
// clave de datos y verificador Java.

import (
	"crypto/rand"
	"encoding/base64"
	"errors"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"

	desktop "opencriptg.local/desktop"
	"opencriptg.local/desktop/internal/engine"
	"opencriptg.local/desktop/internal/javav"
)

// saveExternal escribe data donde el usuario elija (Windows: diálogo «Guardar como») o en Descargas.
func saveExternal(name string, data []byte, mode string) (target string, cancelled bool, status int, err error) {
	if n, e := engine.CleanFileName(name); e == nil {
		name = n
	} else {
		name = "OpencriptG_export.txt"
	}
	switch mode {
	case "saveas":
		if runtime.GOOS != "windows" {
			return "", false, 501, errNoDialog
		}
		cmd := exec.Command("powershell", "-NoProfile", "-NonInteractive", "-STA", "-Command", saveDialogPS)
		cmd.Env = append(os.Environ(), "OCG_SAVE_NAME="+name, "OCG_SAVE_DIR="+downloadsDir())
		out, e := cmd.Output()
		if e != nil {
			return "", false, 500, errors.New("no se pudo abrir el diálogo: " + e.Error())
		}
		target = strings.TrimSpace(string(out))
		if target == "" {
			return "", true, 200, nil
		}
		if !filepath.IsAbs(target) {
			return "", false, 400, errors.New("ruta no válida")
		}
	case "downloads":
		dir := downloadsDir()
		if e := os.MkdirAll(dir, 0700); e != nil {
			return "", false, 500, e
		}
		target = engine.UniquePath(dir, name)
	default:
		return "", false, 400, errors.New("modo no válido")
	}
	if e := os.WriteFile(target, data, 0600); e != nil {
		return "", false, 500, errors.New("no se pudo guardar: " + e.Error())
	}
	return target, false, 200, nil
}

// dataKey: con bloqueo, la clave derivada del code de acceso; sin bloqueo (pruebas), una clave local.
func (a *api) dataKey() ([]byte, error) {
	if a.lock != nil {
		a.lock.mu.Lock()
		defer a.lock.mu.Unlock()
		if a.lock.stage != "open" || len(a.lock.dk) != 32 {
			return nil, errors.New("bloqueado")
		}
		return a.lock.dk, nil
	}
	p := filepath.Join(a.core.Root, ".ocg-keys", "data.key")
	if b, err := os.ReadFile(p); err == nil && len(b) == 32 {
		return b, nil
	}
	k := make([]byte, 32)
	if _, err := rand.Read(k); err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Dir(p), 0700); err != nil {
		return nil, err
	}
	return k, os.WriteFile(p, k, 0600)
}

func (a *api) privatePath(name string) string { return filepath.Join(a.core.Root, ".ocg-keys", name) }

func (a *api) java() javav.Java {
	return javav.Detect(filepath.Join(filepath.Dir(a.core.Root), "runtime"), desktop.JavaVerifier)
}

// /api/export-content: guarda un texto o binario (Base64) generado por la interfaz.
func (a *api) registerExportContent(mux *http.ServeMux) {
	mux.HandleFunc("/api/export-content", a.tokenGuard(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" {
			http.Error(w, "method", 405)
			return
		}
		var q struct {
			Name    string `json:"name"`
			Content string `json:"content"`
			B64     string `json:"b64"`
			Mode    string `json:"mode"`
		}
		if er := decode(w, r, &q); er != nil {
			return
		}
		data := []byte(q.Content)
		if q.B64 != "" {
			b, err := base64.StdEncoding.DecodeString(q.B64)
			if err != nil {
				jsonOut(w, 400, map[string]string{"error": "Base64 no válido"})
				return
			}
			data = b
		}
		target, cancelled, status, err := saveExternal(q.Name, data, q.Mode)
		if err != nil {
			jsonOut(w, status, map[string]string{"error": err.Error()})
			return
		}
		jsonOut(w, 200, map[string]any{"saved": target, "cancelled": cancelled})
	}))
}
