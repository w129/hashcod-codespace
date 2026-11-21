package main

import (
	"encoding/base64"
	"os"
	"path/filepath"
	"sort"
	"testing"

	"opencriptg.local/desktop/internal/store"
)

func TestDocsCorpusAPI(t *testing.T) {
	dir := os.Getenv("DOCS_DIR")
	if dir == "" {
		t.Skip()
	}
	a, root := newTestAPI(t)
	db, _ := store.Open(filepath.Join(root, ".ocg-keys", "ocg-data.db"), a.dataKey)
	a.db = db
	defer db.Close()
	files, _ := filepath.Glob(filepath.Join(dir, "*"))
	sort.Strings(files)
	order := []string{"contrato.docx", "receta.md", "cuotas.xlsx", "privacidad.md", "contrato.pdf", "contrato_erratas.docx", "extracto.odt", "contrato.pptx", "collage.md", "receta.pdf"}
	for _, n := range order {
		b, _ := os.ReadFile(filepath.Join(dir, n))
		_, r := call(t, a, "/api/docs", map[string]any{"action": "convert", "name": n, "data": base64.StdEncoding.EncodeToString(b)})
		an := r["analysis"].(map[string]any)
		best := "nuevo"
		if m := r["matches"].([]any); len(m) > 0 {
			x := m[0].(map[string]any)
			best = x["label"].(string) + " ← " + x["name"].(string)
		}
		var ex []string
		for _, e := range an["explainedBy"].([]any) {
			m := e.(map[string]any)
			ex = append(ex, m["name"].(string)+" "+pct(m["share"].(float64)))
		}
		t.Logf("%-22s novedad %5s · %v · %s\n      resumen: %v\n      claves: %v", n, pct(an["novelty"].(float64)), ex, best, an["summary"], an["keywords"])
	}
	_, r := call(t, a, "/api/docs", map[string]any{"action": "groups"})
	for _, g := range r["groups"].([]any) {
		gm := g.(map[string]any)
		var names []string
		for _, d := range gm["docs"].([]any) {
			dm := d.(map[string]any)
			names = append(names, dm["name"].(string)+"("+pct(dm["pagerank"].(float64)/10)+")")
		}
		t.Logf("grupo %v cohesión %s · %v · claves %v", gm["size"], pct(gm["cohesion"].(float64)), names, gm["keywords"])
	}
}

func pct(x float64) string { return string([]byte(func() string { return fmtF(x * 100) }())) + "%" }
func fmtF(x float64) string {
	return func() string { return itoa3(int(x + 0.5)) }()
}
func itoa3(n int) string {
	if n == 0 {
		return "0"
	}
	s := ""
	for n > 0 {
		s = string(rune('0'+n%10)) + s
		n /= 10
	}
	return s
}
