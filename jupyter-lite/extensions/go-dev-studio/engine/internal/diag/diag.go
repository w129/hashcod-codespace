// Package diag produces the Code Inspector's findings for one package: parse and type errors (go/types, what gopls reports),
// the analyzers `go vet` runs (golang.org/x/tools/go/analysis/passes, run here by a small in-memory driver) plus nilness, and a
// gofmt check. Each finding carries its position, severity, the analyzer that produced it and, when the analyzer offers one,
// a fix as byte-offset edits.
package diag

import (
	"fmt"
	"go/ast"
	"go/format"
	"go/token"
	"go/types"
	"reflect"
	"regexp"
	"sort"
	"strings"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/analysis/passes/appends"
	"golang.org/x/tools/go/analysis/passes/assign"
	"golang.org/x/tools/go/analysis/passes/atomic"
	"golang.org/x/tools/go/analysis/passes/bools"
	"golang.org/x/tools/go/analysis/passes/composite"
	"golang.org/x/tools/go/analysis/passes/copylock"
	"golang.org/x/tools/go/analysis/passes/defers"
	"golang.org/x/tools/go/analysis/passes/directive"
	"golang.org/x/tools/go/analysis/passes/errorsas"
	"golang.org/x/tools/go/analysis/passes/httpresponse"
	"golang.org/x/tools/go/analysis/passes/ifaceassert"
	"golang.org/x/tools/go/analysis/passes/loopclosure"
	"golang.org/x/tools/go/analysis/passes/lostcancel"
	"golang.org/x/tools/go/analysis/passes/nilfunc"
	"golang.org/x/tools/go/analysis/passes/nilness"
	"golang.org/x/tools/go/analysis/passes/printf"
	"golang.org/x/tools/go/analysis/passes/shift"
	"golang.org/x/tools/go/analysis/passes/sigchanyzer"
	"golang.org/x/tools/go/analysis/passes/slog"
	"golang.org/x/tools/go/analysis/passes/stdmethods"
	"golang.org/x/tools/go/analysis/passes/stringintconv"
	"golang.org/x/tools/go/analysis/passes/structtag"
	"golang.org/x/tools/go/analysis/passes/testinggoroutine"
	"golang.org/x/tools/go/analysis/passes/tests"
	"golang.org/x/tools/go/analysis/passes/timeformat"
	"golang.org/x/tools/go/analysis/passes/unmarshal"
	"golang.org/x/tools/go/analysis/passes/unreachable"
	"golang.org/x/tools/go/analysis/passes/unsafeptr"
	"golang.org/x/tools/go/analysis/passes/unusedresult"

	"hashcod.dev/godev/internal/edit"
	"hashcod.dev/godev/internal/load"
)

// Vet is the analyzer set of `go vet` that works on source alone (asmdecl, buildtag, cgocall and framepointer need the build).
var Vet = []*analysis.Analyzer{
	appends.Analyzer, assign.Analyzer, atomic.Analyzer, bools.Analyzer, composite.Analyzer, copylock.Analyzer, defers.Analyzer,
	directive.Analyzer, errorsas.Analyzer, httpresponse.Analyzer, ifaceassert.Analyzer, loopclosure.Analyzer, lostcancel.Analyzer,
	nilfunc.Analyzer, printf.Analyzer, shift.Analyzer, sigchanyzer.Analyzer, slog.Analyzer, stdmethods.Analyzer,
	stringintconv.Analyzer, structtag.Analyzer, testinggoroutine.Analyzer, tests.Analyzer, timeformat.Analyzer, unmarshal.Analyzer,
	unreachable.Analyzer, unsafeptr.Analyzer, unusedresult.Analyzer,
}

// Extra are analyzers gopls runs by default beyond vet.
var Extra = []*analysis.Analyzer{nilness.Analyzer}

// Fix is a suggested change.
type Fix struct {
	Title string      `json:"title"`
	Edits []edit.Edit `json:"edits"`
}

