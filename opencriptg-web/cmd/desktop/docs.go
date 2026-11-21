package main

// Documentos → Markdown: conversión, biblioteca cifrada y detección de coincidencias entre documentos.

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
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

	"opencriptg.local/desktop/internal/docmd"
	"opencriptg.local/desktop/internal/store"
)

type docReq struct {
	Action  string  `json:"action"`
	Name    string  `json:"name"`
	Data    string  `json:"data"`
	OCRText string  `json:"ocrText"`
	OCRConf float64 `json:"ocrConf"`
	ID      int64   `json:"id"`
	A       int64   `json:"a"`
	B       int64   `json:"b"`
	Q       string  `json:"q"`
	Mode    string  `json:"mode"`
}

type docItem struct {
	rec     store.DocRecord
	fp      docmd.Fingerprint
	tf      docmd.Vec // términos (1 + ln tf)
	sim     uint64    // SimHash
	matches int
}

func newDocItem(r store.DocRecord, fp docmd.Fingerprint) *docItem {
	tf := docmd.TermVec(r.Markdown)
	return &docItem{rec: r, fp: fp, tf: tf, sim: docmd.SimHash(tf)}
}

// idf de la biblioteca (y de un documento extra que aún no está en ella)
func (ix *docIndex) idf(extra docmd.Vec) map[string]float64 {
	vs := make([]docmd.Vec, 0, len(ix.items)+1)
	for _, it := range ix.items {
		vs = append(vs, it.tf)
	}
	if extra != nil {
		vs = append(vs, extra)
	}
	return docmd.IDF(vs)
}

type docIndex struct {
	mu     sync.Mutex
	loaded bool
	items  []*docItem
}

var docsIdx = map[*api]*docIndex{}
var docsIdxMu sync.Mutex

func (a *api) docs() (*docIndex, error) {
	if a.db == nil {
		return nil, errors.New("la base de datos interna no está disponible")
	}
	docsIdxMu.Lock()
	ix := docsIdx[a]
	if ix == nil {
		ix = &docIndex{}
		docsIdx[a] = ix
	}
	docsIdxMu.Unlock()
	ix.mu.Lock()
	defer ix.mu.Unlock()
	if !ix.loaded {
		recs, err := a.db.Docs()
		if err != nil {
			return nil, err
		}
		for _, r := range recs {
			var fp docmd.Fingerprint
			_ = json.Unmarshal(r.FP, &fp)
			ix.items = append(ix.items, newDocItem(r, fp))
		}
		for i, x := range ix.items {
			for _, y := range ix.items[i+1:] {
				if code, _ := docmd.Verdict(docmd.Compare(x.fp, y.fp), x.rec.FileSHA == y.rec.FileSHA); code != "" || docmd.Cosine(x.tf, y.tf) >= 0.6 {
					x.matches++
					y.matches++
				}
			}
		}
		ix.loaded = true
	}
	return ix, nil
}

var verdictRank = map[string]int{"identical": 9, "sametext": 8, "near": 7, "edited": 6, "contained": 5, "contains": 5, "large": 4, "letters": 3, "partial": 2, "topic": 1}

// matchesFor compara un documento con toda la biblioteca.
func matchesFor(ix *docIndex, self int64, fileSHA string, fp docmd.Fingerprint, md string, tf docmd.Vec, idf map[string]float64) []map[string]any {
	out := []map[string]any{}
	rv := docmd.Weighted(tf, idf)
	sh := docmd.SimHash(tf)
	for _, it := range ix.items {
		if it.rec.ID == self {
			continue
		}
		s := docmd.Compare(fp, it.fp)
		code, label := docmd.Verdict(s, fileSHA == it.rec.FileSHA)
		cos := docmd.Dot(rv, docmd.Weighted(it.tf, idf)) // cos θ = r·s/(‖r‖‖s‖), vectores ya normalizados
		if code == "" && cos >= 0.6 {
			code, label = "topic", "Mismo tema (vocabulario muy parecido, otras frases)"
		}
		if code == "" {
			continue
		}
		out = append(out, map[string]any{"id": it.rec.ID, "name": it.rec.Name, "format": it.rec.Format, "ts": it.rec.TS, "words": it.rec.Words,
			"verdict": code, "label": label, "aInB": s.AinB, "bInA": s.BinA, "jaccard": s.Jaccard, "chars": s.Chars, "cosine": cos, "simhash": docmd.SimHashSim(sh, it.sim),
			"rank": verdictRank[code], "md": it.rec.Markdown})
	}
	sort.SliceStable(out, func(i, j int) bool {
		ri, rj := out[i]["rank"].(int), out[j]["rank"].(int)
		if ri != rj {
			return ri > rj
		}
		return out[i]["aInB"].(float64)+out[i]["bInA"].(float64) > out[j]["aInB"].(float64)+out[j]["bInA"].(float64)
	})
	if len(out) > 25 {
		out = out[:25]
	}
	for k, m := range out { // fragmentos para las coincidencias más fuertes
		other := m["md"].(string)
		delete(m, "md")
		if k >= 5 {
			continue
		}
		ps, ca, cb := docmd.Passages(md, other, 6)
		m["passages"], m["coverA"], m["coverB"] = len(ps), ca, cb
		sort.SliceStable(ps, func(i, j int) bool { return ps[i].Words > ps[j].Words })
		var ex []string
		for _, p := range ps[:min(3, len(ps))] {
			ex = append(ex, strings.TrimSpace(reMDMark.ReplaceAllString(p.Text, " ")))
		}
		m["excerpts"] = ex
	}
	return out
}

