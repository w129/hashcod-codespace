package main

import (
	"archive/zip"
	"bytes"
	"context"
	"os"
	"strings"
	"testing"
	"time"
)

// Pruebas con los programas de verdad. Se activan con las rutas (tests/test_notes_engine.py las compila y las pasa):
// NOTES_TEST_INDEX_BIN, NOTES_TEST_AUDIT_CP y NOTES_TEST_EXPORT_BIN.
func realTools(t *testing.T) Tools {
	tl := Tools{IndexBin: os.Getenv("NOTES_TEST_INDEX_BIN"), JavaBin: "java", AuditCP: os.Getenv("NOTES_TEST_AUDIT_CP"),
		ExportBin: os.Getenv("NOTES_TEST_EXPORT_BIN"), YtdlpBin: "/nonexistent"}
	if tl.IndexBin == "" || tl.AuditCP == "" || tl.ExportBin == "" {
		t.Skip("sin NOTES_TEST_INDEX_BIN / NOTES_TEST_AUDIT_CP / NOTES_TEST_EXPORT_BIN")
	}
	return tl
}

func TestRealRustIndex(t *testing.T) {
	tl := realTools(t)
	ctx := context.Background()
	hits, err := tl.Search(ctx, "reunion", []SearchDoc{{ID: "a", Title: "Compras", Text: "nada"}, {ID: "b", Title: "Reunión", Text: "lunes"}})
	if err != nil || len(hits) != 1 || hits[0].ID != "b" {
		t.Fatalf("búsqueda: %v %+v", err, hits)
	}
	d, err := tl.Diff(ctx, "a\nb", "a\nc")
	if err != nil || len(d) != 3 || d[1].Op != "del" || d[2].Op != "add" {
		t.Fatalf("diff: %v %+v", err, d)
	}
	bl, err := tl.Markdown(ctx, "# T\n\n- [x] listo\n<script>")
	if err != nil || len(bl) != 3 || bl[1].Type != "todo" || !bl[1].Checked || richPlain(bl[2].Rich) != "<script>" || bl[2].Text != "" {
		t.Fatalf("markdown: %v %+v", err, bl)
	}
	// Lo importado pasa por la misma validación que una página del navegador.
	p := Page{ID: "imp", Blocks: bl}
	if err := normalizePage(&p, nil, 1); err != nil {
		t.Fatal(err)
	}
}

func TestRealJavaAudit(t *testing.T) {
	tl := realTools(t)
	ctx := context.Background()
	st, _ := NewFileStore(t.TempDir())
	s := testSealer(t)
	tb := NewTable(st)
	for i := 0; i < compactAfter+4; i++ {
		putPage(t, tb, s, "p", "v"+strings.Repeat("x", i))
	}
	in, err := tb.AuditInput(ctx, testAcct, s, 500)
	if err != nil {
		t.Fatal(err)
	}
	rep, err := tl.Audit(ctx, in)
	if err != nil || !rep.OK || rep.Manifests != compactAfter+4 || rep.Objects == 0 {
		t.Fatalf("auditoría sana: %v %+v", err, rep)
	}
	// Un manifiesto con la nota cambiada (sin recalcular su hash) y un objeto con un byte distinto: los dos se detectan.
	lines := strings.Split(in, "\n")
	for i, l := range lines {
		if strings.HasPrefix(l, "M ") && strings.Contains(l, " edit ") {
			lines[i] = strings.Replace(l, " edit ", " restore ", 1)
			break
		}
	}
	for i, l := range lines {
		if strings.HasPrefix(l, "O ") {
			f := strings.Fields(l)
			f[4] = "QUFBQQ==" // otros bytes
			lines[i] = strings.Join(f, " ")
			break
		}
	}
	rep, err = tl.Audit(ctx, strings.Join(lines, "\n"))
	if err != nil || rep.OK || len(rep.Errors) < 2 {
		t.Fatalf("auditoría alterada: %v %+v", err, rep)
	}
}

