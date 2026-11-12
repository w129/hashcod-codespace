// Package api is the single entry point of the analysis engine: Call(method, JSON) → JSON. The WebAssembly bridge
// (cmd/godev-analysis) and the native tests both go through it, so what the tests check is exactly what the browser runs.
package api

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"go/ast"
	"go/format"
	"go/types"
	"io"
	"sort"
	"strings"
	"sync"

	"golang.org/x/tools/go/ast/astutil"

	"hashcod.dev/godev/internal/complete"
	"hashcod.dev/godev/internal/create"
	"hashcod.dev/godev/internal/diag"
	"hashcod.dev/godev/internal/edit"
	"hashcod.dev/godev/internal/gomod"
	"hashcod.dev/godev/internal/load"
	"hashcod.dev/godev/internal/refactor"
	"hashcod.dev/godev/internal/stdtypes"
)

// Version identifies the engine build.
const Version = "1.0.0"

var (
	mu     sync.Mutex
	uni    *stdtypes.Universe
	remote = gomod.NewRemote()
)

// SetUniverse installs a decoded bundle (tests).
func SetUniverse(u *stdtypes.Universe) { mu.Lock(); uni = u; mu.Unlock() }

// SetRemote replaces the proxy/checksum endpoints (tests).
func SetRemote(r *gomod.Remote) { remote = r }

// LoadBundle installs the gzip bundle produced by cmd/stdgen.
func LoadBundle(gz []byte) error {
	zr, err := gzip.NewReader(bytes.NewReader(gz))
	if err != nil {
		return err
	}
	data, err := io.ReadAll(zr)
	if err != nil {
		return err
	}
	entries, err := stdtypes.Decode(data)
	if err != nil {
		return err
	}
	SetUniverse(stdtypes.NewUniverse(entries))
	return nil
}

// Async lists the methods that use the network (the bridge returns a Promise for them).
var Async = map[string]bool{"mod.tidy": true, "mod.versions": true, "mod.graph": true, "mod.download": true}

// Error is what a failed call returns: refused = the operation was declined for safety (not a bug).
type Error struct {
	Message string `json:"error"`
	Refused bool   `json:"refused,omitempty"`
}

