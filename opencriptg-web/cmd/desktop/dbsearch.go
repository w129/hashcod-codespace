package main

// Buscador de la base interna: índice en memoria con el contenido ya descifrado (se crea al primer
// uso y se actualiza de forma incremental), búsqueda por palabras con filtros y detalle de cada registro.
// Solo responde con la sesión desbloqueada (pasa por el bloqueo de entrada y el token como el resto).

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"image/png"
	"net/http"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	desktop "opencriptg.local/desktop"
	"opencriptg.local/desktop/internal/label"
)

type dbsReq struct {
	Action string `json:"action"`
	Q      string `json:"q"`
	Kind   string `json:"kind"`
	Tool   string `json:"tool"`
	From   string `json:"from"`
	To     string `json:"to"`
	Offset int    `json:"offset"`
	Limit  int    `json:"limit"`
	ID     int64  `json:"id"`
	Mode   string `json:"mode"`
}

type dbItem struct {
	Kind   string `json:"kind"`
	ID     int64  `json:"id"`
	TS     string `json:"ts"`
	Tool   string `json:"tool"`
	Title  string `json:"title"`
	Sub    string `json:"sub"`
	Status int    `json:"status,omitempty"`
	Size   int    `json:"size,omitempty"`
	hay    string
}

type dbIndex struct {
	mu        sync.Mutex
	items     []*dbItem
	lastEv    int64
	lastCode  int64
	lastFile  int64
	labelsAt  time.Time
	labelKeys map[string]*dbItem
}

// index devuelve el índice de esta instancia (se crea al primer uso).
func (a *api) index() *dbIndex {
	a.idxOnce.Do(func() { a.idx = &dbIndex{labelKeys: map[string]*dbItem{}} })
	return a.idx
}

var dbFold = strings.NewReplacer("á", "a", "é", "e", "í", "i", "ó", "o", "ú", "u", "ü", "u", "ñ", "n")

func foldText(s string) string { return dbFold.Replace(strings.ToLower(s)) }

// toolName traduce la ruta de la API al nombre de la herramienta.
func toolName(p string) string {
	m := map[string]string{"label": "Etiquetas", "cipherline": "CipherLine", "history": "Historial", "batch": "Generador por lotes", "qr": "QR Vault",
		"notes": "Notas cifradas", "sessions": "Sesiones", "cev": "CEV", "pullinyec": "Pull inyec", "iad": "In Attack Done", "vb": "Vertical breakdown",
		"vault": "Archivo", "eoc": "EOC", "dvc": "DVC", "command": "Consola", "export": "Exportación", "export-content": "Exportación", "save": "Editor",
		"read": "Editor", "reveal": "Carpeta", "reveal-export": "Carpeta", "download": "Descargas", "download-ticket": "Descargas", "files": "Explorador",
		"lock": "Acceso", "dbsearch": "Buscador"}
	seg := strings.Split(strings.TrimPrefix(p, "/api/"), "/")[0]
	if n, ok := m[seg]; ok {
		return n
	}
	return seg
}

func jsonText(v any, max int) string {
	if v == nil {
		return ""
	}
	b, _ := json.Marshal(v)
	if len(b) > max {
		b = b[:max]
	}
	return string(b)
}

func humanSize(n int) string {
	switch {
	case n >= 1<<20:
		return fmt.Sprintf("%.1f MB", float64(n)/(1<<20))
	case n >= 1<<10:
		return fmt.Sprintf("%.1f KB", float64(n)/(1<<10))
	}
	return fmt.Sprintf("%d B", n)
}

func isTextFile(p string, data []byte) bool {
	switch strings.ToLower(filepath.Ext(p)) {
	case ".coffee", ".json", ".ocglabel", ".md", ".csv", ".txt", ".svg", ".js", ".ts", ".html", ".xml", ".ocgsess":
		return utf8.Valid(data)
	}
	return false
}