func TestRealExportSaga(t *testing.T) {
	tl := realTools(t)
	st, _ := NewFileStore(t.TempDir())
	eng := NewEngine(st, tl)
	defer eng.bus.Close()
	s := testSealer(t)
	putPage(t, eng.table, s, "p1", "Reunión", "<b>hola</b>")
	putPage(t, eng.table, s, "p2", "Viaje")
	if _, _, err := eng.table.Commit(context.Background(), testAcct, s, "edit", func(st *State) ([]Op, error) {
		p := Page{ID: "p3", Title: "Formato", Blocks: []Block{{ID: "a", Type: "text", Rich: []Span{{T: "<b>hola</b> "}, {T: "fuerte", B: true}, {T: " "}, {T: "web", Href: "https://hashcod.com"}}}}}
		if err := normalizePage(&p, nil, time.Now().UnixMilli()); err != nil {
			return nil, err
		}
		return []Op{{Op: "put_page", Page: &p}}, nil
	}); err != nil {
		t.Fatal(err)
	}
	rec := newRecorder()
	eng.hExport(rec, newReq(), &reqCtx{acct: testAcct, seal: s})
	if rec.code != 200 || rec.h.Get("X-Notes-Audit") != "ok" {
		t.Fatalf("exportar: %d %s", rec.code, rec.body.String())
	}
	zr, err := zip.NewReader(bytes.NewReader(rec.body.Bytes()), int64(rec.body.Len()))
	if err != nil {
		t.Fatal(err)
	}
	names := map[string]bool{}
	for _, f := range zr.File {
		names[f.Name] = true
	}
	if !names["README.md"] || !names["index.html"] || !names["markdown/001-reunion.md"] || !names["html/002-viaje.html"] {
		t.Fatalf("contenido del zip: %v", names)
	}
	// El texto con formato sale escapado: «<b>hola</b>» escrito como texto nunca se vuelve etiqueta, y la negrita tipada sí.
	read := func(name string) string {
		for _, f := range zr.File {
			if f.Name == name {
				r, _ := f.Open()
				defer r.Close()
				var b bytes.Buffer
				_, _ = b.ReadFrom(r)
				return b.String()
			}
		}
		return ""
	}
	md, page := read("markdown/003-formato.md"), read("html/003-formato.html")
	if !strings.Contains(md, `\<b\>hola\</b\> **fuerte** [web](https://hashcod.com)`) {
		t.Fatalf("markdown con formato: %q", md)
	}
	if !strings.Contains(page, `&lt;b&gt;hola&lt;/b&gt; <strong>fuerte</strong> <a href="https://hashcod.com" rel="noopener noreferrer">web</a>`) || strings.Contains(page, "<b>hola") {
		t.Fatalf("html con formato: %q", page)
	}
	// Si la auditoría falla, la saga se detiene antes de renderizar y no deja temporales.
	bad := tl
	bad.AuditCP = t.TempDir() // sin NotesAudit.class: java falla
	eng2 := NewEngine(st, bad)
	defer eng2.bus.Close()
	before, _ := os.ReadDir(os.TempDir())
	rec = newRecorder()
	eng2.hExport(rec, newReq(), &reqCtx{acct: testAcct, seal: s})
	if rec.code != 500 || !strings.Contains(rec.body.String(), "audit") {
		t.Fatalf("saga con auditoría rota: %d %s", rec.code, rec.body.String())
	}
	after, _ := os.ReadDir(os.TempDir())
	if countPrefix(after, "notes-export-") > countPrefix(before, "notes-export-") {
		t.Fatal("la compensación no borró el temporal")
	}
}

func countPrefix(es []os.DirEntry, p string) int {
	n := 0
	for _, e := range es {
		if strings.HasPrefix(e.Name(), p) {
			n++
		}
	}
	return n
}
