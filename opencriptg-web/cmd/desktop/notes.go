package main

// Notas cifradas (6) y sesiones (5). Ambas se guardan con AES-256-GCM y la clave de datos
// que solo existe en memoria mientras el programa está abierto con tu code de acceso.

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"opencriptg.local/desktop/internal/sealed"
)

type noteDoc struct {
	ID      string `json:"id"`
	Title   string `json:"title"`
	HTML    string `json:"html"`
	Created int64  `json:"created"`
	Updated int64  `json:"updated"`
	Pinned  bool   `json:"pinned"`
}

type notesFile struct {
	V     int               `json:"v"`
	Docs  []noteDoc         `json:"docs"`
	Prefs map[string]string `json:"prefs"`
}

type notesReq struct {
	Action string            `json:"action"` // load | save
	Docs   []noteDoc         `json:"docs"`
	Prefs  map[string]string `json:"prefs"`
}

var notesMu sync.Mutex

const notesMaxBytes = 6 << 20

func (a *api) notes(q notesReq) (map[string]any, int, error) {
	k, err := a.dataKey()
	if err != nil {
		return nil, 423, err
	}
	notesMu.Lock()
	defer notesMu.Unlock()
	p := a.privatePath("notes.ocgs")
	switch q.Action {
	case "load":
		f := notesFile{V: 1}
		if _, err := sealed.Load(k, "notes", p, &f); err != nil {
			return nil, 500, err
		}
		return map[string]any{"docs": f.Docs, "prefs": f.Prefs}, 200, nil
	case "save":
		if len(q.Docs) > 500 {
			return nil, 400, errors.New("máximo 500 notas")
		}
		size := 0
		for i := range q.Docs {
			q.Docs[i].Title = clip(strings.TrimSpace(q.Docs[i].Title), 160)
			size += len(q.Docs[i].HTML)
		}
		if size > notesMaxBytes {
			return nil, 413, errors.New("las notas superan 6 MB")
		}
		if err := sealed.Save(k, "notes", p, notesFile{V: 1, Docs: q.Docs, Prefs: q.Prefs}); err != nil {
			return nil, 500, err
		}
		return map[string]any{"ok": true, "savedAt": time.Now().UnixMilli()}, 200, nil
	}
	return nil, 400, errors.New("acción no válida")
}

// ── Sesiones ──

type sessReq struct {
	Action string          `json:"action"` // list | save | saveas | open | import | delete
	Name   string          `json:"name"`
	Data   json.RawMessage `json:"data"`
	Path   string          `json:"path"`
	B64    string          `json:"b64"`
	Mode   string          `json:"mode"`
}

var reSessName = regexp.MustCompile(`[^\p{L}\p{N} _-]+`)

func sessFile(name string) string {
	n := strings.TrimSpace(reSessName.ReplaceAllString(name, "_"))
	if n == "" {
		n = "sesion_" + time.Now().Format("20060102_150405")
	}
	return clip(n, 60) + ".ocgsess"
}

func (a *api) sessions(q sessReq) (map[string]any, int, error) {
	k, err := a.dataKey()
	if err != nil {
		return nil, 423, err
	}
	dir := filepath.Join(a.core.Root, "sessions")
	switch q.Action {
	case "list":
		ents, _ := os.ReadDir(dir)
		type it struct {
			Name    string `json:"name"`
			Path    string `json:"path"`
			Size    int64  `json:"size"`
			Updated string `json:"updated"`
		}
		out := []it{}
		for _, e := range ents {
			if e.IsDir() || !strings.HasSuffix(e.Name(), ".ocgsess") {
				continue
			}
			inf, err := e.Info()
			if err != nil {
				continue
			}
			out = append(out, it{Name: strings.TrimSuffix(e.Name(), ".ocgsess"), Path: "sessions/" + e.Name(), Size: inf.Size(), Updated: inf.ModTime().Format(time.RFC3339)})
		}
		sort.Slice(out, func(i, j int) bool { return out[i].Updated > out[j].Updated })
		return map[string]any{"sessions": out}, 200, nil
	case "save", "saveas":
		if len(q.Data) == 0 || !json.Valid(q.Data) {
			return nil, 400, errors.New("sesión vacía")
		}
		blob, err := sealed.Seal(k, "session", q.Data)
		if err != nil {
			return nil, 500, err
		}
		name := sessFile(q.Name)
		if q.Action == "saveas" {
			target, cancelled, status, err := saveExternal(name, blob, q.Mode)
			if err != nil {
				return nil, status, err
			}
			return map[string]any{"saved": target, "cancelled": cancelled}, 200, nil
		}
		abs, err := a.core.SafePath("sessions/" + name)
		if err != nil {
			return nil, 400, err
		}
		if err := os.MkdirAll(dir, 0700); err != nil {
			return nil, 500, err
		}
		if err := os.WriteFile(abs, blob, 0600); err != nil {
			return nil, 500, err
		}
		return map[string]any{"saved": "sessions/" + name}, 200, nil
	case "open", "import":
		var blob []byte
		if q.Action == "open" {
			if !strings.HasPrefix(q.Path, "sessions/") || !strings.HasSuffix(q.Path, ".ocgsess") {
				return nil, 400, errors.New("ruta de sesión no válida")
			}
			abs, err := a.core.SafePath(q.Path)
			if err != nil {
				return nil, 400, err
			}
			if blob, err = os.ReadFile(abs); err != nil {
				return nil, 404, errors.New("no se encontró la sesión")
			}
		} else {
			if blob, err = base64.StdEncoding.DecodeString(q.B64); err != nil {
				return nil, 400, errors.New("archivo no válido")
			}
		}
		p, err := sealed.Open(k, "session", blob)
		if err != nil {
			return nil, 400, err
		}
		return map[string]any{"data": json.RawMessage(p)}, 200, nil
	case "delete":
		if !strings.HasPrefix(q.Path, "sessions/") || !strings.HasSuffix(q.Path, ".ocgsess") {
			return nil, 400, errors.New("ruta de sesión no válida")
		}
		abs, err := a.core.SafePath(q.Path)
		if err != nil {
			return nil, 400, err
		}
		if err := os.Remove(abs); err != nil {
			return nil, 404, fmt.Errorf("no se pudo borrar: %v", err)
		}
		return map[string]any{"ok": true}, 200, nil
	}
	return nil, 400, errors.New("acción no válida")
}

func (a *api) registerNotesSessions(mux *http.ServeMux) {
	mux.HandleFunc("/api/notes", jsonHandler(a, notesMaxBytes+(1<<20), a.notes))
	mux.HandleFunc("/api/sessions", jsonHandler(a, 4<<20, a.sessions))
}
