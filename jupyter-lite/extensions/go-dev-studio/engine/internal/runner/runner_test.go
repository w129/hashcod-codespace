package runner

import (
	"bytes"
	"context"
	"strings"
	"testing"
	"time"
)

var app = map[string]string{
	"proy/go.mod":                         "module example.com/proy\n\ngo 1.24\n",
	"proy/main.go":                        "package main\n\nimport (\n\t\"fmt\"\n\n\t\"example.com/proy/internal/saludo\"\n)\n\ntype Persona struct {\n\tNombre string\n\tEdad   int\n}\n\nfunc main() {\n\tgente := []Persona{{\"Ana\", 30}, {\"Luis\", 41}}\n\ttotal := 0\n\tfor _, p := range gente {\n\t\ttotal += p.Edad\n\t}\n\tdone := make(chan bool)\n\tgo func() { done <- true }()\n\t<-done\n\tfmt.Println(saludo.Hola(gente[0].Nombre), total)\n}\n",
	"proy/internal/saludo/saludo.go":      "package saludo\n\nfunc Hola(n string) string { return \"Hola, \" + n }\n",
	"proy/internal/saludo/saludo_test.go": "package saludo\n\nimport \"testing\"\n\nfunc TestHola(t *testing.T) {\n\tt.Run(\"ana\", func(t *testing.T) {\n\t\tif Hola(\"Ana\") != \"Hola, Ana\" {\n\t\t\tt.Fatal(\"mal\")\n\t\t}\n\t})\n}\n\nfunc BenchmarkHola(b *testing.B) {\n\tfor i := 0; i < b.N; i++ {\n\t\tHola(\"x\")\n\t}\n}\n",
}

func TestRunWithInternalPackage(t *testing.T) {
	var out bytes.Buffer
	if err := Run(context.Background(), Program{Files: app, Dir: "proy"}, &out, &out); err != nil {
		t.Fatal(err)
	}
	if out.String() != "Hola, Ana 71\n" {
		t.Fatalf("output %q", out.String())
	}
}

func TestRunReportsErrorsWithJupyterPaths(t *testing.T) {
	files := map[string]string{"x/main.go": "package main\n\nfunc main() {\n\tvar a []int\n\t_ = a[3]\n}\n"}
	err := Run(context.Background(), Program{Files: files, Dir: "x"}, &bytes.Buffer{}, &bytes.Buffer{})
	if err == nil || !strings.Contains(err.Error(), "index out of range") {
		t.Fatalf("panic expected: %v", err)
	}
	files["x/main.go"] = "package main\n\nfunc main() { indefinida() }\n"
	err = Run(context.Background(), Program{Files: files, Dir: "x"}, &bytes.Buffer{}, &bytes.Buffer{})
	if err == nil || !strings.Contains(err.Error(), "x/main.go") {
		t.Fatalf("compile error must name the Jupyter file: %v", err)
	}
	if err := Run(context.Background(), Program{Files: app, Dir: "proy/internal/saludo"}, &bytes.Buffer{}, &bytes.Buffer{}); err == nil || !strings.Contains(err.Error(), "package main") {
		t.Fatalf("non-main must be refused: %v", err)
	}
}

func TestTestFuncs(t *testing.T) {
	tests, benches, err := TestFuncs(Program{Files: app, Dir: "proy/internal/saludo"})
	if err != nil || strings.Join(tests, ",") != "TestHola" || strings.Join(benches, ",") != "BenchmarkHola" {
		t.Fatalf("%v %v %v", tests, benches, err)
	}
}

func TestDebugger(t *testing.T) {
	events := make(chan Event, 64)
	var out bytes.Buffer
	s, bps, err := StartDebug(Program{Files: app, Dir: "proy"}, map[string][]int{"proy/main.go": {18}}, false, &out, &out, func(e Event) {
		if e.Reason != "goroutine-start" && e.Reason != "goroutine-exit" {
			events <- e
		}
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(bps) != 1 || !bps[0].Valid {
		t.Fatalf("breakpoint not set: %+v", bps)
	}
	wait := func() Event {
		select {
		case e := <-events:
			return e
		case <-time.After(5 * time.Second):
			t.Fatal("no debug event")
		}
		return Event{}
	}
	e := wait()
	if e.Reason != "breakpoint" || e.File != "proy/main.go" || e.Line != 18 {
		t.Fatalf("stop at breakpoint expected: %+v", e)
	}
	stack, err := s.Stack(e.Goroutine)
	if err != nil || len(stack) == 0 || stack[0].File != "proy/main.go" {
		t.Fatalf("stack: %+v %v", stack, err)
	}
	vars, err := s.Variables(e.Goroutine, 0, "")
	if err != nil {
		t.Fatal(err)
	}
	names := map[string]Var{}
	for _, v := range vars {
		names[v.Name] = v
	}
	if names["total"].Value != "0" || !names["gente"].Children {
		t.Fatalf("variables: %+v", vars)
	}
	kids, err := s.Variables(e.Goroutine, 0, "gente[1]")
	if err != nil || len(kids) != 2 || kids[0].Value != `"Luis"` {
		t.Fatalf("children of gente[1]: %+v %v", kids, err)
	}
	w, err := s.Watch(e.Goroutine, 0, "gente[0].Nombre")
	if err != nil || w.Value != `"Ana"` {
		t.Fatalf("watch: %+v %v", w, err)
	}
	if w, err := s.Watch(e.Goroutine, 0, "len(gente)"); err != nil || w.Value != "2" {
		t.Fatalf("watch len: %+v %v", w, err)
	}
	if len(s.Goroutines()) == 0 {
		t.Fatal("no goroutines listed")
	}
	if err := s.Continue(e.Goroutine); err != nil {
		t.Fatal(err)
	}
	e = wait() // second iteration of the loop
	if e.Reason != "breakpoint" || e.Line != 18 {
		t.Fatalf("second stop: %+v", e)
	}
	if w, _ := s.Watch(e.Goroutine, 0, "total"); w.Value != "30" {
		t.Fatalf("total after first iteration: %+v", w)
	}
	s.SetBreakpoints("proy/main.go", nil)
	if err := s.Continue(e.Goroutine); err != nil {
		t.Fatal(err)
	}
	for e = wait(); e.Reason != "terminated"; e = wait() {
	}
	if e.Error != "" || !strings.Contains(out.String(), "Hola, Ana 71") {
		t.Fatalf("program should finish normally: %+v %q", e, out.String())
	}
}
