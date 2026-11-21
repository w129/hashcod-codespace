package docmd

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
)

// Prueba con documentos reales: DOCS_DIR=… go test -run Corpus -v
func TestCorpus(t *testing.T) {
	dir := os.Getenv("DOCS_DIR")
	if dir == "" {
		t.Skip("DOCS_DIR no definido")
	}
	files, _ := filepath.Glob(filepath.Join(dir, "*"))
	sort.Strings(files)
	type doc struct {
		name string
		md   string
		fp   Fingerprint
	}
	var docs []doc
	for _, f := range files {
		b, _ := os.ReadFile(f)
		r, err := Convert(filepath.Base(f), b)
		if err != nil {
			t.Logf("%-24s ERROR %v", filepath.Base(f), err)
			continue
		}
		docs = append(docs, doc{filepath.Base(f), r.Markdown, Fingerprints(r.Markdown)})
		t.Logf("%-24s %-28s %4d palabras · título %q · avisos %v", filepath.Base(f), r.Format, r.Words, r.Title, r.Warnings)
		if os.Getenv("SHOW") != "" && strings.Contains(filepath.Base(f), os.Getenv("SHOW")) {
			fmt.Println("=====", filepath.Base(f), "\n"+r.Markdown)
		}
	}
	ref := os.Getenv("REF")
	for _, a := range docs {
		if a.name != ref {
			continue
		}
		for _, b := range docs {
			if b.name == a.name {
				continue
			}
			s := Compare(a.fp, b.fp)
			_, label := Verdict(s, false)
			ps, ca, cb := Passages(a.md, b.md, 6)
			t.Logf("%s ↔ %-22s A∈B %3.0f%% B∈A %3.0f%% letras %3.0f%% · %d fragmentos (%.0f%%/%.0f%%) → %s", a.name, b.name, s.AinB*100, s.BinA*100, s.Chars*100, len(ps), ca*100, cb*100, label)
		}
	}
}
