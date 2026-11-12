package diag

import (
	"strings"
	"testing"

	"hashcod.dev/godev/internal/edit"
	"hashcod.dev/godev/internal/load"
	"hashcod.dev/godev/internal/testenv"
)

func inspect(t *testing.T, src string) Result {
	t.Helper()
	p, err := load.Load(testenv.Universe(t), load.Request{Files: map[string]string{"app/main.go": src}, File: "app/main.go"})
	if err != nil {
		t.Fatal(err)
	}
	return Run(p)
}

func has(r Result, source, fragment string) *Finding {
	for i, f := range r.Findings {
		if strings.Contains(f.Source, source) && strings.Contains(f.Message, fragment) {
			return &r.Findings[i]
		}
	}
	return nil
}

// GoLand inspections/tip001..tip004: duplicate tags, conversions, context cancellation, format functions.
func TestVetFindings(t *testing.T) {
	r := inspect(t, `package main

import (
	"context"
	"fmt"
	"time"
)

type Usuario struct {
	Nombre string `+"`json:\"nombre\"`"+`
	Alias  string `+"`json:\"nombre\"`"+`
}

func main() {
	n := 65
	s := string(n)
	ctx, _ := context.WithTimeout(context.Background(), time.Second)
	_ = ctx
	fmt.Printf("%d usuarios\n", "tres")
	fmt.Println(s, Usuario{})
}
`)
	for _, c := range []struct{ src, msg string }{
		{"structtag", "repeats json tag"},
		{"stringintconv", "conversion from int to string"},
		{"lostcancel", "cancel function"},
		{"printf", "wrong type"},
	} {
		if has(r, c.src, c.msg) == nil {
			t.Errorf("missing %s finding %q in %+v", c.src, c.msg, r.Findings)
		}
	}
	if f := has(r, "stringintconv", ""); f == nil || len(f.Fixes) == 0 {
		t.Errorf("stringintconv should offer a fix: %+v", f)
	}
	if len(r.Skipped) != 0 {
		t.Errorf("no analyzer should be skipped on a correct package: %v", r.Skipped)
	}
}

func TestTypeErrorsAndCreateTypeFix(t *testing.T) {
	src := "package main\n\nfunc main() {\n\tp := Persona{}\n\t_ = p\n}\n"
	r := inspect(t, src)
	f := has(r, "compilador", "undefined: Persona")
	if f == nil || f.Line != 4 || f.Col != 7 {
		t.Fatalf("undefined type not reported at 4:7: %+v", r.Findings)
	}
	if len(f.Fixes) != 1 || f.Fixes[0].Title != "Crear el tipo Persona" {
		t.Fatalf("expected the create-type fix: %+v", f.Fixes)
	}
	out, err := edit.Apply(src, f.Fixes[0].Edits)
	if err != nil {
		t.Fatal(err)
	}
	if r2 := inspect(t, out); has(r2, "compilador", "") != nil {
		t.Fatalf("after the fix the package should compile: %+v", r2.Findings)
	}
}

func TestGofmt(t *testing.T) {
	src := "package main\nimport \"fmt\"\nfunc main(){fmt.Println( 1 )}\n"
	r := inspect(t, src)
	f := has(r, "gofmt", "")
	if f == nil || len(f.Fixes) != 1 {
		t.Fatalf("gofmt finding with fix expected: %+v", r.Findings)
	}
	out, _ := edit.Apply(src, f.Fixes[0].Edits)
	if !strings.Contains(out, "func main() { fmt.Println(1) }") {
		t.Fatalf("not gofmt output: %q", out)
	}
}

func TestMissingModule(t *testing.T) {
	r := inspect(t, "package main\n\nimport \"github.com/google/uuid\"\n\nfunc main() { _ = uuid.New() }\n")
	if len(r.Missing) != 1 || r.Missing[0] != "github.com/google/uuid" {
		t.Fatalf("missing module not reported: %+v", r)
	}
}
