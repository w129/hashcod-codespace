package main

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"

	"log"
	"net/http"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Engine junta la tabla versionada, el bus de eventos y los programas aparte.
type Engine struct {
	store Store
	table *Table
	bus   *Bus
	tools Tools
	mu    sync.Mutex
	stats map[string]int64 // códigos recibidos por cuenta (suscriptor de estadísticas)
	idxMu sync.Mutex
	index map[string]string // cuenta → HEAD con el que se armó el último índice (el suscriptor del índice lo invalida)
}

func NewEngine(store Store, tools Tools) *Engine {
	e := &Engine{store: store, table: NewTable(store), tools: tools, stats: map[string]int64{}, index: map[string]string{}}
	e.bus = NewBus(func(sub string, ev Event, err error) {
		log.Printf("evento %s → %s agotó reintentos: %v", ev.Topic, sub, err)
	})
	// Escritor de Códigos: dos trabajadores compiten por la cola; un conflicto de escritura se reintenta con espera.
	e.bus.Subscribe("code.issued", "codes-writer", 2, 4, 25*time.Millisecond, func(ctx context.Context, ev Event) error {
		if ev.Code == nil || ev.seal == nil {
			return errPermanent
		}
		_, _, err := e.table.Commit(ctx, ev.Acct, ev.seal, "code", func(st *State) ([]Op, error) {
			return []Op{{Op: "add_code", Code: ev.Code}}, nil
		})
		return err
	})
	e.bus.Subscribe("code.issued", "stats", 1, 2, 10*time.Millisecond, func(_ context.Context, ev Event) error {
		e.mu.Lock()
		e.stats[ev.Acct]++
		e.mu.Unlock()
		return nil
	})
	invalidate := func(_ context.Context, ev Event) error {
		e.idxMu.Lock()
		delete(e.index, ev.Acct)
		e.idxMu.Unlock()
		return nil
	}
	e.bus.Subscribe("code.issued", "search-index", 1, 2, 10*time.Millisecond, invalidate)
	e.bus.Subscribe("page.changed", "search-index", 1, 2, 10*time.Millisecond, invalidate)
	return e
}

func (e *Engine) Close() { e.bus.Close(); e.store.Close() }

// ---- HTTP ----

type reqCtx struct {
	acct string
	seal *sealer
}

const maxBody = 10 << 20

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store, private")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]any{"ok": false, "error": msg})
}

// account lee la cuenta y su clave que Caddy copió de la puerta del gateway de Rust (/api/notes-gate, forward_auth). Solo
// Caddy y el gateway pueden llegar aquí: el servidor exige un certificado de cliente de la CA local (TLS mutuo) y Caddy borra
// esas cabeceras si las manda el navegador.
func account(r *http.Request) (*reqCtx, error) {
	acct := r.Header.Get("X-Notes-Acct")
	key, err := base64.StdEncoding.DecodeString(r.Header.Get("X-Notes-Key"))
	if !acctRe(acct) || err != nil || len(key) != 32 {
		return nil, errors.New("sin cuenta")
	}
	s, err := newSealer(key)
	if err != nil {
		return nil, err
	}
	return &reqCtx{acct: acct, seal: s}, nil
}

func (e *Engine) Handler() http.Handler {
	mux := http.NewServeMux()
	h := func(pattern string, fn func(http.ResponseWriter, *http.Request, *reqCtx)) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			rc, err := account(r)
			if err != nil {
				fail(w, http.StatusUnauthorized, "Inicia sesión en tu cuenta de Hashcod para usar Notas.")
				return
			}
			if r.Method != http.MethodGet && !strings.EqualFold(r.Header.Get("X-Requested-With"), "XMLHttpRequest") {
				fail(w, http.StatusForbidden, "Petición de otro sitio.")
				return
			}
			r.Body = http.MaxBytesReader(w, r.Body, maxBody)
			fn(w, r, rc)
		})
	}
	h("GET /api/notes/workspace", e.hWorkspace)
	h("GET /api/notes/page", e.hGetPage)
	h("PUT /api/notes/page", e.hPutPage)
	h("POST /api/notes/purge", e.hPurge)
	h("GET /api/notes/history", e.hHistory)
	h("GET /api/notes/version", e.hVersion)
	h("POST /api/notes/restore", e.hRestore)
	h("POST /api/notes/rollback", e.hRollback)
	h("GET /api/notes/search", e.hSearch)
	h("GET /api/notes/diff", e.hDiff)
	h("POST /api/notes/import", e.hImport)
	h("GET /api/notes/audit", e.hAudit)
	h("POST /api/notes/export", e.hExport)
	h("GET /api/notes/embed", e.hEmbed)
	h("GET /api/notes/events", e.hEvents)
	h("POST /api/notes/internal/code", e.hInternalCode)
	mux.HandleFunc("GET /api/notes/healthz", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, 200, map[string]any{"ok": true, "tools": e.toolStatus()})
	})
	return mux
}

