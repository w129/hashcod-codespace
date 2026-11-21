package main

// Salida al buzón de la plataforma (modo web, docs/INBOX.md de la plataforma): cualquier herramienta del laboratorio puede enviar un
// resultado a una cuenta. Aquí solo se listan y se leen los resultados que guardan las herramientas; el envío lo hace el navegador del
// administrador a la plataforma (POST /api/admin/inbox-send), que comprueba la sesión de administrador y la cuenta.
//   POST /api/outbox {action: "list"}            resultados recientes de todas las herramientas
//   POST /api/outbox {action: "read", path, offset}  un trozo (4 MB) del resultado en base64: sin tamaño máximo
// Solo carpetas de resultados: nunca .ocg-keys, codes/keys ni nada fuera del espacio de trabajo (ni enlaces simbólicos).

import (
	"encoding/base64"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

const outboxChunk = 4 << 20 // lo mismo que guarda la plataforma por trozo

// carpeta de resultados → herramienta que los crea
var outboxRoots = []struct{ dir, tool string }{
	{"codes/cipherline", "CipherLine"}, {"codes/pdf", "PdfCraft"}, {"codes/craft", "ArtCraft"}, {"codes/labels", "Etiquetas"}, {"codes/markdown", "Documentos"}, {"codes/hojas", "Registros"},
	{"codes/reuniones", "Reuniones"}, {"codes/convertidos", "Convertidor"}, {"codes/eoc", "EOC"}, {"codes/dvc", "DVC"}, {"codes/cev", "CEV"},
	{"cev", "CEV"}, {"codes/iad", "In Attack Done"}, {"codes/vb", "Vertical breakdown"}, {"codes/pullinyec", "Pull inyec"},
	{"codes/batch", "Generador por lotes"}, {"codes/names", "Archivo · nombres"}, {"vault", "Archivo · bóveda"},
}

const outboxDownloads = "@descargas/"

type outboxItem struct {
	Path  string `json:"path"`
	Name  string `json:"name"`
	Tool  string `json:"tool"`
	Size  int64  `json:"size"`
	MTime int64  `json:"mtime"`
}

func outboxToolFor(rel string) string {
	rel = filepath.ToSlash(rel)
	if strings.HasPrefix(rel, outboxDownloads) {
		return "Exportado"
	}
	if strings.HasPrefix(rel, "codes/craft/") { // codes/craft/<app>/… → la app que lo guardó
		if app := strings.SplitN(strings.TrimPrefix(rel, "codes/craft/"), "/", 2)[0]; reCraftApp.MatchString(app) && strings.Contains(strings.TrimPrefix(rel, "codes/craft/"), "/") {
			return craftLabel(app)
		}
	}
	for _, r := range outboxRoots {
		if strings.HasPrefix(rel, r.dir+"/") {
			return r.tool
		}
	}
	if strings.HasPrefix(rel, "codes/") && !strings.Contains(strings.TrimPrefix(rel, "codes/"), "/") {
		return "Consola · códigos"
	}
	return ""
}

func (a *api) outboxList() []outboxItem {
	out := []outboxItem{}
	add := func(rel, abs string, info fs.FileInfo) {
		if strings.HasPrefix(info.Name(), ".") || !info.Mode().IsRegular() {
			return
		}
		out = append(out, outboxItem{Path: filepath.ToSlash(rel), Name: info.Name(), Tool: outboxToolFor(rel), Size: info.Size(), MTime: info.ModTime().Unix()})
	}
	for _, r := range outboxRoots {
		abs, err := a.core.SafePath(r.dir)
		if err != nil {
			continue
		}
		_ = filepath.WalkDir(abs, func(p string, d fs.DirEntry, err error) error {
			if err != nil || d.Type()&fs.ModeSymlink != 0 {
				return nil
			}
			if d.IsDir() {
				if strings.HasPrefix(d.Name(), ".") && p != abs {
					return filepath.SkipDir
				}
				return nil
			}
			info, er := d.Info()
			if er != nil {
				return nil
			}
			rel, _ := filepath.Rel(a.core.Root, p)
			add(rel, p, info)
			return nil
		})
	}
	// códigos generados en la consola (codes/*.coffee y similares, sin subcarpetas)
	if abs, err := a.core.SafePath("codes"); err == nil {
		if ents, err := os.ReadDir(abs); err == nil {
			for _, e := range ents {
				if e.Type().IsRegular() {
					if info, er := e.Info(); er == nil {
						add("codes/"+e.Name(), filepath.Join(abs, e.Name()), info)
					}
				}
			}
		}
	}
	// lo exportado en modo web (se guarda en la carpeta de descargas del servidor)
	if webEnabled() {
		if ents, err := os.ReadDir(downloadsDir()); err == nil {
			for _, e := range ents {
				if e.Type().IsRegular() {
					if info, er := e.Info(); er == nil {
						add(outboxDownloads+e.Name(), filepath.Join(downloadsDir(), e.Name()), info)
					}
				}
			}
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].MTime > out[j].MTime })
	if len(out) > 300 {
		out = out[:300]
	}
	return out
}