// reMDMark quita marcas de Markdown de los extractos que se muestran.
var reMDMark = regexp.MustCompile("(^|\\s)(#{1,6}|[-*>]|\\|)\\s|\\*\\*|__|`")

// analysis: novedad por Gram–Schmidt frente a los documentos más parecidos, resumen (TextRank) y palabras clave.
func analysis(ix *docIndex, self int64, md string, tf docmd.Vec, idf map[string]float64) map[string]any {
	rv := docmd.Weighted(tf, idf)
	type cand struct {
		it  *docItem
		cos float64
		v   docmd.Vec
	}
	var cs []cand
	for _, it := range ix.items {
		if it.rec.ID == self {
			continue
		}
		v := docmd.Weighted(it.tf, idf)
		if c := docmd.Dot(rv, v); c >= 0.08 {
			cs = append(cs, cand{it, c, v})
		}
	}
	sort.SliceStable(cs, func(i, j int) bool { return cs[i].cos > cs[j].cos })
	if len(cs) > 6 {
		cs = cs[:6]
	}
	vs := make([]docmd.Vec, len(cs))
	for i, c := range cs {
		vs[i] = c.v
	}
	basis, idx := docmd.GramSchmidt(vs)
	novelty, shares := docmd.Novelty(rv, basis)
	explained := []map[string]any{}
	for i, c := range cs {
		if idx[i] < 0 || shares[idx[i]] < 0.01 {
			continue
		}
		explained = append(explained, map[string]any{"id": c.it.rec.ID, "name": c.it.rec.Name, "share": shares[idx[i]], "cosine": c.cos})
	}
	sents, keys := docmd.Summary(md, idf, 3, 10)
	if len(rv) == 0 {
		novelty = 1
	}
	return map[string]any{"novelty": novelty, "explainedBy": explained, "summary": sents, "keywords": keys, "basis": len(basis), "simhash": fmt.Sprintf("%016x", docmd.SimHash(tf))}
}

func docSummary(it *docItem) map[string]any {
	r := it.rec
	return map[string]any{"id": r.ID, "ts": r.TS, "name": r.Name, "size": r.Size, "format": r.Format, "title": r.Title, "pages": r.Pages, "words": r.Words, "matches": it.matches}
}

var reSafeName = regexp.MustCompile(`[^\p{L}\p{N} ._-]+`)

func mdName(name string) string {
	base := strings.TrimSuffix(filepath.Base(name), filepath.Ext(name))
	base = strings.TrimSpace(reSafeName.ReplaceAllString(base, "_"))
	if base == "" {
		base = "documento"
	}
	return clip(base, 80) + ".md"
}