// Finding is one diagnostic.
type Finding struct {
	load.Problem
	Severity string `json:"severity"` // error, warning, info
	Source   string `json:"source"`   // compiler, go vet (analyzer name), gofmt
	Code     string `json:"code,omitempty"`
	URL      string `json:"url,omitempty"`
	Fixes    []Fix  `json:"fixes,omitempty"`
}

// Result is the inspector's answer.
type Result struct {
	Findings []Finding `json:"findings"`
	Ran      []string  `json:"ran"`               // analyzers that ran
	Skipped  []string  `json:"skipped,omitempty"` // analyzers not run because the package has errors
	Missing  []string  `json:"missing,omitempty"` // imports without a module
	Notes    []string  `json:"notes,omitempty"`
}

// Run inspects p. Only findings in files of the package are returned; the analyzers' own failures become notes.
func Run(p *load.Package) Result {
	r := Result{Findings: []Finding{}, Ran: []string{}, Skipped: []string{}, Missing: []string{}, Notes: []string{}}
	for _, e := range p.ParseErrs {
		r.Findings = append(r.Findings, Finding{Problem: e, Severity: "error", Source: "compilador"})
	}
	for _, e := range p.TypeErrs {
		f := Finding{Severity: "error", Source: "compilador"}
		if e.Soft {
			f.Severity = "warning"
		}
		f.File, f.Line, f.Col = pos(p, e.Pos)
		f.EndLine, f.EndCol = endOfIdent(p, e.Pos)
		f.Message = e.Msg
		f.Fixes = typeErrorFixes(p, e)
		r.Findings = append(r.Findings, f)
	}
	if p.Missing != nil {
		r.Missing = p.Missing
	}
	hasErrors := p.HasErrors()
	analyzers := append(append([]*analysis.Analyzer{}, Vet...), Extra...)
	d := newDriver(p)
	for _, a := range analyzers {
		if hasErrors && !a.RunDespiteErrors {
			r.Skipped = append(r.Skipped, a.Name)
			continue
		}
		diags, err := d.run(a)
		if err != nil {
			r.Notes = append(r.Notes, fmt.Sprintf("%s no pudo analizar el paquete: %v", a.Name, err))
			continue
		}
		r.Ran = append(r.Ran, a.Name)
		for _, dg := range diags {
			f := Finding{Severity: "warning", Source: "go vet · " + a.Name, Code: dg.Category, URL: a.URL}
			f.File, f.Line, f.Col = pos(p, dg.Pos)
			if dg.End.IsValid() {
				_, f.EndLine, f.EndCol = pos(p, dg.End)
			} else {
				f.EndLine, f.EndCol = endOfIdent(p, dg.Pos)
			}
			f.Message = dg.Message
			for _, sf := range dg.SuggestedFixes {
				fx := Fix{Title: sf.Message}
				for _, te := range sf.TextEdits {
					end := te.End
					if !end.IsValid() {
						end = te.Pos
					}
					fx.Edits = append(fx.Edits, edit.Edit{File: p.Fset.Position(te.Pos).Filename, Start: p.Offset(te.Pos), End: p.Offset(end), New: string(te.NewText)})
				}
				if len(fx.Edits) > 0 {
					f.Fixes = append(f.Fixes, fx)
				}
			}
			if f.File != "" {
				r.Findings = append(r.Findings, f)
			}
		}
	}
	// gofmt: the whole file, as one fix
	for i, name := range p.Paths {
		if hasParseError(p, name) {
			continue
		}
		src := p.Src[name]
		out, err := format.Source(src)
		if err != nil || string(out) == string(src) {
			continue
		}
		line := firstDiffLine(string(src), string(out))
		r.Findings = append(r.Findings, Finding{
			Problem:  load.Problem{File: name, Line: line, Col: 1, EndLine: line, EndCol: 1, Message: "el archivo no tiene el formato de gofmt"},
			Severity: "info", Source: "gofmt",
			Fixes: []Fix{{Title: "Formatear con gofmt", Edits: []edit.Edit{{File: name, Start: 0, End: len(src), New: string(out)}}}},
		})
		_ = i
	}
	sort.SliceStable(r.Findings, func(i, j int) bool {
		a, b := r.Findings[i], r.Findings[j]
		if a.File != b.File {
			return a.File < b.File
		}
		if a.Line != b.Line {
			return a.Line < b.Line
		}
		return a.Col < b.Col
	})
	return r
}