// gatewayCN es el nombre del certificado de cliente del gateway de Rust (scripts/notes-tls.sh). El de Caddy es otro, así que una
// petición del navegador que Caddy pase a /api/notes/internal/* nunca entra aunque lleve la sesión de su cuenta.
const gatewayCN = "hashcod-gateway"

func fromGateway(r *http.Request) bool {
	return r.TLS != nil && len(r.TLS.PeerCertificates) > 0 && r.TLS.PeerCertificates[0].Subject.CommonName == gatewayCN
}

// hInternalCode: al terminar una subida de Hashcod Send, el gateway deja el código aquí (con la cuenta y su clave de esa
// petición). Pasa por la bandeja de salida como cualquier evento: se cifra, se publica y, si falla, se reintenta al abrir Notas.
func (e *Engine) hInternalCode(w http.ResponseWriter, r *http.Request, rc *reqCtx) {
	if !fromGateway(r) {
		fail(w, http.StatusForbidden, "Solo el gateway puede guardar códigos.")
		return
	}
	var c codeIssued
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&c); err != nil || !codeRe.MatchString(c.Code) {
		fail(w, http.StatusBadRequest, "Código inválido.")
		return
	}
	plain, _ := json.Marshal(c)
	if err := e.store.PushOutbox(r.Context(), rc.acct, "code.issued", rc.seal.sealOutbox(rc.acct, plain)); err != nil {
		log.Printf("outbox push: %v", err)
		fail(w, http.StatusServiceUnavailable, "No se pudo guardar el código.")
		return
	}
	n, err := e.Drain(r.Context(), rc.acct, rc.seal)
	if err != nil {
		log.Printf("drain: %v", err)
	}
	writeJSON(w, 200, map[string]any{"ok": true, "applied": n})
}

func (e *Engine) toolStatus() map[string]bool {
	return map[string]bool{
		"index": available(e.tools.IndexBin), "audit": e.tools.AuditAvailable(), "export": available(e.tools.ExportBin),
		"video": available(e.tools.YtdlpBin),
	}
}

func headInfo(m *Manifest) map[string]any {
	if m == nil {
		return map[string]any{"id": "", "seq": 0}
	}
	return map[string]any{"id": m.ID, "seq": m.Seq, "at": m.At}
}

func (e *Engine) hWorkspace(w http.ResponseWriter, r *http.Request, rc *reqCtx) {
	applied, err := e.Drain(r.Context(), rc.acct, rc.seal)
	if err != nil {
		log.Printf("drain: %v", err)
	}
	head, st, err := e.table.Load(r.Context(), rc.acct, rc.seal)
	if err != nil {
		log.Printf("load: %v", err)
		fail(w, 500, "No se pudieron leer tus notas.")
		return
	}
	writeJSON(w, 200, map[string]any{"ok": true, "pages": st.Summaries(), "head": headInfo(head), "newCodes": applied, "tools": e.toolStatus()})
}

func (e *Engine) hGetPage(w http.ResponseWriter, r *http.Request, rc *reqCtx) {
	id := r.URL.Query().Get("id")
	head, st, err := e.table.Load(r.Context(), rc.acct, rc.seal)
	if err != nil {
		fail(w, 500, "No se pudieron leer tus notas.")
		return
	}
	p := st.Pages[id]
	if p == nil {
		fail(w, 404, "Esa página no existe.")
		return
	}
	writeJSON(w, 200, map[string]any{"ok": true, "page": p, "head": headInfo(head)})
}

func decode(r *http.Request, v any) error {
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	return dec.Decode(v)
}

func (e *Engine) commitErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, errInvalid):
		fail(w, 400, strings.TrimPrefix(err.Error(), "invalid: "))
	case errors.Is(err, ErrConflict):
		fail(w, 409, "Otra pestaña guardó a la vez. Vuelve a intentarlo.")
	case errors.Is(err, ErrNotFound):
		fail(w, 404, "No existe.")
	default:
		log.Printf("commit: %v", err)
		fail(w, 500, "No se pudo guardar.")
	}
}