// refresh añade al índice lo nuevo de la base.
func (a *api) dbRefresh() error {
	if a.db == nil {
		return errors.New("la base interna no está disponible")
	}
	ix := a.index()
	ix.mu.Lock()
	defer ix.mu.Unlock()
	for {
		evs, err := a.db.EventsAfter(ix.lastEv, 500)
		if err != nil {
			return err
		}
		for _, e := range evs {
			ix.lastEv = e.ID
			if e.Path == "/api/dbsearch" { // registros de búsquedas de versiones anteriores
				continue
			}
			tool := toolName(e.Path)
			title := tool
			if e.Action != "" {
				title += " · " + e.Action
			}
			it := &dbItem{Kind: "event", ID: e.ID, TS: e.TS, Tool: tool, Title: title, Sub: fmt.Sprintf("%s %s · %d · %d ms", e.Method, e.Path, e.Status, e.MS), Status: e.Status, Size: e.ReqBytes + e.ResBytes}
			it.hay = foldText(strings.Join([]string{title, e.Path, e.Method, e.Action, fmt.Sprint(e.Status), jsonText(e.Payload["req"], 64<<10), jsonText(e.Payload["res"], 64<<10), jsonText(e.Payload["note"], 4<<10)}, " "))
			ix.items = append(ix.items, it)
			ix.lastEv = e.ID
		}
		if len(evs) < 500 {
			break
		}
	}
	for {
		cs, err := a.db.CodesAfter(ix.lastCode, 1000)
		if err != nil {
			return err
		}
		for _, c := range cs {
			title := c.Code.Label
			if title == "" {
				title = c.Code.Type
			}
			it := &dbItem{Kind: "code", ID: c.ID, TS: c.TS, Tool: c.Code.Tool, Title: title, Sub: strings.Trim(c.Code.Type+" · "+fmt.Sprint(len(c.Code.Value))+" caracteres", " ·"), Size: len(c.Code.Value)}
			it.hay = foldText(strings.Join([]string{title, c.Code.Tool, c.Code.Type, c.Code.Value, jsonText(c.Code.Meta, 4<<10)}, " "))
			ix.items = append(ix.items, it)
			ix.lastCode = c.ID
		}
		if len(cs) < 1000 {
			break
		}
	}
	for {
		fs, err := a.db.FilesAfter(ix.lastFile, 200)
		if err != nil {
			return err
		}
		for _, f := range fs {
			it := &dbItem{Kind: "file", ID: f.ID, TS: f.TS, Tool: toolName("/api/" + f.Tool), Title: path.Base(filepath.ToSlash(f.Path)), Sub: f.Path + " · " + humanSize(f.Size), Size: f.Size}
			text := ""
			if isTextFile(f.Path, f.Data) {
				text = string(f.Data[:min(len(f.Data), 128<<10)])
			}
			it.hay = foldText(strings.Join([]string{it.Title, f.Path, it.Tool, f.SHA256, text}, " "))
			ix.items = append(ix.items, it)
			ix.lastFile = f.ID
		}
		if len(fs) < 200 {
			break
		}
	}
	// etiquetas: pocas y se pueden actualizar (misma referencia), se releen enteras
	ls, err := a.db.Labels()
	if err != nil {
		return err
	}
	for _, l := range ls {
		var s label.Signed
		if json.Unmarshal(l.JSON, &s) != nil {
			continue
		}
		it, ok := ix.labelKeys[l.Ref]
		if !ok {
			it = &dbItem{Kind: "label", ID: l.ID}
			ix.labelKeys[l.Ref] = it
			ix.items = append(ix.items, it)
		}
		lb := s.Label
		it.TS, it.Tool, it.Title = l.TS, "Etiquetas", l.Ref
		it.Sub = strings.Join(nonEmpty(lb.Number, lb.City, lb.Route, lb.Date), " · ")
		it.hay = foldText(string(l.JSON))
	}
	return nil
}

func nonEmpty(s ...string) []string {
	var o []string
	for _, x := range s {
		if strings.TrimSpace(x) != "" {
			o = append(o, x)
		}
	}
	return o
}

