package main

// Registro interno en la base SQLite (solo backend): cada petición a la API con su cuerpo y su
// respuesta, los códigos generados, las etiquetas y los archivos que el programa escribe.
// No hay ninguna ruta de la API ni elemento de la interfaz que lo exponga.

import (
	"bufio"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"opencriptg.local/desktop/internal/label"
	"opencriptg.local/desktop/internal/store"
)

const (
	dbMaxBody = 4 << 20  // cuerpos mayores se guardan como huella SHA-256
	dbMaxFile = 16 << 20 // archivos mayores no se copian
)

// capWriter copia la respuesta (hasta un límite) mientras se envía.
type capWriter struct {
	http.ResponseWriter
	status int
	buf    bytes.Buffer
	n      int
	h      [32]byte
	sum    interface{ Write([]byte) (int, error) }
}

func (c *capWriter) WriteHeader(s int) { c.status = s; c.ResponseWriter.WriteHeader(s) }
func (c *capWriter) Write(b []byte) (int, error) {
	if c.status == 0 {
		c.status = 200
	}
	c.n += len(b)
	c.sum.Write(b)
	if c.buf.Len() < dbMaxBody {
		c.buf.Write(b[:min(len(b), dbMaxBody-c.buf.Len())])
	}
	return c.ResponseWriter.Write(b)
}
func (c *capWriter) Flush() {
	if f, ok := c.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}
func (c *capWriter) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	if h, ok := c.ResponseWriter.(http.Hijacker); ok {
		return h.Hijack()
	}
	return nil, nil, http.ErrNotSupported
}

func dbSkip(method, p string) bool {
	switch p {
	case "/api/session", "/api/lock/status", "/api/health", "/api/dbsearch": // lo que se escribe en el buscador no se guarda
		return true
	case "/api/files", "/api/catalog":
		return method == "GET"
	}
	return false
}

// redact quita contraseñas y frases de recuperación de un JSON.
func redact(v any) any {
	switch t := v.(type) {
	case map[string]any:
		for k, x := range t {
			lk := strings.ToLower(k)
			if strings.Contains(lk, "passphrase") || strings.Contains(lk, "password") || lk == "pin" {
				t[k] = "[redactado]"
				continue
			}
			if str, ok := x.(string); ok && len(str) > 64<<10 { // archivos en Base64: basta su huella
				t[k] = "[" + strconv.Itoa(len(str)) + " caracteres · sha256 " + digest([]byte(str))[:16] + "…]"
				continue
			}
			t[k] = redact(x)
		}
	case []any:
		for i := range t {
			t[i] = redact(t[i])
		}
	}
	return v
}

func digest(b []byte) string { h := sha256.Sum256(b); return hex.EncodeToString(h[:]) }

// dbWrap registra la petición en la base interna.
func (a *api) dbWrap(w http.ResponseWriter, r *http.Request, cp string, next func(http.ResponseWriter, *http.Request)) {
	if a.db == nil || !strings.HasPrefix(cp, "/api") || dbSkip(r.Method, cp) {
		next(w, r)
		return
	}
	start := time.Now()
	var reqRaw []byte
	big := false
	if r.Body != nil && r.Method != "GET" {
		reqRaw, _ = io.ReadAll(io.LimitReader(r.Body, 64<<20+1))
		if len(reqRaw) > 64<<20 { // muy grande: se reenvía entero y solo se guarda su huella parcial
			big = true
			r.Body = struct {
				io.Reader
				io.Closer
			}{io.MultiReader(bytes.NewReader(reqRaw), r.Body), r.Body}
		} else {
			r.Body.Close()
			r.Body = io.NopCloser(bytes.NewReader(reqRaw))
		}
	}
	cw := &capWriter{ResponseWriter: w, sum: sha256.New()}
	next(cw, r)
	ev := store.Event{TS: start, Method: r.Method, Path: cp, Status: cw.status, MS: time.Since(start).Milliseconds(), ReqBytes: len(reqRaw), ResBytes: cw.n, Note: map[string]any{}}
	if r.URL.RawQuery != "" && !strings.HasPrefix(cp, "/api/download/") {
		ev.Note["query"] = r.URL.RawQuery
	}
	var req map[string]any
	isJSON := len(reqRaw) > 0 && json.Unmarshal(reqRaw, &req) == nil
	if isJSON {
		if s, ok := req["action"].(string); ok {
			ev.Action = clip(s, 40)
		} else if s, ok := req["command"].(string); ok {
			if f := strings.Fields(s); len(f) > 0 {
				ev.Action = clip(strings.Join(f[:min(2, len(f))], " "), 40)
			}
		}
	}
	switch {
	case strings.HasPrefix(cp, "/api/lock/"):
		ev.Note["request"] = "[redactado: code de acceso]"
	case big:
		ev.Note["request"] = "más de 64 MB (no se copia)"
	case len(reqRaw) > dbMaxBody:
		ev.Note["requestSHA256"] = digest(reqRaw)
	case isJSON && cp == "/api/meetings" && (ev.Action == "transcribe" || ev.Action == "importText" || ev.Action == "saveNotes"):
		// audio y notas ya van cifrados en su tabla: en el registro basta la huella
		ev.Note["requestSHA256"] = digest(reqRaw)
	case isJSON && cp == "/api/mrn":
		// la MRN viaja en claro hacia el sello y desde la apertura: en el registro solo su huella
		ev.Note["requestSHA256"] = digest(reqRaw)
	case isJSON && cp == "/api/meetings" && ev.Action == "ask":
		ev.Note["request"] = "[consulta no guardada]"
	case isJSON && cp == "/api/sheets" && (ev.Action == "save" || ev.Action == "export"):
		// el libro ya va cifrado en su tabla: en el registro basta su huella
		ev.Note["requestSHA256"] = digest(reqRaw)
		ev.Note["sheet"] = req["id"]
	case isJSON:
		ev.Req, _ = json.Marshal(redact(req))
	case len(reqRaw) > 0:
		ev.Note["requestSHA256"] = digest(reqRaw)
	}
	resJSON := strings.Contains(cw.Header().Get("Content-Type"), "json") && cw.n <= dbMaxBody
	// vistas previas que se repiten en cada tecla: basta su huella (se pueden regenerar)
	preview := (cp == "/api/label" && ev.Action == "preview") || (cp == "/api/cipherline" && ev.Action == "generate") || cp == "/api/dbsearch" ||
		(cp == "/api/sheets" && (ev.Action == "get" || ev.Action == "new" || ev.Action == "import" || ev.Action == "fromDoc")) ||
		cp == "/api/mrn" ||
		(cp == "/api/meetings" && ev.Action != "list" && ev.Action != "status" && ev.Action != "export" && ev.Action != "delete")
	switch {
	case strings.HasPrefix(cp, "/api/lock/"):
		ev.Note["response"] = "[redactado]"
	case resJSON && !preview:
		ev.Res = append(json.RawMessage(nil), cw.buf.Bytes()...)
	case cw.n > 0:
		ev.Note["responseSHA256"] = hex.EncodeToString(cw.sum.(interface{ Sum([]byte) []byte }).Sum(nil))
		ev.Note["responseType"] = cw.Header().Get("Content-Type")
	}
	a.db.Log(ev)
	// archivos que la respuesta dice haber escrito
	if r.Method == "POST" && resJSON && cw.status < 300 {
		var res any
		if json.Unmarshal(cw.buf.Bytes(), &res) == nil {
			tool := strings.TrimPrefix(cp, "/api/")
			seen := map[string]bool{}
			dbFindPaths(res, "", func(p string) {
				if !seen[p] {
					seen[p] = true
					a.dbFile(tool, p, start)
				}
			})
		}
	}
}