func (a *api) docsAPI(q docReq) (map[string]any, int, error) {
	ix, err := a.docs()
	if err != nil {
		return nil, 503, err
	}
	find := func(id int64) *docItem {
		for _, it := range ix.items {
			if it.rec.ID == id {
				return it
			}
		}
		return nil
	}
	switch q.Action {
	case "convert":
		name := strings.TrimSpace(filepath.Base(q.Name))
		if name == "" || name == "." {
			name = "documento"
		}
		b64 := q.Data
		if i := strings.Index(b64, ","); strings.HasPrefix(b64, "data:") && i > 0 {
			b64 = b64[i+1:]
		}
		raw, err := base64.StdEncoding.DecodeString(b64)
		if err != nil {
			return nil, 400, errors.New("archivo no válido")
		}
		var res *docmd.Result
		if q.OCRText != "" || isImageName(name) {
			if strings.TrimSpace(q.OCRText) == "" {
				return nil, 400, errors.New("no se reconoció texto en la imagen")
			}
			res = docmd.FromOCR(q.OCRText, q.OCRConf)
		} else {
			res, err = docmd.Convert(name, raw)
			if err != nil {
				return nil, 400, err
			}
		}
		sum := sha256.Sum256(raw)
		fileSHA := hex.EncodeToString(sum[:])
		fp := docmd.Fingerprints(res.Markdown)
		fpb, _ := json.Marshal(fp)
		ix.mu.Lock()
		defer ix.mu.Unlock()
		tf := docmd.TermVec(res.Markdown)
		idf := ix.idf(tf)
		matches := matchesFor(ix, -1, fileSHA, fp, res.Markdown, tf, idf)
		an := analysis(ix, -1, res.Markdown, tf, idf)
		rec := store.DocRecord{TS: time.Now().UTC().Format(time.RFC3339), Name: name, Size: len(raw), Format: res.Format, Title: res.Title, Pages: res.Pages,
			Words: res.Words, Warnings: res.Warnings, FileSHA: fileSHA, Markdown: res.Markdown, FP: fpb}
		id, err := a.db.AddDoc(rec, raw)
		if err != nil {
			return nil, 500, err
		}
		rec.ID = id
		it := newDocItem(rec, fp)
		it.matches = len(matches)
		for _, m := range matches {
			if o := find(m["id"].(int64)); o != nil {
				o.matches++
			}
		}
		ix.items = append(ix.items, it)
		out := docSummary(it)
		out["markdown"], out["warnings"] = res.Markdown, res.Warnings
		return map[string]any{"doc": out, "matches": matches, "analysis": an}, 200, nil
	case "list":
		ix.mu.Lock()
		defer ix.mu.Unlock()
		terms := strings.Fields(strings.ToLower(q.Q))
		items := []map[string]any{}
		for i := len(ix.items) - 1; i >= 0; i-- {
			it := ix.items[i]
			hay := strings.ToLower(it.rec.Name + " " + it.rec.Format + " " + it.rec.Title + " " + it.rec.Markdown)
			ok := true
			for _, t := range terms {
				if !strings.Contains(hay, t) {
					ok = false
					break
				}
			}
			if ok {
				items = append(items, docSummary(it))
			}
		}
		return map[string]any{"items": items, "total": len(ix.items)}, 200, nil
	case "get":
		ix.mu.Lock()
		defer ix.mu.Unlock()
		it := find(q.ID)
		if it == nil {
			return nil, 404, errors.New("documento no encontrado")
		}
		out := docSummary(it)
		out["markdown"], out["warnings"] = it.rec.Markdown, it.rec.Warnings
		idf := ix.idf(nil)
		return map[string]any{"doc": out, "matches": matchesFor(ix, it.rec.ID, it.rec.FileSHA, it.fp, it.rec.Markdown, it.tf, idf), "analysis": analysis(ix, it.rec.ID, it.rec.Markdown, it.tf, idf)}, 200, nil
	case "compare":
		ix.mu.Lock()
		defer ix.mu.Unlock()
		x, y := find(q.A), find(q.B)
		if x == nil || y == nil {
			return nil, 404, errors.New("documento no encontrado")
		}
		s := docmd.Compare(x.fp, y.fp)
		code, label := docmd.Verdict(s, x.rec.FileSHA == y.rec.FileSHA)
		idf := ix.idf(nil)
		cos := docmd.Dot(docmd.Weighted(x.tf, idf), docmd.Weighted(y.tf, idf))
		if code == "" && cos >= 0.6 {
			code, label = "topic", "Mismo tema (vocabulario muy parecido, otras frases)"
		}
		ps, ca, cb := docmd.Passages(x.rec.Markdown, y.rec.Markdown, 6)
		if ps == nil {
			ps = []docmd.Passage{}
		}
		// el navegador cuenta posiciones en unidades UTF-16, Go en bytes
		ua, ub := utf16Offsets(x.rec.Markdown), utf16Offsets(y.rec.Markdown)
		for i := range ps {
			ps[i].AStart, ps[i].AEnd, ps[i].BStart, ps[i].BEnd = ua[ps[i].AStart], ua[ps[i].AEnd], ub[ps[i].BStart], ub[ps[i].BEnd]
		}
		return map[string]any{"a": map[string]any{"id": x.rec.ID, "name": x.rec.Name, "format": x.rec.Format, "markdown": x.rec.Markdown},
			"b":       map[string]any{"id": y.rec.ID, "name": y.rec.Name, "format": y.rec.Format, "markdown": y.rec.Markdown},
			"verdict": code, "label": label, "similarity": s, "cosine": cos, "simhash": docmd.SimHashSim(x.sim, y.sim), "passages": ps, "coverA": ca, "coverB": cb}, 200, nil
	case "groups":
		// grafo de similitud coseno; grupos = componentes conexas (cos ≥ 0,5); centralidad = PageRank (d = 0,85)
		ix.mu.Lock()
		defer ix.mu.Unlock()
		n := len(ix.items)
		if n > 3000 {
			return nil, 400, errors.New("biblioteca demasiado grande para el grafo (máx. 3.000 documentos)")
		}
		idf := ix.idf(nil)
		vs := make([]docmd.Vec, n)
		for i, it := range ix.items {
			vs[i] = docmd.Weighted(it.tf, idf)
		}
		w := make([][]float64, n)
		for i := range w {
			w[i] = make([]float64, n)
		}
		parent := make([]int, n)
		for i := range parent {
			parent[i] = i
		}
		var root func(int) int
		root = func(i int) int {
			for parent[i] != i {
				parent[i] = parent[parent[i]]
				i = parent[i]
			}
			return i
		}
		for i := 0; i < n; i++ {
			for j := i + 1; j < n; j++ {
				c := docmd.Dot(vs[i], vs[j])
				if c >= 0.2 {
					w[i][j], w[j][i] = c, c
				}
				if c >= 0.5 {
					parent[root(i)] = root(j)
				}
			}
		}
		pr, iters := docmd.PageRank(w, 0.85, 200)
		comp := map[int][]int{}
		for i := 0; i < n; i++ {
			comp[root(i)] = append(comp[root(i)], i)
		}
		groups := []map[string]any{}
		for _, members := range comp {
			if len(members) < 2 {
				continue
			}
			sort.SliceStable(members, func(a, b int) bool { return pr[members[a]] > pr[members[b]] })
			var docs []map[string]any
			sumCos, pairs := 0.0, 0
			for k, i := range members {
				d := docSummary(ix.items[i])
				d["pagerank"], d["central"] = pr[i]*float64(n), k == 0
				docs = append(docs, d)
				for _, j := range members[k+1:] {
					sumCos += docmd.Dot(vs[i], vs[j])
					pairs++
				}
			}
			_, keys := docmd.Summary(ix.items[members[0]].rec.Markdown, idf, 0, 5)
			groups = append(groups, map[string]any{"docs": docs, "size": len(members), "cohesion": sumCos / float64(max(1, pairs)), "keywords": keys})
		}
		sort.SliceStable(groups, func(i, j int) bool { return groups[i]["size"].(int) > groups[j]["size"].(int) })
		return map[string]any{"groups": groups, "documents": n, "iterations": iters}, 200, nil
	case "delete":
		ix.mu.Lock()
		defer ix.mu.Unlock()
		if err := a.db.DeleteDoc(q.ID); err != nil {
			return nil, 500, err
		}
		kept := ix.items[:0]
		for _, it := range ix.items {
			if it.rec.ID != q.ID {
				kept = append(kept, it)
			}
		}
		ix.items = kept
		ix.loaded = false // recalcula los contadores de coincidencias
		ix.items = nil
		return map[string]any{"deleted": q.ID}, 200, nil
	case "export", "original", "save":
		ix.mu.Lock()
		it := find(q.ID)
		ix.mu.Unlock()
		if it == nil {
			return nil, 404, errors.New("documento no encontrado")
		}
		if q.Action == "save" {
			rel := "codes/markdown/" + mdName(it.rec.Name)
			abs, err := a.core.SafePath(rel)
			if err != nil {
				return nil, 400, err
			}
			if err := os.MkdirAll(filepath.Dir(abs), 0o700); err != nil {
				return nil, 500, err
			}
			if err := os.WriteFile(abs, []byte(it.rec.Markdown), 0o600); err != nil {
				return nil, 500, err
			}
			return map[string]any{"saved": map[string]string{"path": rel}}, 200, nil
		}
		data, name := []byte(it.rec.Markdown), mdName(it.rec.Name)
		if q.Action == "original" {
			b, err := a.db.DocFile(q.ID)
			if err != nil {
				return nil, 404, err
			}
			data, name = b, it.rec.Name
		}
		target, cancelled, status, err := saveExternal(name, data, q.Mode)
		if err != nil {
			return nil, status, err
		}
		return map[string]any{"saved": target, "cancelled": cancelled}, 200, nil
	}
	return nil, 400, errors.New("acción no válida")
}

func isImageName(n string) bool {
	switch strings.ToLower(filepath.Ext(n)) {
	case ".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".tif", ".tiff":
		return true
	}
	return false
}

func (a *api) registerDocs(mux *http.ServeMux) {
	mux.HandleFunc("/api/docs", jsonHandler(a, 40<<20, a.docsAPI))
}

// utf16Offsets: posición en bytes → posición en unidades UTF-16 (como las cuenta JavaScript).
func utf16Offsets(s string) []int {
	out := make([]int, len(s)+1)
	u := 0
	for i, r := range s {
		n := len(string(r))
		for k := 0; k < n; k++ {
			out[i+k] = u
		}
		if r >= 0x10000 {
			u += 2
		} else {
			u++
		}
	}
	out[len(s)] = u
	return out
}