func (a *api) dbsearch(q dbsReq) (map[string]any, int, error) {
	if a.db == nil {
		return nil, 503, errors.New("la base interna no está disponible")
	}
	a.db.Flush0()
	if err := a.dbRefresh(); err != nil {
		return nil, 500, err
	}
	switch q.Action {
	case "search":
		terms := strings.Fields(foldText(q.Q))
		a.index().mu.Lock()
		var res []*dbItem
		tools := map[string]int{}
		kinds := map[string]int{}
		for _, it := range a.index().items {
			if q.From != "" && it.TS < q.From {
				continue
			}
			if q.To != "" && it.TS > q.To+"T99" {
				continue
			}
			ok := true
			for _, t := range terms {
				if !strings.Contains(it.hay, t) {
					ok = false
					break
				}
			}
			if !ok {
				continue
			}
			if q.Kind == "" || q.Kind == "all" || q.Kind == it.Kind {
				tools[it.Tool]++
			}
			if q.Tool == "" || q.Tool == it.Tool {
				kinds[it.Kind]++
			}
			if (q.Kind != "" && q.Kind != "all" && q.Kind != it.Kind) || (q.Tool != "" && q.Tool != it.Tool) {
				continue
			}
			res = append(res, it)
		}
		a.index().mu.Unlock()
		sort.SliceStable(res, func(i, j int) bool { return res[i].TS > res[j].TS })
		total := len(res)
		if q.Limit <= 0 || q.Limit > 200 {
			q.Limit = 60
		}
		if q.Offset < 0 || q.Offset > total {
			q.Offset = 0
		}
		page := res[q.Offset:min(total, q.Offset+q.Limit)]
		out := make([]map[string]any, len(page))
		for i, it := range page {
			out[i] = map[string]any{"kind": it.Kind, "id": it.ID, "ts": it.TS, "tool": it.Tool, "title": it.Title, "sub": it.Sub, "status": it.Status, "size": it.Size}
		}
		return map[string]any{"items": out, "total": total, "tools": tools, "kinds": kinds}, 200, nil
	case "stats":
		n, cerr := a.db.VerifyChain()
		st := map[string]any{"counts": a.db.Stats(), "chainEvents": n, "chainOk": cerr == nil, "bytes": a.db.Size(a.privatePath("ocg-data.db"))}
		if cerr != nil {
			st["chainError"] = cerr.Error()
		}
		return st, 200, nil
	case "get":
		return a.dbGet(q)
	case "export":
		if q.Kind != "file" {
			return nil, 400, errors.New("solo se pueden recuperar archivos")
		}
		f, err := a.db.File(q.ID)
		if err != nil {
			return nil, 404, err
		}
		target, cancelled, status, err := saveExternal(path.Base(filepath.ToSlash(f.Path)), f.Data, q.Mode)
		if err != nil {
			return nil, status, err
		}
		return map[string]any{"saved": target, "cancelled": cancelled}, 200, nil
	}
	return nil, 400, errors.New("acción no válida")
}

