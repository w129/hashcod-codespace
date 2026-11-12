package refactor

import (
	"strings"
	"testing"

	"hashcod.dev/godev/internal/load"
	"hashcod.dev/godev/internal/testenv"
)

func req(files map[string]string, file string) Request {
	return Request{Request: load.Request{Files: files, File: file}}
}

func after(t *testing.T, r Result, file string) string {
	t.Helper()
	for _, c := range r.Changes {
		if c.File == file {
			return c.After
		}
	}
	t.Fatalf("no change for %s: %+v", file, r)
	return ""
}

const two = `package tienda

// Producto es algo que se vende.
type Producto struct{ Precio int }

func total(ps []Producto) int {
	precio := 0
	for _, p := range ps {
		precio += p.Precio
	}
	return precio
}
`
const twoB = `package tienda

func Caro(p Producto) bool { return p.Precio > 100 }

func otro() int { precio := 5; return precio }
`

func TestRenameAcrossFilesOnlyTheSymbol(t *testing.T) {
	files := map[string]string{"t/a.go": two, "t/b.go": twoB}
	r := req(files, "t/a.go")
	r.Start = strings.Index(two, "Precio int")
	r.NewName = "Importe"
	res, err := Rename(testenv.Universe(t), r)
	if err != nil {
		t.Fatal(err)
	}
	a, b := after(t, res, "t/a.go"), after(t, res, "t/b.go")
	if strings.Contains(a, ".Precio") || strings.Contains(b, ".Precio") || !strings.Contains(b, "p.Importe > 100") {
		t.Fatalf("field not renamed everywhere:\n%s\n%s", a, b)
	}
	if !strings.Contains(a, "precio := 0") || !strings.Contains(b, "precio := 5") {
		t.Fatal("the local variable «precio» must not change (no text replace)")
	}
}

func TestRenameRefusesConflicts(t *testing.T) {
	src := "package main\n\nfunc main() {\n\ta := 1\n\tb := 2\n\t_ = a + b\n}\n"
	r := req(map[string]string{"m/main.go": src}, "m/main.go")
	r.Start = strings.Index(src, "a := 1")
	r.NewName = "b"
	if _, err := Rename(testenv.Universe(t), r); err == nil || !IsRefusal(err) {
		t.Fatalf("conflict must be refused, got %v", err)
	}
	r.NewName = "func"
	if _, err := Rename(testenv.Universe(t), r); err == nil {
		t.Fatal("keyword must be refused")
	}
}

func TestOrganizeImports(t *testing.T) {
	src := "package main\n\nimport (\n\t\"os\"\n\t\"fmt\"\n)\n\nfunc main() {\n\tfmt.Println(strings.ToUpper(\"a\"), strconv.Itoa(1))\n}\n"
	res, err := OrganizeImports(testenv.Universe(t), req(map[string]string{"m/main.go": src}, "m/main.go"))
	if err != nil {
		t.Fatal(err)
	}
	out := after(t, res, "m/main.go")
	if strings.Contains(out, "\"os\"") || !strings.Contains(out, "\"strings\"") || !strings.Contains(out, "\"strconv\"") {
		t.Fatalf("imports not organized:\n%s\n%s", out, res.Summary)
	}
	if strings.Index(out, "\"fmt\"") > strings.Index(out, "\"strconv\"") {
		t.Fatalf("imports not sorted:\n%s", out)
	}
}

func TestExtractVariableAndConstant(t *testing.T) {
	src := "package main\n\nimport \"fmt\"\n\nfunc main() {\n\tprecio := 40\n\tfmt.Println(precio * 21 / 100)\n\tfmt.Println(60 * 60 * 24)\n}\n"
	r := req(map[string]string{"m/main.go": src}, "m/main.go")
	r.Start = strings.Index(src, "precio * 21 / 100")
	r.End = r.Start + len("precio * 21 / 100")
	r.NewName = "iva"
	res, err := Extract(testenv.Universe(t), r, "variable")
	if err != nil {
		t.Fatal(err)
	}
	out := after(t, res, "m/main.go")
	if !strings.Contains(out, "\tiva := precio * 21 / 100\n\tfmt.Println(iva)") {
		t.Fatalf("variable not extracted:\n%s", out)
	}
	r.Start = strings.Index(src, "60 * 60 * 24")
	r.End = r.Start + len("60 * 60 * 24")
	r.NewName = "segundosPorDia"
	res, err = Extract(testenv.Universe(t), r, "constant")
	if err != nil {
		t.Fatal(err)
	}
	if out := after(t, res, "m/main.go"); !strings.Contains(out, "const segundosPorDia = 60 * 60 * 24") {
		t.Fatalf("constant not extracted:\n%s", out)
	}
	r.Start = strings.Index(src, "precio * 21")
	r.End = r.Start + len("precio * 21 / 100")
	if _, err := Extract(testenv.Universe(t), r, "constant"); err == nil {
		t.Fatal("non-constant expression must be refused as constant")
	}
}

func TestExtractRefusesBehaviourChanges(t *testing.T) {
	src := "package main\n\nfunc caro(n int) bool { return n > 3 }\n\nfunc main() {\n\tn := 1\n\tif n > 0 && caro(n) {\n\t}\n\tfor i := 0; i < n*2; i++ {\n\t}\n}\n"
	r := req(map[string]string{"m/main.go": src}, "m/main.go")
	for _, sel := range []string{"caro(n)", "n*2"} {
		r.Start = strings.Index(src, sel)
		r.End = r.Start + len(sel)
		if _, err := Extract(testenv.Universe(t), r, "variable"); err == nil || !IsRefusal(err) {
			t.Errorf("%s: must be refused, got %v", sel, err)
		}
	}
}

func TestImplementAndExtractInterface(t *testing.T) {
	src := "package main\n\ntype Archivo struct{ datos []byte }\n\nfunc (a *Archivo) Tam() int { return len(a.datos) }\n\nfunc main() {}\n"
	r := req(map[string]string{"m/main.go": src}, "m/main.go")
	r.Type, r.Iface = "Archivo", "io.ReadWriter"
	res, err := ImplementInterface(testenv.Universe(t), r)
	if err != nil {
		t.Fatal(err)
	}
	out := after(t, res, "m/main.go")
	if !strings.Contains(out, "func (a *Archivo) Read(p []byte) (n int, err error) {") || !strings.Contains(out, "func (a *Archivo) Write(") {
		t.Fatalf("stubs missing:\n%s", out)
	}
	r2 := req(map[string]string{"m/main.go": src}, "m/main.go")
	r2.Type, r2.NewName = "Archivo", "Medible"
	res, err = ExtractInterface(testenv.Universe(t), r2)
	if err != nil {
		t.Fatal(err)
	}
	if out := after(t, res, "m/main.go"); !strings.Contains(out, "type Medible interface {\n\tTam() int\n}") {
		t.Fatalf("interface not extracted:\n%s", out)
	}
}