func hasParseError(p *load.Package, name string) bool {
	for _, e := range p.ParseErrs {
		if e.File == name {
			return true
		}
	}
	return false
}

func firstDiffLine(a, b string) int {
	la, lb := strings.Split(a, "\n"), strings.Split(b, "\n")
	for i := 0; i < len(la) && i < len(lb); i++ {
		if la[i] != lb[i] {
			return i + 1
		}
	}
	return 1
}

func pos(p *load.Package, at token.Pos) (string, int, int) { return p.Position(at) }

// endOfIdent extends a single position to the end of the identifier (or token) that starts there, for underlining.
func endOfIdent(p *load.Package, at token.Pos) (int, int) {
	ps := p.Fset.Position(at)
	src := p.Src[ps.Filename]
	end := ps.Offset
	for end < len(src) && (isIdent(src[end])) {
		end++
	}
	if end == ps.Offset {
		end++
	}
	return ps.Line, ps.Column + (end - ps.Offset)
}

func isIdent(c byte) bool {
	return c == '_' || c >= '0' && c <= '9' || c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= 0x80
}

var undefinedRe = regexp.MustCompile(`^undefined: ([A-Za-z_][A-Za-z0-9_]*)$`)

// typeErrorFixes offers «create the undefined type» (GoLand editing/tip005) when an undefined name is used where a type goes.
func typeErrorFixes(p *load.Package, e types.Error) []Fix {
	m := undefinedRe.FindStringSubmatch(e.Msg)
	if m == nil {
		return nil
	}
	name := m[1]
	file := p.FileOf(p.Fset.Position(e.Pos).Filename)
	if file == nil {
		return nil
	}
	asType := false
	ast.Inspect(file, func(n ast.Node) bool {
		if asType || n == nil {
			return false
		}
		check := func(x ast.Expr) {
			if id, ok := unparen(x).(*ast.Ident); ok && id.Pos() == e.Pos {
				asType = true
			}
		}
		switch n := n.(type) {
		case *ast.CompositeLit:
			check(n.Type)
		case *ast.Field:
			check(deref(n.Type))
		case *ast.ValueSpec:
			if n.Type != nil {
				check(deref(n.Type))
			}
		case *ast.StarExpr:
			check(n.X)
		case *ast.ArrayType:
			check(n.Elt)
		case *ast.MapType:
			check(n.Key)
			check(n.Value)
		case *ast.TypeAssertExpr:
			if n.Type != nil {
				check(deref(n.Type))
			}
		}
		return true
	})
	if !asType {
		return nil
	}
	src := p.Src[p.Fset.Position(file.Pos()).Filename]
	at := len(src)
	text := fmt.Sprintf("\n// %s TODO: describe el tipo.\ntype %s struct {\n}\n", name, name)
	if len(src) > 0 && src[len(src)-1] != '\n' {
		text = "\n" + text
	}
	return []Fix{{Title: fmt.Sprintf("Crear el tipo %s", name), Edits: []edit.Edit{{File: p.Fset.Position(file.Pos()).Filename, Start: at, End: at, New: text}}}}
}

func unparen(x ast.Expr) ast.Expr {
	for {
		p, ok := x.(*ast.ParenExpr)
		if !ok {
			return x
		}
		x = p.X
	}
}

func deref(x ast.Expr) ast.Expr {
	if s, ok := x.(*ast.StarExpr); ok {
		return s.X
	}
	return x
}

