// Package load parses and type-checks one Go package from in-memory files, the way the browser hands them over (the files of
// one folder of the Jupyter file browser). Standard-library imports resolve through the bundled type information; imports of
// downloaded modules resolve from their source (Request.Modules); anything else is reported as a missing module.
package load

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"go/types"
	"path"
	"sort"
	"strings"

	"hashcod.dev/godev/internal/stdtypes"
)

// GoVersion is the language version the engine checks against.
const GoVersion = "go1.24"

// Request is what the browser sends: the files of the package's folder (path → content), the file being worked on, and the
// source of downloaded modules (import path of each package → its files).
type Request struct {
	Files   map[string]string            `json:"files"`
	File    string                       `json:"file"`
	Modules map[string]map[string]string `json:"modules,omitempty"`
	Tests   bool                         `json:"tests,omitempty"` // include _test.go files of the same package
}

// Package is a parsed and type-checked package.
type Package struct {
	Fset      *token.FileSet
	Files     []*ast.File
	Paths     []string // Paths[i] is the name of Files[i]
	Src       map[string][]byte
	Types     *types.Package
	Info      *types.Info
	ParseErrs []Problem
	TypeErrs  []types.Error
	Missing   []string    // imports that are neither standard nor downloaded
	Deps      []*ast.File // parsed files of imported module packages (same FileSet), for their doc comments
	Universe  *stdtypes.Universe
}

// Problem is a position-tagged error.
type Problem struct {
	File    string `json:"file"`
	Line    int    `json:"line"`
	Col     int    `json:"col"`
	EndLine int    `json:"endLine"`
	EndCol  int    `json:"endCol"`
	Message string `json:"message"`
}

// Load parses the files that belong to the same package as req.File and type-checks them.
func Load(u *stdtypes.Universe, req Request) (*Package, error) {
	if _, ok := req.Files[req.File]; !ok {
		return nil, fmt.Errorf("el archivo %q no está en la solicitud", req.File)
	}
	dir := path.Dir(req.File)
	p := &Package{Fset: token.NewFileSet(), Src: map[string][]byte{}, Universe: u}
	target, err := parser.ParseFile(p.Fset, req.File, req.Files[req.File], parser.ParseComments|parser.AllErrors)
	if target == nil {
		return nil, err
	}
	pkgName := target.Name.Name
	isTest := strings.HasSuffix(req.File, "_test.go")
	names := make([]string, 0, len(req.Files))
	for name := range req.Files {
		names = append(names, name)
	}
	sort.Strings(names)
	for _, name := range names {
		if path.Dir(name) != dir || !strings.HasSuffix(name, ".go") {
			continue
		}
		if strings.HasSuffix(name, "_test.go") && !isTest && !req.Tests {
			continue
		}
		var f *ast.File
		var perr error
		if name == req.File {
			f, perr = target, err
		} else {
			f, perr = parser.ParseFile(p.Fset, name, req.Files[name], parser.ParseComments|parser.AllErrors)
			if f == nil || f.Name.Name != pkgName || ignored(f) {
				continue
			}
		}
		p.Src[name] = []byte(req.Files[name])
		p.Files = append(p.Files, f)
		p.Paths = append(p.Paths, name)
		p.ParseErrs = append(p.ParseErrs, problems(p.Fset, perr)...)
	}
	p.Info = &types.Info{
		Types: map[ast.Expr]types.TypeAndValue{}, Defs: map[*ast.Ident]types.Object{}, Uses: map[*ast.Ident]types.Object{},
		Implicits: map[ast.Node]types.Object{}, Selections: map[*ast.SelectorExpr]*types.Selection{}, Scopes: map[ast.Node]*types.Scope{},
		Instances: map[*ast.Ident]types.Instance{}, FileVersions: map[*ast.File]string{},
	}
	imp := &importer{u: u, modules: req.Modules, fset: p.Fset, done: map[string]*types.Package{}}
	conf := types.Config{
		Importer:  imp,
		GoVersion: GoVersion,
		Sizes:     types.SizesFor("gc", "wasm"),
		Error: func(e error) {
			if te, ok := e.(types.Error); ok {
				p.TypeErrs = append(p.TypeErrs, te)
			}
		},
	}
	pkgPath := pkgName
	if pkgName != "main" {
		pkgPath = path.Base(dir)
	}
	p.Types, _ = conf.Check(pkgPath, p.Fset, p.Files, p.Info)
	p.Missing = imp.missing
	p.Deps = imp.files
	return p, nil
}

func ignored(f *ast.File) bool {
	for _, cg := range f.Comments {
		if cg.Pos() > f.Package {
			break
		}
		for _, c := range cg.List {
			if strings.HasPrefix(c.Text, "//go:build") && strings.Contains(c.Text, "ignore") {
				return true
			}
		}
	}
	return false
}

func problems(_ *token.FileSet, err error) []Problem {
	if err == nil {
		return nil
	}
	return parseErrorList(err)
}

// Position converts a token.Pos into file/line/col (1-based).
func (p *Package) Position(pos token.Pos) (string, int, int) {
	if !pos.IsValid() {
		return "", 0, 0
	}
	ps := p.Fset.Position(pos)
	return ps.Filename, ps.Line, ps.Column
}

// FileOf returns the parsed file with the given name.
func (p *Package) FileOf(name string) *ast.File {
	for i, n := range p.Paths {
		if n == name {
			return p.Files[i]
		}
	}
	return nil
}

// Offset converts a token.Pos into a byte offset in its file.
func (p *Package) Offset(pos token.Pos) int { return p.Fset.Position(pos).Offset }

// Pos converts a byte offset in a file into a token.Pos.
func (p *Package) Pos(file string, offset int) token.Pos {
	var out token.Pos
	p.Fset.Iterate(func(f *token.File) bool {
		if f.Name() == file {
			if offset > f.Size() {
				offset = f.Size()
			}
			if offset < 0 {
				offset = 0
			}
			out = f.Pos(offset)
			return false
		}
		return true
	})
	return out
}

// HasErrors reports parse or type errors.
func (p *Package) HasErrors() bool { return len(p.ParseErrs) > 0 || len(p.TypeErrs) > 0 }