// outboxResolve: ruta absoluta de un resultado, solo si está en una carpeta de resultados.
func (a *api) outboxResolve(rel string) (string, error) {
	rel = strings.TrimSpace(strings.ReplaceAll(rel, "\\", "/"))
	if rel == "" || strings.ContainsRune(rel, 0) {
		return "", os.ErrPermission
	}
	if strings.HasPrefix(rel, outboxDownloads) {
		name := strings.TrimPrefix(rel, outboxDownloads)
		if !webEnabled() || name == "" || strings.ContainsAny(name, "/\\") || name == "." || name == ".." || strings.HasPrefix(name, ".") {
			return "", os.ErrPermission
		}
		abs := filepath.Join(downloadsDir(), name)
		st, err := os.Lstat(abs)
		if err != nil || !st.Mode().IsRegular() {
			return "", os.ErrNotExist
		}
		return abs, nil
	}
	rel = filepath.ToSlash(filepath.Clean(filepath.FromSlash(rel)))
	if outboxToolFor(rel) == "" {
		return "", os.ErrPermission
	}
	for _, part := range strings.Split(rel, "/") {
		if strings.HasPrefix(part, ".") {
			return "", os.ErrPermission
		}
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

func (a *api) registerOutbox(mux *http.ServeMux) {
	mux.HandleFunc("/api/outbox", a.tokenGuard(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" {
			http.Error(w, "method", 405)
			return
		}
		var req struct {
			Action string `json:"action"`
			Path   string `json:"path"`
			Offset int64  `json:"offset"`
		}
		if er := decode(w, r, &req); er != nil {
			return
		}
		switch req.Action {
		case "list":
			jsonOut(w, 200, map[string]any{"items": a.outboxList(), "chunk": outboxChunk})
		case "read":
			abs, err := a.outboxResolve(req.Path)
			if err != nil {
				jsonOut(w, 404, map[string]string{"error": "ese resultado no existe o no se puede enviar"})
				return
			}
			f, err := os.Open(abs)
			if err != nil {
				jsonOut(w, 500, map[string]string{"error": "no se pudo leer el archivo"})
				return
			}
			defer f.Close()
			st, err := f.Stat()
			if err != nil || req.Offset < 0 || req.Offset > st.Size() {
				jsonOut(w, 400, map[string]string{"error": "posición no válida"})
				return
			}
			buf := make([]byte, outboxChunk)
			n, err := f.ReadAt(buf, req.Offset)
			if err != nil && err != io.EOF {
				jsonOut(w, 500, map[string]string{"error": "no se pudo leer el archivo"})
				return
			}
			jsonOut(w, 200, map[string]any{"name": filepath.Base(abs), "tool": outboxToolFor(req.Path), "size": st.Size(), "offset": req.Offset,
				"data": base64.StdEncoding.EncodeToString(buf[:n]), "done": req.Offset+int64(n) >= st.Size()})
		default:
			jsonOut(w, 400, map[string]string{"error": "acción no válida"})
		}
	}))
}

// craftLabel: nombre de una app de ArtCraft como lo escribe ArtCraft (photocraft → PhotoCraft, cadcraft → CADCraft).
func craftLabel(app string) string {
	switch app {
	case "cadcraft":
		return "CADCraft"
	case "craft-anything":
		return "Craft Anything"
	}
	base := strings.TrimSuffix(app, "craft")
	if base == "" {
		return app
	}
	return strings.ToUpper(base[:1]) + base[1:] + "Craft"
}