func (e *Engine) afterCommit(rc *reqCtx, m *Manifest, pages ...string) {
	e.bus.Publish(context.Background(), Event{Topic: "page.changed", Acct: rc.acct, Pages: pages})
	if m != nil && m.Seq%60 == 0 {
		go func(s *sealer) { // vacuum de vez en cuando, con la clave de esta petición y tiempo límite
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()
			if n, err := e.table.Vacuum(ctx, rc.acct, s, keepVersions); err != nil {
				log.Printf("vacuum: %v", err)
			} else if n > 0 {
				log.Printf("vacuum: %d objetos borrados", n)
			}
		}(rc.seal)
	}
}

func (e *Engine) hPutPage(w http.ResponseWriter, r *http.Request, rc *reqCtx) {
	var body struct {
		Page *Page `json:"page"`
	}
	if err := decode(r, &body); err != nil || body.Page == nil {
		fail(w, 400, "Página inválida.")
		return
	}
	var saved *Page
	m, _, err := e.table.Commit(r.Context(), rc.acct, rc.seal, "edit", func(st *State) ([]Op, error) {
		p := *body.Page
		prev := st.Pages[p.ID]
		if prev == nil && len(st.Pages) >= maxPages {
			return nil, invalid("llegaste al máximo de %d páginas", maxPages)
		}
		if err := normalizePage(&p, prev, time.Now().UnixMilli()); err != nil {
			return nil, err
		}
		if p.Parent != "" && st.Pages[p.Parent] == nil {
			p.Parent = ""
		}
		if p.Parent != "" && createsCycle(st, p.ID, p.Parent) {
			return nil, invalid("una página no puede estar dentro de sí misma")
		}
		saved = &p
		return []Op{{Op: "put_page", Page: &p}}, nil
	})
	if err != nil {
		e.commitErr(w, err)
		return
	}
	e.afterCommit(rc, m, saved.ID)
	writeJSON(w, 200, map[string]any{"ok": true, "page": saved, "head": headInfo(m)})
}

func createsCycle(st *State, id, parent string) bool {
	for n := 0; parent != "" && n < 64; n++ {
		if parent == id {
			return true
		}
		p := st.Pages[parent]
		if p == nil {
			return false
		}
		parent = p.Parent
	}
	return false
}

func (e *Engine) hPurge(w http.ResponseWriter, r *http.Request, rc *reqCtx) {
	var body struct {
		ID string `json:"id"`
	}
	if err := decode(r, &body); err != nil || !idRe.MatchString(body.ID) {
		fail(w, 400, "Página inválida.")
		return
	}
	var gone []string
	m, _, err := e.table.Commit(r.Context(), rc.acct, rc.seal, "edit", func(st *State) ([]Op, error) {
		p := st.Pages[body.ID]
		if p == nil {
			return nil, ErrNotFound
		}
		if !p.Trashed {
			return nil, invalid("primero manda la página a la papelera")
		}
		// La página y todas las que cuelgan de ella.
		gone = []string{body.ID}
		for i := 0; i < len(gone); i++ {
			for _, q := range st.Pages {
				if q.Parent == gone[i] {
					gone = append(gone, q.ID)
				}
			}
		}
		ops := make([]Op, len(gone))
		for i, id := range gone {
			ops[i] = Op{Op: "purge_page", ID: id}
		}
		return ops, nil
	})
	if err != nil {
		e.commitErr(w, err)
		return
	}
	e.afterCommit(rc, m, gone...)
	writeJSON(w, 200, map[string]any{"ok": true, "purged": gone, "head": headInfo(m)})
}

