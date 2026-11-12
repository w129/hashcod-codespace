package complete

import (
	"strings"
	"testing"

	"hashcod.dev/godev/internal/edit"
	"hashcod.dev/godev/internal/load"
	"hashcod.dev/godev/internal/testenv"
)

// at completes where «|» is in src.
func at(t *testing.T, src string) (Result, string) {
	t.Helper()
	i := strings.Index(src, "|")
	src = src[:i] + src[i+1:]
	r, err := Complete(testenv.Universe(t), Request{Request: load.Request{Files: map[string]string{"app/main.go": src}, File: "app/main.go"}, Offset: i})
	if err != nil {
		t.Fatal(err)
	}
	return r, src
}

func find(r Result, label string) *Item {
	for i := range r.Items {
		if r.Items[i].Label == label {
			return &r.Items[i]
		}
	}
	return nil
}

func labels(r Result) []string {
	var out []string
	for _, it := range r.Items {
		out = append(out, it.Label)
	}
	return out
}

func apply(t *testing.T, src string, it *Item) string {
	t.Helper()
	edits := append([]edit.Edit{{File: "app/main.go", Start: it.From, End: it.To, New: it.Insert}}, it.Extra...)
	out, err := edit.Apply(src, edits)
	if err != nil {
		t.Fatal(err)
	}
	return out
}

const header = "package main\n\nimport (\n\t\"fmt\"\n\t\"strings\"\n)\n\n"

func TestMembersOfStruct(t *testing.T) { // tip004
	r, _ := at(t, header+"type Cliente struct{ Nombre string; edad int }\n\nfunc (c *Cliente) Saludo() string { return \"hola \" + c.Nombre }\n\nfunc main() {\n\tc := Cliente{}\n\tc.|\n\tfmt.Println(strings.TrimSpace(\"\"))\n}\n")
	for _, want := range []string{"Nombre", "edad", "Saludo"} {
		if find(r, want) == nil {
			t.Errorf("missing member %s in %v", want, labels(r))
		}
	}
	if it := find(r, "Saludo"); it == nil || it.Kind != "method" || it.Insert != "Saludo()" {
		t.Errorf("method item wrong: %+v", it)
	}
}

func TestPackageMembersAndPartialMatch(t *testing.T) { // tip006
	r, _ := at(t, header+"func main() {\n\tfmt.Println(strings.TS|)\n}\n")
	if r.Context != "package" || find(r, "TrimSpace") == nil {
		t.Fatalf("camelCase humps «TS» should find TrimSpace: %v", labels(r))
	}
	if find(r, "Title") != nil && find(r, "Title").Score > find(r, "TrimSpace").Score {
		t.Errorf("humps must rank above subsequence")
	}
}

func TestAutoImport(t *testing.T) { // tip001
	r, src := at(t, header+"func main() {\n\tfmt.Println(strconv.|)\n}\n")
	it := find(r, "Itoa")
	if it == nil || len(it.Extra) != 1 {
		t.Fatalf("strconv members with an import edit expected: %v", labels(r))
	}
	out := apply(t, src, it)
	if !strings.Contains(out, "\"strconv\"") {
		t.Fatalf("import not added:\n%s", out)
	}
	r2, _ := at(t, header+"func main() {\n\tfmt.Println(fmt.Sprint(), strings.ToUpper(\"\"))\n\tsortx := 1\n\t_ = sortx\n\tsor|\n}\n")
	if find(r2, "sort") == nil || find(r2, "sortx") == nil {
		t.Fatalf("package «sort» (not imported) and local «sortx» expected: %v", labels(r2))
	}
}

func TestExpectedTypeRanking(t *testing.T) { // tip002
	r, _ := at(t, header+"func main() {\n\tnombre := \"Ana\"\n\tedad := 30\n\tvar total int\n\ttotal = |\n\tfmt.Println(nombre, edad, total, strings.ToUpper(\"\"))\n}\n")
	if r.Expected != "int" {
		t.Fatalf("expected type int, got %q", r.Expected)
	}
	edad, nombre := find(r, "edad"), find(r, "nombre")
	if edad == nil || nombre == nil || !edad.Fits || nombre.Fits {
		t.Fatalf("edad fits int, nombre does not: %+v %+v", edad, nombre)
	}
	idx := map[string]int{}
	for i, it := range r.Items {
		idx[it.Label] = i
	}
	if idx["edad"] > idx["nombre"] {
		t.Errorf("edad must rank before nombre")
	}
}

func TestPostfix(t *testing.T) { // tip003
	r, src := at(t, header+"func leer() error { return nil }\n\nfunc main() {\n\terr := leer()\n\terr.|\n\tnombres := []string{\"a\"}\n\t_ = nombres\n\tfmt.Println(strings.ToUpper(\"\"))\n}\n")
	nn := find(r, ".nn")
	if nn == nil {
		t.Fatalf(".nn postfix expected for error: %v", labels(r))
	}
	out := apply(t, src, nn)
	if !strings.Contains(out, "if err != nil {\n\treturn ${1:err}\n}") {
		t.Fatalf("postfix .nn wrong:\n%s", out)
	}
	r2, _ := at(t, header+"func main() {\n\tnombres := []string{\"a\"}\n\tnombres.fo|\n\tfmt.Println(strings.ToUpper(\"\"))\n}\n")
	if find(r2, ".for") == nil || find(r2, ".fori") != nil {
		t.Fatalf("slice: .for yes, .fori no: %v", labels(r2))
	}
}

func TestTemplates(t *testing.T) { // tip005
	r, _ := at(t, header+"func main() {\n\tife|\n\tfmt.Println(strings.ToUpper(\"\"))\n}\n")
	if it := find(r, "iferr"); it == nil || !it.Snippet {
		t.Fatalf("iferr template expected: %v", labels(r))
	}
}

func TestTypeAssertion(t *testing.T) { // tip008
	r, _ := at(t, header+"type Forma interface{ Area() float64 }\ntype Cuadrado struct{ L float64 }\nfunc (c Cuadrado) Area() float64 { return c.L * c.L }\ntype Circulo struct{ R float64 }\nfunc (c *Circulo) Area() float64 { return 3 * c.R }\ntype Nada struct{}\n\nfunc main() {\n\tvar f Forma = Cuadrado{2}\n\t_ = f.(|)\n\tfmt.Println(strings.ToUpper(\"\"))\n}\n")
	if find(r, "Cuadrado") == nil || find(r, "*Circulo") == nil || find(r, "Nada") != nil {
		t.Fatalf("implementations of Forma only: %v", labels(r))
	}
}

func TestSignatureHelp(t *testing.T) { // tip009
	r, _ := at(t, header+"// Registrar guarda a una persona.\nfunc Registrar(nombre string, edad int, activo bool) error { return nil }\n\nfunc main() {\n\t_ = Registrar(\"Ana\", |)\n\tfmt.Println(strings.ToUpper(\"\"))\n}\n")
	s := r.Signature
	if s == nil || s.Label != "Registrar(nombre string, edad int, activo bool) error" || s.Active != 1 || !strings.Contains(s.Doc, "guarda") {
		t.Fatalf("signature help wrong: %+v", s)
	}
}