// Call runs one method.
func Call(ctx context.Context, method string, params []byte) (out any, err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("fallo interno del motor en %s: %v", method, r)
		}
	}()
	mu.Lock()
	u := uni
	mu.Unlock()
	needsUni := !strings.HasPrefix(method, "mod.") && method != "create" && method != "create.kinds" && method != "version"
	if needsUni && u == nil {
		return nil, errors.New("el motor aún no tiene cargada la biblioteca estándar")
	}
	dec := func(v any) error {
		if len(params) == 0 {
			return nil
		}
		if err := json.Unmarshal(params, v); err != nil {
			return fmt.Errorf("parámetros no válidos para %s: %v", method, err)
		}
		return nil
	}
	switch method {
	case "version":
		return map[string]any{"version": Version, "go": load.GoVersion, "analyzers": analyzerNames()}, nil
	case "diagnostics":
		var req load.Request
		if err := dec(&req); err != nil {
			return nil, err
		}
		p, err := load.Load(u, req)
		if err != nil {
			return nil, err
		}
		return diag.Run(p), nil
	case "format":
		var req struct {
			Source string `json:"source"`
		}
		if err := dec(&req); err != nil {
			return nil, err
		}
		b, err := format.Source([]byte(req.Source))
		if err != nil {
			return nil, fmt.Errorf("gofmt: %v", err)
		}
		return map[string]string{"source": string(b)}, nil
	case "complete":
		var req complete.Request
		if err := dec(&req); err != nil {
			return nil, err
		}
		return complete.Complete(u, req)
	case "hover":
		var req complete.Request
		if err := dec(&req); err != nil {
			return nil, err
		}
		return hover(u, req)
	case "symbols":
		var req load.Request
		if err := dec(&req); err != nil {
			return nil, err
		}
		return symbols(u, req)
	case "std.packages":
		return u.Public(), nil
	case "imports":
		var req struct {
			Files map[string]string `json:"files"`
		}
		if err := dec(&req); err != nil {
			return nil, err
		}
		return importsOf(req.Files), nil
	case "rename", "organizeImports", "extractVariable", "extractConstant", "implementInterface", "extractInterface":
		var req refactor.Request
		if err := dec(&req); err != nil {
			return nil, err
		}
		var res refactor.Result
		switch method {
		case "rename":
			res, err = refactor.Rename(u, req)
		case "organizeImports":
			res, err = refactor.OrganizeImports(u, req)
		case "extractVariable":
			res, err = refactor.Extract(u, req, "variable")
		case "extractConstant":
			res, err = refactor.Extract(u, req, "constant")
		case "implementInterface":
			res, err = refactor.ImplementInterface(u, req)
		case "extractInterface":
			res, err = refactor.ExtractInterface(u, req)
		}
		if err != nil {
			if refactor.IsRefusal(err) {
				return Error{Message: err.Error(), Refused: true}, nil
			}
			return nil, err
		}
		return res, nil
	case "applyEdits":
		var req struct {
			Files map[string]string `json:"files"`
			Edits []edit.Edit       `json:"edits"`
		}
		if err := dec(&req); err != nil {
			return nil, err
		}
		return edit.Changes(req.Files, req.Edits)
	case "create":
		var req create.Request
		if err := dec(&req); err != nil {
			return nil, err
		}
		return create.Create(req)
	case "create.kinds":
		return create.Kinds, nil
	case "mod.parse":
		var req struct{ GoMod, GoSum string }
		if err := dec(&req); err != nil {
			return nil, err
		}
		return gomod.Parse(req.GoMod, req.GoSum)
	case "mod.init":
		var req struct{ Module, Go string }
		if err := dec(&req); err != nil {
			return nil, err
		}
		s, err := gomod.Init(req.Module, req.Go)
		return map[string]string{"goMod": s}, err
	case "mod.require":
		var req struct {
			GoMod, Path, Version string
			Drop                 bool
		}
		if err := dec(&req); err != nil {
			return nil, err
		}
		s, d, err := gomod.SetRequire(req.GoMod, req.Path, req.Version, req.Drop)
		return map[string]string{"goMod": s, "diff": d}, err
	case "mod.tidy":
		var req struct {
			GoMod, GoSum string
			Imports      []string
		}
		if err := dec(&req); err != nil {
			return nil, err
		}
		return gomod.Tidy(ctx, remote, req.GoMod, req.GoSum, req.Imports)
	case "mod.versions":
		var req struct{ Path, Current string }
		if err := dec(&req); err != nil {
			return nil, err
		}
		return gomod.Versions(ctx, remote, req.Path, req.Current)
	case "mod.graph":
		var req struct{ GoMod string }
		if err := dec(&req); err != nil {
			return nil, err
		}
		return gomod.Graph(ctx, remote, req.GoMod)
	case "mod.download":
		var req struct{ Path, Version string }
		if err := dec(&req); err != nil {
			return nil, err
		}
		src, h, err := remote.Download(ctx, req.Path, req.Version)
		if err != nil {
			return nil, err
		}
		return map[string]any{"packages": src, "hash": h}, nil
	}
	return nil, fmt.Errorf("método desconocido: %s", method)
}

func analyzerNames() []string {
	var out []string
	for _, a := range diag.Vet {
		out = append(out, a.Name)
	}
	for _, a := range diag.Extra {
		out = append(out, a.Name)
	}
	return out
}

// Hover describes the symbol under the cursor and where it is declared.
type Hover struct {
	Name      string `json:"name"`
	Kind      string `json:"kind"`
	Signature string `json:"signature"`
	Doc       string `json:"doc,omitempty"`
	Package   string `json:"package,omitempty"`
	DefFile   string `json:"defFile,omitempty"`
	DefLine   int    `json:"defLine,omitempty"`
	DefCol    int    `json:"defCol,omitempty"`
}