func (a *api) dbGet(q dbsReq) (map[string]any, int, error) {
	switch q.Kind {
	case "event":
		evs, err := a.db.EventsAfter(q.ID-1, 1)
		if err != nil || len(evs) == 0 || evs[0].ID != q.ID {
			return nil, 404, errors.New("registro no encontrado")
		}
		e := evs[0]
		pretty := func(v any) string {
			if v == nil {
				return ""
			}
			b, _ := json.MarshalIndent(shortenLong(v), "", "  ")
			if len(b) > 200<<10 {
				return string(b[:200<<10]) + "\n… (recortado para mostrarlo)"
			}
			return string(b)
		}
		return map[string]any{"kind": "event", "id": e.ID, "ts": e.TS, "tool": toolName(e.Path), "method": e.Method, "path": e.Path, "action": e.Action, "status": e.Status, "ms": e.MS,
			"reqBytes": e.ReqBytes, "resBytes": e.ResBytes, "request": pretty(e.Payload["req"]), "response": pretty(e.Payload["res"]), "note": e.Payload["note"]}, 200, nil
	case "code":
		cs, err := a.db.CodesAfter(q.ID-1, 1)
		if err != nil || len(cs) == 0 || cs[0].ID != q.ID {
			return nil, 404, errors.New("código no encontrado")
		}
		c := cs[0]
		return map[string]any{"kind": "code", "id": c.ID, "ts": c.TS, "tool": c.Code.Tool, "type": c.Code.Type, "label": c.Code.Label, "value": c.Code.Value, "meta": c.Code.Meta}, 200, nil
	case "label":
		ls, err := a.db.Labels()
		if err != nil {
			return nil, 500, err
		}
		for _, l := range ls {
			if l.ID != q.ID {
				continue
			}
			var s label.Signed
			if err := json.Unmarshal(l.JSON, &s); err != nil {
				return nil, 500, err
			}
			res := map[string]any{"kind": "label", "id": l.ID, "ts": l.TS, "ref": l.Ref, "signed": s, "valid": s.Verify()}
			logo, _ := desktop.WebAssets.ReadFile("web/opencriptg-mark.png")
			if d, err := label.Build(&s, logo); err == nil {
				res["preview"] = "data:image/svg+xml;base64," + base64.StdEncoding.EncodeToString([]byte(d.SVG()))
			}
			return res, 200, nil
		}
		return nil, 404, errors.New("etiqueta no encontrada")
	case "file":
		f, err := a.db.File(q.ID)
		if err != nil {
			return nil, 404, err
		}
		res := map[string]any{"kind": "file", "id": f.ID, "ts": f.TS, "tool": toolName("/api/" + f.Tool), "path": f.Path, "size": f.Size, "sha256": f.SHA256}
		ext := strings.ToLower(filepath.Ext(f.Path))
		switch {
		case ext == ".png" && bytes.HasPrefix(f.Data, []byte("\x89PNG")):
			res["image"] = "data:image/png;base64," + base64.StdEncoding.EncodeToString(f.Data)
		case ext == ".svg" && utf8.Valid(f.Data):
			res["image"] = "data:image/svg+xml;base64," + base64.StdEncoding.EncodeToString(f.Data)
		case ext == ".pdf":
			if img, err := label.RasterizePDF(f.Data, 110); err == nil {
				var buf bytes.Buffer
				if err := png.Encode(&buf, img); err == nil {
					res["image"] = "data:image/png;base64," + base64.StdEncoding.EncodeToString(buf.Bytes())
					res["imageNote"] = "Vista del dibujo vectorial del PDF (sin textos)"
				}
			}
		case isTextFile(f.Path, f.Data):
			t := string(f.Data)
			if len(t) > 200<<10 {
				t = t[:200<<10] + "\n… (recortado para mostrarlo)"
			}
			res["text"] = t
		}
		return res, 200, nil
	}
	return nil, 400, errors.New("tipo no válido")
}

func (a *api) registerDBSearch(mux *http.ServeMux) {
	mux.HandleFunc("/api/dbsearch", jsonHandler(a, 64<<10, a.dbsearch))
}

// shortenLong resume en pantalla los valores muy largos (archivos e imágenes en Base64, SVG…).
func shortenLong(v any) any {
	switch t := v.(type) {
	case map[string]any:
		o := make(map[string]any, len(t))
		for k, x := range t {
			o[k] = shortenLong(x)
		}
		return o
	case []any:
		o := make([]any, len(t))
		for i, x := range t {
			o[i] = shortenLong(x)
		}
		return o
	case string:
		if len(t) > 600 {
			kind := "texto"
			switch {
			case strings.HasPrefix(t, "data:"):
				kind = strings.SplitN(strings.TrimPrefix(t, "data:"), ";", 2)[0]
			case strings.HasPrefix(t, "<svg"):
				kind = "SVG"
			}
			return fmt.Sprintf("%s… [%s · %s en total]", t[:120], kind, humanSize(len(t)))
		}
	}
	return v
}
