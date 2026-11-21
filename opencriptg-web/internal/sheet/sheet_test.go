package sheet

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestRefs(t *testing.T) {
	for _, c := range []struct {
		r, c int
		ref  string
	}{{0, 0, "A1"}, {9, 25, "Z10"}, {0, 26, "AA1"}, {99, 701, "ZZ100"}, {0, 702, "AAA1"}} {
		if got := CellRef(c.r, c.c); got != c.ref {
			t.Fatalf("CellRef(%d,%d)=%s, quiero %s", c.r, c.c, got, c.ref)
		}
		if r, cc, ok := ParseRef(c.ref); !ok || r != c.r || cc != c.c {
			t.Fatalf("ParseRef(%s)=%d,%d", c.ref, r, cc)
		}
	}
}

func TestODSFormula(t *testing.T) {
	for in, want := range map[string]string{
		"of:=SUM([.A1:.A3])":                  "=SUM(A1:A3)",
		"of:=[.B2]*[.C2]":                     "=B2*C2",
		"of:=IF([.A1]>1;\"a;b\";[$Hoja2.B1])": "=IF(A1>1,\"a;b\",Hoja2!B1)",
	} {
		if got := odsFormula(in); got != want {
			t.Fatalf("odsFormula(%q)=%q, quiero %q", in, got, want)
		}
	}
}

func TestCSV(t *testing.T) {
	w, err := ReadCSV("datos.csv", []byte("Nombre;Código;Importe\nAna;00123;12,5\nLuis;77;3.25\n"))
	if err != nil {
		t.Fatal(err)
	}
	s := w.Ordered()[0]
	if s.CellData[1][1].Text() != "00123" || s.CellData[2][2].T != TNumber || s.CellData[1][2].T != TString {
		t.Fatalf("CSV mal leído: %+v", s.CellData)
	}
	out := string(WriteCSV(s, ','))
	if !strings.Contains(out, "Ana,00123,\"12,5\"") {
		t.Fatalf("CSV exportado: %q", out)
	}
}

// Ida y vuelta: XLSX → libro → JSON (como Univer) → XLSX → libro.
func TestRoundTrip(t *testing.T) {
	dir := os.Getenv("SHEET_DIR")
	if dir == "" {
		t.Skip("SHEET_DIR no definido")
	}
	for _, name := range []string{"prueba.xlsx", "prueba.ods", "cuotas.xlsx", "cuotas.ods"} {
		data, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			t.Fatal(err)
		}
		w, err := Read(name, data)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		js, _ := json.Marshal(w)
		w2, err := Parse(js)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		x, err := WriteXLSX(w2)
		if err != nil {
			t.Fatal(err)
		}
		out := filepath.Join(dir, "out_"+strings.ReplaceAll(name, ".", "_")+".xlsx")
		_ = os.WriteFile(out, x, 0o644)
		w3, err := ReadXLSX(out, x)
		if err != nil {
			t.Fatalf("%s: relectura: %v", name, err)
		}
		for i, s := range w2.Ordered() {
			s3 := w3.Ordered()[i]
			for r, row := range s.CellData {
				for c, cell := range row {
					a, b := cell.Text(), s3.CellData[r][c].Text()
					if a != b || cell.F != s3.CellData[r][c].F {
						t.Fatalf("%s %s!%s: %q/%q ≠ %q/%q", name, s.Name, CellRef(r, c), a, cell.F, b, s3.CellData[r][c].F)
					}
				}
			}
		}
		t.Logf("%s: %d hojas, %d celdas → %s (%d bytes)\n%s", name, len(w.Sheets), w.Count(), out, len(x), Markdown(w, 6))
	}
}
