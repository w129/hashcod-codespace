package main

// Descargas de la bóveda servidas por el propio servidor local.
// Edge/Chrome fallan con «Sin permisos» si un enlace blob: se libera mientras el navegador
// pregunta dónde guardar o analiza el archivo; una URL HTTP normal no tiene ese problema.
// La URL lleva un ticket aleatorio (10 min) en lugar del token de sesión.

import (
	"crypto/rand"
	"encoding/hex"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

type ticket struct {
	abs, name string
	exp       time.Time
}

var (
	ticketsMu sync.Mutex
	tickets   = map[string]ticket{}
)

func (a *api) vaultFile(rel string) (string, error) {
	rel = strings.TrimSpace(rel)
	if rel == "" || strings.ContainsRune(rel, 0) {
		return "", os.ErrPermission
	}
	// Se normaliza ANTES de comprobar el prefijo: "vault/../x" no debe pasar.
	rel = filepath.ToSlash(filepath.Clean(filepath.FromSlash(strings.ReplaceAll(rel, "\\", "/"))))
	if !strings.HasPrefix(rel, "vault/") && !strings.HasPrefix(rel, "codes/eoc/") && !strings.HasPrefix(rel, "codes/dvc/") && !strings.HasPrefix(rel, "codes/cev/") && !strings.HasPrefix(rel, "codes/pullinyec/") && !strings.HasPrefix(rel, "codes/iad/") && !strings.HasPrefix(rel, "codes/vb/") && !strings.HasPrefix(rel, "codes/batch/") && !strings.HasPrefix(rel, "codes/cipherline/") && !strings.HasPrefix(rel, "codes/labels/") && !strings.HasPrefix(rel, "codes/markdown/") && !strings.HasPrefix(rel, "codes/hojas/") && !strings.HasPrefix(rel, "codes/reuniones/") && !strings.HasPrefix(rel, "codes/convertidos/") && !strings.HasPrefix(rel, "codes/pdf/") && !strings.HasPrefix(rel, "codes/craft/") && !strings.HasPrefix(rel, "cev/") {
		return "", os.ErrPermission
	}
	abs, err := a.core.SafePath(rel)
	if err != nil {
		return "", err
	}
	st, err := os.Lstat(abs)
	if err != nil || !st.Mode().IsRegular() {
		return "", os.ErrNotExist
	}
	return abs, nil
}

func (a *api) registerDownloads(mux *http.ServeMux) {
	mux.HandleFunc("/api/download-ticket", a.tokenGuard(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" {
			http.Error(w, "method", 405)
			return
		}
		var req struct {
			Path string `json:"path"`
			Name string `json:"name"`
		}
		if er := decode(w, r, &req); er != nil {
			return
		}
		abs, err := a.vaultFile(req.Path)
		if err != nil {
			jsonOut(w, 404, map[string]string{"error": "archivo no encontrado en la bóveda"})
			return
		}
		name := filepath.Base(abs)
		if n := strings.TrimSpace(req.Name); n != "" && !strings.ContainsAny(n, `/\`) && len(n) <= 200 {
			name = n
		}
		b := make([]byte, 18)
		_, _ = rand.Read(b)
		id := hex.EncodeToString(b)
		ticketsMu.Lock()
		now := time.Now()
		for k, t := range tickets {
			if now.After(t.exp) {
				delete(tickets, k)
			}
		}
		tickets[id] = ticket{abs: abs, name: name, exp: now.Add(10 * time.Minute)}
		ticketsMu.Unlock()
		jsonOut(w, 200, map[string]string{"url": web.base + "/api/download/" + id + "/" + url.PathEscape(name)})
	}))
	mux.HandleFunc("/api/download/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" && r.Method != "HEAD" {
			http.Error(w, "method", 405)
			return
		}
		id := strings.SplitN(strings.TrimPrefix(r.URL.Path, "/api/download/"), "/", 2)[0]
		ticketsMu.Lock()
		t, ok := tickets[id]
		ticketsMu.Unlock()
		if !ok || time.Now().After(t.exp) {
			http.Error(w, "enlace de descarga caducado; vuelve a pulsar Descargar", 410)
			return
		}
		f, err := os.Open(t.abs)
		if err != nil {
			http.Error(w, "archivo no disponible", 404)
			return
		}
		defer f.Close()
		st, _ := f.Stat()
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": t.name}))
		w.Header().Set("Cache-Control", "no-store")
		http.ServeContent(w, r, "", st.ModTime(), f)
	})
	mux.HandleFunc("/api/reveal", a.tokenGuard(func(w http.ResponseWriter, r *http.Request) {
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
		abs, err := a.vaultFile(req.Path)
		if err != nil {
			jsonOut(w, 404, map[string]string{"error": "archivo no encontrado en la bóveda"})
			return
		}
		if webEnabled() { // en la web no hay carpeta que abrir: el archivo se descarga en el navegador
			jsonOut(w, 200, map[string]any{"ok": true, "folder": filepath.Dir(abs), "__download": webTicket(abs, "")})
			return
		}
		if err := revealPath(abs); err != nil {
			jsonOut(w, 500, map[string]string{"error": "no se pudo abrir la carpeta: " + err.Error(), "folder": filepath.Dir(abs)})
			return
		}
		jsonOut(w, 200, map[string]any{"ok": true, "folder": filepath.Dir(abs)})
	}))
}
