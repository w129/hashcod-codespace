package main

// Apps de ArtCraft (github.com/storytold, MIT OR Apache-2.0) tal cual, como PdfCraft (docs/ARTCRAFT.md de la plataforma): la versión
// web oficial de cada release, con versión y SHA-256 fijados (scripts/install-craft-apps.py), en OCG_CRAFT_DIR (por defecto
// /opt/craft-apps, en la imagen de la plataforma). No van dentro del ejecutable: pesan ~260 MB comprimidas.
//   GET  /craft/<app>/…           los archivos de la app (el .wasm se sirve comprimido: <archivo>.wasm.gz)
//   GET  /api/craft/apps          las apps instaladas (apps.json)
//   POST /api/craft/save?app=…    lo que la app guarda (contrato craft-web-host) → codes/craft/<app>/ del laboratorio

import (
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"opencriptg.local/desktop/internal/engine"
)

var reCraftApp = regexp.MustCompile(`^[a-z][a-z0-9-]{1,30}$`)

func craftDir() string {
	if v := strings.TrimSpace(os.Getenv("OCG_CRAFT_DIR")); v != "" {
		return v
	}
	if st, err := os.Stat("/opt/craft-apps"); err == nil && st.IsDir() {
		return "/opt/craft-apps"
	}
	return ""
}

// craftFile: ruta absoluta de un archivo de una app instalada, sin salir de su carpeta ni seguir enlaces.
func craftFile(rel string) (string, bool) {
	dir := craftDir()
	if dir == "" {
		return "", false
	}
	rel = path.Clean("/" + rel)[1:]
	parts := strings.Split(rel, "/")
	if rel == "" || !reCraftApp.MatchString(parts[0]) {
		return "", false
	}
	for _, p := range parts {
		if p == ".." || strings.HasPrefix(p, ".") {
			return "", false
		}
	}
	abs := filepath.Join(dir, filepath.FromSlash(rel))
	if r, err := filepath.Rel(dir, abs); err != nil || strings.HasPrefix(r, "..") {
		return "", false
	}
	if st, err := os.Lstat(abs); err == nil && st.IsDir() {
		abs = filepath.Join(abs, "index.html")
	}
	return abs, true
}

func (a *api) registerCraft(mux *http.ServeMux) {
	mux.HandleFunc("/craft/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" && r.Method != "HEAD" {
			http.Error(w, "method", 405)
			return
		}
		rel := strings.TrimPrefix(r.URL.Path, "/craft/")
		if rel != "" && !strings.Contains(rel, "/") { // /craft/<app> → /craft/<app>/ (rutas relativas de la página)
			http.Redirect(w, r, path.Base(r.URL.Path)+"/", http.StatusMovedPermanently)
			return
		}
		abs, ok := craftFile(rel)
		if !ok {
			http.NotFound(w, r)
			return
		}
		if strings.HasSuffix(abs, "index.html") {
			w.Header().Set("Cache-Control", "no-store")
		} else {
			w.Header().Set("Cache-Control", "private, max-age=86400")
		}
		if strings.HasSuffix(abs, ".wasm") {
			if gz, err := os.Open(abs + ".gz"); err == nil {
				defer gz.Close()
				st, _ := gz.Stat()
				w.Header().Set("Content-Type", "application/wasm")
				w.Header().Set("Content-Encoding", "gzip")
				w.Header().Set("Vary", "Accept-Encoding")
				if st != nil {
					w.Header().Set("Content-Length", strconv.FormatInt(st.Size(), 10))
				}
				_, _ = io.Copy(w, gz)
				return
			}
		}
		st, err := os.Lstat(abs)
		if err != nil || !st.Mode().IsRegular() {
			http.NotFound(w, r)
			return
		}
		f, err := os.Open(abs)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		defer f.Close()
		http.ServeContent(w, r, filepath.Base(abs), st.ModTime(), f)
	})
	mux.HandleFunc("/api/craft/apps", a.tokenGuard(func(w http.ResponseWriter, r *http.Request) {
		var apps []map[string]any
		if dir := craftDir(); dir != "" {
			if b, err := os.ReadFile(filepath.Join(dir, "apps.json")); err == nil {
				_ = json.Unmarshal(b, &apps)
			}
		}
		if apps == nil {
			apps = []map[string]any{}
		}
		jsonOut(w, 200, map[string]any{"apps": apps})
	}))
	mux.HandleFunc("/api/craft/save", a.tokenGuard(func(w http.ResponseWriter, r *http.Request) {
		app := r.URL.Query().Get("app")
		if !reCraftApp.MatchString(app) {
			jsonOut(w, 400, map[string]string{"error": "app no válida"})
			return
		}
		a.saveUpload(w, r, "codes/craft/"+app, "documento")
	}))
}

// saveUpload guarda el cuerpo de la petición (X-File-Name = nombre) con un nombre libre en dirRel del laboratorio.
func (a *api) saveUpload(w http.ResponseWriter, r *http.Request, dirRel, fallback string) {
	if r.Method != "POST" {
		http.Error(w, "method", 405)
		return
	}
	name := strings.TrimSpace(r.Header.Get("X-File-Name"))
	if n, err := urlDecode(name); err == nil {
		name = n
	}
	clean, err := engine.CleanFileName(filepath.Base(name))
	if err != nil || clean == "" || strings.HasPrefix(clean, ".") {
		clean = fallback
	}
	dir, err := a.core.SafePath(dirRel)
	if err == nil {
		err = os.MkdirAll(dir, 0o700)
	}
	if err != nil {
		jsonOut(w, 500, map[string]string{"error": "no se pudo preparar " + dirRel})
		return
	}
	final := pdfFreeName(dir, clean)
	tmp, err := os.CreateTemp(dir, ".craft-*.part")
	if err != nil {
		jsonOut(w, 500, map[string]string{"error": err.Error()})
		return
	}
	n, err := io.Copy(tmp, io.LimitReader(r.Body, pdfMaxSave+1))
	cerr := tmp.Close()
	if err != nil || cerr != nil || n == 0 || n > pdfMaxSave {
		_ = os.Remove(tmp.Name())
		msg := "no se pudo recibir el archivo"
		if n > pdfMaxSave {
			msg = "el archivo supera 2 GB"
		} else if n == 0 {
			msg = "el archivo está vacío"
		}
		jsonOut(w, 400, map[string]string{"error": msg})
		return
	}
	if err := os.Rename(tmp.Name(), filepath.Join(dir, final)); err != nil {
		_ = os.Remove(tmp.Name())
		jsonOut(w, 500, map[string]string{"error": "no se pudo guardar"})
		return
	}
	jsonOut(w, 200, map[string]any{"path": dirRel + "/" + final, "name": final, "size": n})
}