func (e *Engine) hHistory(w http.ResponseWriter, r *http.Request, rc *reqCtx) {
	page := r.URL.Query().Get("page")
	if page != "" && !idRe.MatchString(page) {
		fail(w, 400, "Página inválida.")
		return
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 || limit > 200 {
		limit = 60
	}
	v, err := e.table.History(r.Context(), rc.acct, rc.seal, page, limit)
	if err != nil {
		fail(w, 500, "No se pudo leer el historial.")
		return
	}
	writeJSON(w, 200, map[string]any{"ok": true, "versions": v})
}

func (e *Engine) pageAt(r *http.Request, rc *reqCtx, version, page string) (*Page, error) {
	st, err := e.table.StateAt(r.Context(), rc.acct, rc.seal, version)
	if err != nil {
		return nil, err
	}
	p := st.Pages[page]
	if p == nil {
		return nil, ErrNotFound
	}
	return p, nil
}

func (e *Engine) hVersion(w http.ResponseWriter, r *http.Request, rc *reqCtx) {
	p, err := e.pageAt(r, rc, r.URL.Query().Get("id"), r.URL.Query().Get("page"))
	if err != nil {
		fail(w, 404, "Esa versión ya no existe.")
		return
	}
	writeJSON(w, 200, map[string]any{"ok": true, "page": p})
}

func (e *Engine) hRestore(w http.ResponseWriter, r *http.Request, rc *reqCtx) {
	var body struct {
		Version string `json:"version"`
		Page    string `json:"page"`
	}
	if err := decode(r, &body); err != nil {
		fail(w, 400, "Petición inválida.")
		return
	}
	old, err := e.pageAt(r, rc, body.Version, body.Page)
	if err != nil {
		fail(w, 404, "Esa versión ya no existe.")
		return
	}
	var saved *Page
	m, _, err := e.table.Commit(r.Context(), rc.acct, rc.seal, "restore", func(st *State) ([]Op, error) {
		p := *old
		p.Updated = time.Now().UnixMilli()
		if cur := st.Pages[p.ID]; cur != nil {
			p.Codes = cur.Codes // los códigos no viajan en el tiempo: los nuevos se quedan
		}
		saved = &p
		return []Op{{Op: "put_page", Page: &p}}, nil
	})
	if err != nil {
		e.commitErr(w, err)
		return
	}
	e.afterCommit(rc, m, saved.ID)
	writeJSON(w, 200, map[string]any{"ok": true, "page": saved, "head": headInfo(m)})
}

func (e *Engine) hRollback(w http.ResponseWriter, r *http.Request, rc *reqCtx) {
	var body struct {
		Version string `json:"version"`
	}
	if err := decode(r, &body); err != nil || !validKey("man/"+body.Version) {
		fail(w, 400, "Versión inválida.")
		return
	}
	m, err := e.table.Rollback(r.Context(), rc.acct, rc.seal, body.Version)
	if err != nil {
		e.commitErr(w, err)
		return
	}
	e.afterCommit(rc, m)
	writeJSON(w, 200, map[string]any{"ok": true, "head": headInfo(m)})
}

func pageText(p *Page) string {
	var b strings.Builder
	for _, bl := range p.Blocks {
		t := blockPlain(bl)
		if t != "" {
			b.WriteString(t)
			b.WriteByte('\n')
		}
	}
	for _, c := range p.Codes {
		b.WriteString(c.Code + " " + strings.Join(c.Names, " ") + "\n")
	}
	return b.String()
}

func (e *Engine) hSearch(w http.ResponseWriter, r *http.Request, rc *reqCtx) {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if q == "" || len(q) > 200 {
		writeJSON(w, 200, map[string]any{"ok": true, "hits": []SearchHit{}})
		return
	}
	head, st, err := e.table.Load(r.Context(), rc.acct, rc.seal)
	if err != nil {
		fail(w, 500, "No se pudieron leer tus notas.")
		return
	}
	docs := make([]SearchDoc, 0, len(st.Pages))
	for _, p := range st.Pages {
		if !p.Trashed {
			docs = append(docs, SearchDoc{ID: p.ID, Title: p.Title, Text: pageText(p)})
		}
	}
	hits, err := e.tools.Search(r.Context(), q, docs)
	engine := "rust-bm25"
	if err != nil {
		if !errors.Is(err, ErrToolMissing) {
			log.Printf("search: %v", err)
		}
		hits, engine = simpleSearch(q, docs), "go-simple"
	}
	if head != nil {
		e.idxMu.Lock()
		e.index[rc.acct] = head.ID
		e.idxMu.Unlock()
	}
	writeJSON(w, 200, map[string]any{"ok": true, "hits": hits, "engine": engine})
}

// simpleSearch: respaldo si falta el programa en Rust; lo dice la respuesta ("engine": "go-simple").
func simpleSearch(q string, docs []SearchDoc) []SearchHit {
	terms := strings.Fields(strings.ToLower(q))
	var hits []SearchHit
	for _, d := range docs {
		title, text := strings.ToLower(d.Title), strings.ToLower(d.Text)
		score := 0.0
		for _, t := range terms {
			score += 3*float64(strings.Count(title, t)) + float64(strings.Count(text, t))
		}
		if score > 0 {
			snip := d.Text
			if i := strings.Index(text, terms[0]); i > 40 {
				snip = "…" + d.Text[i-40:]
			}
			hits = append(hits, SearchHit{ID: d.ID, Score: score, Snippet: clipRunes(snip, 160)})
		}
	}
	sort.Slice(hits, func(i, j int) bool { return hits[i].Score > hits[j].Score })
	if len(hits) > 30 {
		hits = hits[:30]
	}
	return hits
}

func (e *Engine) hDiff(w http.ResponseWriter, r *http.Request, rc *reqCtx) {
	page := r.URL.Query().Get("page")
	old, err := e.pageAt(r, rc, r.URL.Query().Get("version"), page)
	if err != nil {
		fail(w, 404, "Esa versión ya no existe.")
		return
	}
	_, st, err := e.table.Load(r.Context(), rc.acct, rc.seal)
	if err != nil {
		fail(w, 500, "No se pudieron leer tus notas.")
		return
	}
	cur := ""
	if p := st.Pages[page]; p != nil {
		cur = p.Title + "\n" + pageText(p)
	}
	d, err := e.tools.Diff(r.Context(), old.Title+"\n"+pageText(old), cur)
	if err != nil {
		fail(w, 503, "Comparar versiones no está disponible ahora.")
		return
	}
	writeJSON(w, 200, map[string]any{"ok": true, "diff": d})
}

func (e *Engine) hImport(w http.ResponseWriter, r *http.Request, rc *reqCtx) {
	var body struct {
		ID       string `json:"id"`
		Title    string `json:"title"`
		Parent   string `json:"parent"`
		Markdown string `json:"markdown"`
	}
	if err := decode(r, &body); err != nil || len(body.Markdown) > 2<<20 {
		fail(w, 400, "Archivo inválido (máximo 2 MB de Markdown).")
		return
	}
	blocks, err := e.tools.Markdown(r.Context(), body.Markdown)
	if err != nil {
		log.Printf("md2blocks: %v", err)
		fail(w, 503, "Importar Markdown no está disponible ahora.")
		return
	}
	var saved *Page
	m, _, err := e.table.Commit(r.Context(), rc.acct, rc.seal, "edit", func(st *State) ([]Op, error) {
		if len(st.Pages) >= maxPages {
			return nil, invalid("llegaste al máximo de %d páginas", maxPages)
		}
		p := Page{ID: body.ID, Parent: body.Parent, Title: body.Title, Icon: "📄", Order: float64(time.Now().UnixMilli()), Blocks: blocks}
		if st.Pages[p.ID] != nil {
			return nil, invalid("ya existe una página con ese id")
		}
		if err := normalizePage(&p, nil, time.Now().UnixMilli()); err != nil {
			return nil, err
		}
		if p.Parent != "" && st.Pages[p.Parent] == nil {
			p.Parent = ""
		}
		saved = &p
		return []Op{{Op: "put_page", Page: &p}}, nil
	})
	if err != nil {
		e.commitErr(w, err)
		return
	}
	e.afterCommit(rc, m, saved.ID)
	writeJSON(w, 200, map[string]any{"ok": true, "page": saved, "head": headInfo(m)})
}

func (e *Engine) audit(ctx context.Context, rc *reqCtx) (*AuditReport, error) {
	in, err := e.table.AuditInput(ctx, rc.acct, rc.seal, keepVersions)
	if err != nil {
		return nil, err
	}
	return e.tools.Audit(ctx, in)
}

func (e *Engine) hAudit(w http.ResponseWriter, r *http.Request, rc *reqCtx) {
	rep, err := e.audit(r.Context(), rc)
	if err != nil {
		log.Printf("audit: %v", err)
		fail(w, 503, "La auditoría no está disponible ahora.")
		return
	}
	writeJSON(w, 200, map[string]any{"ok": true, "audit": rep})
}

// hExport: saga orquestada. 1) instantánea en un archivo temporal, 2) auditoría (si la cadena está rota no se exporta),
// 3) render en C# a .zip. Si un paso falla, se deshacen los anteriores (se borran los temporales).
func (e *Engine) hExport(w http.ResponseWriter, r *http.Request, rc *reqCtx) {
	var tmp *os.File
	var zip []byte
	var rep *AuditReport
	steps := []SagaStep{
		{Name: "snapshot", Do: func(ctx context.Context) error {
			_, st, err := e.table.Load(ctx, rc.acct, rc.seal)
			if err != nil {
				return err
			}
			pages := make([]*Page, 0, len(st.Pages))
			for _, p := range st.Pages {
				if !p.Trashed {
					pages = append(pages, p)
				}
			}
			sort.Slice(pages, func(i, j int) bool { return pages[i].Order < pages[j].Order })
			raw, _ := json.Marshal(map[string]any{"exported": time.Now().UTC().Format(time.RFC3339), "pages": pages})
			tmp, err = os.CreateTemp("", "notes-export-*.json")
			if err != nil {
				return err
			}
			_, err = tmp.Write(raw)
			return err
		}, Undo: func(context.Context) error {
			if tmp != nil {
				tmp.Close()
				return os.Remove(tmp.Name())
			}
			return nil
		}},
		{Name: "audit", Do: func(ctx context.Context) error {
			var err error
			rep, err = e.audit(ctx, rc)
			if errors.Is(err, ErrToolMissing) {
				return nil // sin Java instalado se exporta igual; la respuesta lo dice (X-Notes-Audit: unavailable)
			}
			if err != nil {
				return err
			}
			if !rep.OK {
				return fmt.Errorf("la auditoría encontró problemas: %s", strings.Join(rep.Errors, "; "))
			}
			return nil
		}},
		{Name: "render", Do: func(ctx context.Context) error {
			raw, err := os.ReadFile(tmp.Name())
			if err != nil {
				return err
			}
			zip, err = e.tools.Export(ctx, raw)
			return err
		}},
	}
	err := RunSaga(r.Context(), steps)
	if tmp != nil {
		tmp.Close()
		os.Remove(tmp.Name())
	}
	if err != nil {
		log.Printf("export: %v", err)
		var se *SagaError
		if errors.As(err, &se) && se.Step == "render" && errors.Is(se.Err, ErrToolMissing) {
			fail(w, 503, "Exportar no está disponible en esta instalación.")
			return
		}
		fail(w, 500, "No se pudo exportar: "+err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", `attachment; filename="hashcod-notas-`+time.Now().Format("2006-01-02")+`.zip"`)
	w.Header().Set("Cache-Control", "no-store, private")
	if rep == nil {
		w.Header().Set("X-Notes-Audit", "unavailable")
	} else {
		w.Header().Set("X-Notes-Audit", "ok")
	}
	_, _ = w.Write(zip)
}

func (e *Engine) hEmbed(w http.ResponseWriter, r *http.Request, rc *reqCtx) {
	meta, err := e.tools.Video(r.Context(), r.URL.Query().Get("url"))
	if errors.Is(err, errInvalid) {
		fail(w, 400, "Solo enlaces https de YouTube o Vimeo.")
		return
	}
	if err != nil {
		log.Printf("video: %v", err)
	}
	writeJSON(w, 200, map[string]any{"ok": true, "video": meta, "complete": err == nil})
}

func (e *Engine) hEvents(w http.ResponseWriter, r *http.Request, rc *reqCtx) {
	dlq, _ := e.store.List(r.Context(), rc.acct, "dlq/")
	e.mu.Lock()
	n := e.stats[rc.acct]
	e.mu.Unlock()
	writeJSON(w, 200, map[string]any{"ok": true, "subscribers": e.bus.Stats(), "deadLetters": len(dlq), "codesThisRun": n})
}

// ---- TLS mutuo ----

// TLSConfig: el servidor solo habla https y solo con quien presente un certificado firmado por la CA local (Caddy).
func TLSConfig(certFile, keyFile, clientCA string) (*tls.Config, error) {
	cert, err := tls.LoadX509KeyPair(certFile, keyFile)
	if err != nil {
		return nil, err
	}
	pem, err := os.ReadFile(clientCA)
	if err != nil {
		return nil, err
	}
	pool := x509.NewCertPool()
	if !pool.AppendCertsFromPEM(pem) {
		return nil, errors.New("CA de clientes inválida")
	}
	return &tls.Config{
		MinVersion:   tls.VersionTLS13,
		Certificates: []tls.Certificate{cert},
		ClientCAs:    pool,
		ClientAuth:   tls.RequireAndVerifyClientCert,
	}, nil
}