func dbFindPaths(v any, key string, f func(string)) {
	switch t := v.(type) {
	case map[string]any:
		for k, x := range t {
			dbFindPaths(x, k, f)
		}
	case []any:
		for _, x := range t {
			dbFindPaths(x, key, f)
		}
	case string:
		switch key {
		case "path", "record", "saved", "external", "target", "file":
			if t != "" && len(t) < 1024 {
				f(t)
			}
		}
	}
}

// dbFile copia a la base un archivo del workspace o de Descargas.
func (a *api) dbFile(tool, p string, since time.Time) {
	var abs string
	if filepath.IsAbs(p) {
		c := filepath.Clean(p)
		ok := false
		for _, root := range []string{a.core.Root, downloadsDir(), a.core.OutputDir()} {
			if root == "" {
				continue
			}
			if rel, err := filepath.Rel(root, c); err == nil && !strings.HasPrefix(rel, "..") {
				ok = true
			}
		}
		if !ok {
			return
		}
		abs = c
	} else {
		s, err := a.core.SafePath(p)
		if err != nil {
			return
		}
		abs = s
	}
	st, err := os.Stat(abs)
	if err != nil || !st.Mode().IsRegular() || st.Size() > dbMaxFile {
		return
	}
	data, err := os.ReadFile(abs)
	if err != nil {
		return
	}
	a.db.AddFile(store.File{TS: time.Now(), Path: p, Tool: tool, Data: data})
	// archivos hermanos escritos en la misma operación (SVG, PDF, manifiestos…)
	if !filepath.IsAbs(p) {
		dir := filepath.Dir(abs)
		ents, err := os.ReadDir(dir)
		if err != nil || len(ents) > 200 {
			return
		}
		for _, e := range ents {
			if e.IsDir() || filepath.Join(dir, e.Name()) == abs {
				continue
			}
			fi, err := e.Info()
			if err != nil || fi.Size() > dbMaxFile || fi.ModTime().Before(since.Add(-time.Second)) {
				continue
			}
			if b, err := os.ReadFile(filepath.Join(dir, e.Name())); err == nil {
				a.db.AddFile(store.File{TS: time.Now(), Path: filepath.ToSlash(filepath.Join(filepath.Dir(p), e.Name())), Tool: tool, Data: b})
			}
		}
	}
}

// dbCodes registra códigos generados.
func (a *api) dbCodes(items []histEntry) {
	if a.db == nil {
		return
	}
	for _, it := range items {
		a.db.AddCode(store.Code{TS: time.Now(), Tool: it.Tool, Type: it.Type, Label: it.Label, Value: it.Value, Meta: it.Meta})
	}
}

// dbMigrate copia a la base lo que ya existía (historial y etiquetas) al primer desbloqueo.
func (a *api) dbMigrate() {
	var done string
	_ = a.db.SQL().QueryRow(`SELECT v FROM meta WHERE k='migrated'`).Scan(&done)
	if done == "1" {
		return
	}
	if h, _, err := a.histLoad(); err == nil {
		for _, it := range h.Items {
			ts, _ := time.Parse(time.RFC3339, it.TS)
			a.db.AddCode(store.Code{TS: ts, Tool: it.Tool, Type: it.Type, Label: it.Label, Value: it.Value, Meta: it.Meta})
		}
	}
	lbMu.Lock()
	st, _, err := a.lbLoad()
	lbMu.Unlock()
	if err == nil {
		for _, it := range st.Items {
			a.db.PutLabel(it.Label.Ref, it)
		}
	}
	_, _ = a.db.SQL().Exec(`INSERT OR REPLACE INTO meta(k, v) VALUES('migrated', '1')`)
}

var _ = label.Website