func hover(u *stdtypes.Universe, req complete.Request) (*Hover, error) {
	p, err := load.Load(u, req.Request)
	if err != nil {
		return nil, err
	}
	f := p.FileOf(req.File)
	pos := p.Pos(req.File, req.Offset)
	path, _ := astutil.PathEnclosingInterval(f, pos, pos)
	var id *ast.Ident
	for _, n := range path {
		if x, ok := n.(*ast.Ident); ok {
			id = x
			break
		}
	}
	if id == nil {
		return nil, nil
	}
	o := p.Info.ObjectOf(id)
	if o == nil {
		return nil, nil
	}
	qual := func(pk *types.Package) string {
		if pk == p.Types {
			return ""
		}
		return pk.Name()
	}
	h := &Hover{Name: o.Name(), Signature: types.ObjectString(o, qual)}
	if o.Pkg() != nil {
		h.Package = o.Pkg().Path()
	}
	switch o.(type) {
	case *types.Func:
		h.Kind = "función"
	case *types.Var:
		h.Kind = "variable"
	case *types.Const:
		h.Kind = "constante"
	case *types.TypeName:
		h.Kind = "tipo"
	case *types.PkgName:
		h.Kind = "paquete"
	}
	if o.Pkg() == p.Types && o.Pos().IsValid() {
		h.DefFile, h.DefLine, h.DefCol = p.Position(o.Pos())
		h.Doc = docOf(p, o)
	} else if o.Pos().IsValid() {
		h.Doc = docOf(p, o) // a package of the same module or a downloaded one: its source is loaded
	} else if pn, ok := o.(*types.PkgName); ok {
		for _, sp := range u.Public() {
			if sp.Path == pn.Imported().Path() {
				h.Doc = sp.Synopsis
			}
		}
	}
	return h, nil
}

func docOf(p *load.Package, o types.Object) string {
	for _, f := range append(append([]*ast.File{}, p.Files...), p.Deps...) {
		if o.Pos() < f.Pos() || o.Pos() > f.End() {
			continue
		}
		path, _ := astutil.PathEnclosingInterval(f, o.Pos(), o.Pos())
		for _, n := range path {
			switch n := n.(type) {
			case *ast.FuncDecl:
				return n.Doc.Text()
			case *ast.TypeSpec:
				if n.Doc != nil {
					return n.Doc.Text()
				}
			case *ast.ValueSpec:
				if n.Doc != nil {
					return n.Doc.Text()
				}
			case *ast.Field:
				if n.Doc != nil {
					return n.Doc.Text()
				}
			case *ast.GenDecl:
				return n.Doc.Text()
			}
		}
	}
	return ""
}

// Symbol is a package-level declaration.
type Symbol struct {
	Name      string   `json:"name"`
	Kind      string   `json:"kind"`
	Signature string   `json:"signature"`
	Doc       string   `json:"doc,omitempty"`
	File      string   `json:"file"`
	Line      int      `json:"line"`
	Exported  bool     `json:"exported"`
	Methods   []Symbol `json:"methods,omitempty"`
}

func symbols(u *stdtypes.Universe, req load.Request) ([]Symbol, error) {
	p, err := load.Load(u, req)
	if err != nil {
		return nil, err
	}
	qual := func(pk *types.Package) string {
		if pk == p.Types {
			return ""
		}
		return pk.Name()
	}
	out := []Symbol{}
	sc := p.Types.Scope()
	for _, name := range sc.Names() {
		o := sc.Lookup(name)
		s := Symbol{Name: name, Signature: types.ObjectString(o, qual), Doc: docOf(p, o), Exported: o.Exported()}
		s.File, s.Line, _ = p.Position(o.Pos())
		switch o := o.(type) {
		case *types.Func:
			s.Kind = "función"
		case *types.Var:
			s.Kind = "variable"
		case *types.Const:
			s.Kind = "constante"
		case *types.TypeName:
			s.Kind = "tipo"
			ms := types.NewMethodSet(types.NewPointer(o.Type()))
			for i := 0; i < ms.Len(); i++ {
				m := ms.At(i).Obj()
				ms := Symbol{Name: m.Name(), Kind: "método", Signature: types.ObjectString(m, qual), Doc: docOf(p, m), Exported: m.Exported()}
				ms.File, ms.Line, _ = p.Position(m.Pos())
				s.Methods = append(s.Methods, ms)
			}
		}
		out = append(out, s)
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].File+fmt.Sprint(out[i].Line) < out[j].File+fmt.Sprint(out[j].Line) })
	return out, nil
}

func importsOf(files map[string]string) []string {
	seen := map[string]bool{}
	for name, src := range files {
		if !strings.HasSuffix(name, ".go") {
			continue
		}
		f, err := parserParseImports(name, src)
		if err != nil {
			continue
		}
		for _, imp := range f.Imports {
			seen[strings.Trim(imp.Path.Value, `"`)] = true
		}
	}
	out := make([]string, 0, len(seen))
	for k := range seen {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}