// driver runs analyzers in memory over one package, with their prerequisites and an in-memory fact store.
type driver struct {
	p       *load.Package
	results map[*analysis.Analyzer]any
	errs    map[*analysis.Analyzer]error
	diags   map[*analysis.Analyzer][]analysis.Diagnostic
	objFact map[factKey]analysis.Fact
	pkgFact map[pkgFactKey]analysis.Fact
}

type factKey struct {
	obj types.Object
	t   reflect.Type
}
type pkgFactKey struct {
	pkg *types.Package
	t   reflect.Type
}

func newDriver(p *load.Package) *driver {
	return &driver{p: p, results: map[*analysis.Analyzer]any{}, errs: map[*analysis.Analyzer]error{}, diags: map[*analysis.Analyzer][]analysis.Diagnostic{},
		objFact: map[factKey]analysis.Fact{}, pkgFact: map[pkgFactKey]analysis.Fact{}}
}

func (d *driver) run(a *analysis.Analyzer) (diags []analysis.Diagnostic, err error) {
	if _, ok := d.results[a]; ok {
		return d.diags[a], d.errs[a]
	}
	if e, ok := d.errs[a]; ok {
		return nil, e
	}
	resultOf := map[*analysis.Analyzer]any{}
	for _, req := range a.Requires {
		if _, err := d.run(req); err != nil {
			d.errs[a] = err
			return nil, err
		}
		resultOf[req] = d.results[req]
	}
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("fallo interno: %v", r)
			d.errs[a] = err
		}
	}()
	var out []analysis.Diagnostic
	pass := &analysis.Pass{
		Analyzer: a, Fset: d.p.Fset, Files: d.p.Files, Pkg: d.p.Types, TypesInfo: d.p.Info, TypesSizes: types.SizesFor("gc", "wasm"),
		TypeErrors: d.p.TypeErrs, ResultOf: resultOf, Module: &analysis.Module{GoVersion: load.GoVersion},
		Report: func(dg analysis.Diagnostic) { out = append(out, dg) },
		ReadFile: func(name string) ([]byte, error) {
			if b, ok := d.p.Src[name]; ok {
				return b, nil
			}
			return nil, fmt.Errorf("no disponible: %s", name)
		},
		ImportObjectFact: func(obj types.Object, f analysis.Fact) bool {
			v, ok := d.objFact[factKey{obj, reflect.TypeOf(f)}]
			if ok {
				reflect.ValueOf(f).Elem().Set(reflect.ValueOf(v).Elem())
			}
			return ok
		},
		ExportObjectFact: func(obj types.Object, f analysis.Fact) { d.objFact[factKey{obj, reflect.TypeOf(f)}] = f },
		ImportPackageFact: func(pkg *types.Package, f analysis.Fact) bool {
			v, ok := d.pkgFact[pkgFactKey{pkg, reflect.TypeOf(f)}]
			if ok {
				reflect.ValueOf(f).Elem().Set(reflect.ValueOf(v).Elem())
			}
			return ok
		},
		ExportPackageFact: func(f analysis.Fact) { d.pkgFact[pkgFactKey{d.p.Types, reflect.TypeOf(f)}] = f },
		AllObjectFacts: func() []analysis.ObjectFact {
			var out []analysis.ObjectFact
			for k, v := range d.objFact {
				out = append(out, analysis.ObjectFact{Object: k.obj, Fact: v})
			}
			return out
		},
		AllPackageFacts: func() []analysis.PackageFact {
			var out []analysis.PackageFact
			for k, v := range d.pkgFact {
				out = append(out, analysis.PackageFact{Package: k.pkg, Fact: v})
			}
			return out
		},
	}
	res, err := a.Run(pass)
	if err != nil {
		d.errs[a] = err
		return nil, err
	}
	d.results[a] = res
	d.diags[a] = out
	return out, nil
}
