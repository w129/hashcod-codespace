// Package refactor is Smart Refactor's engine. Every operation resolves symbols with go/types (never text search), builds the
// edits, applies them to a copy, type-checks the copy again and refuses the change if it introduces errors. Results are previews
// (edit.Change with a diff); the browser writes them only after the user accepts, keeping a backup first.
package refactor

import (
	"errors"
	"fmt"
	"go/ast"
	"go/format"
	"go/token"
	"go/types"
	"sort"
	"strconv"
	"strings"

	"golang.org/x/tools/go/ast/astutil"

	"hashcod.dev/godev/internal/edit"
	"hashcod.dev/godev/internal/load"
	"hashcod.dev/godev/internal/stdtypes"
)

// Request selects the package (load.Request), a range in the file and the operation's arguments.
type Request struct {
	load.Request
	Start   int    `json:"start"`
	End     int    `json:"end"`
	NewName string `json:"newName,omitempty"`
	Iface   string `json:"iface,omitempty"` // implementInterface: the interface, e.g. "io.Reader" or "Forma"
	Type    string `json:"type,omitempty"`  // implementInterface / extractInterface: the concrete type name
}

// Result is a preview.
type Result struct {
	Changes []edit.Change `json:"changes"`
	Summary string        `json:"summary"`
}

// Refusal is returned when an operation cannot be done safely; the message says why.
type Refusal struct{ Msg string }

func (r *Refusal) Error() string { return r.Msg }

func refuse(format string, args ...any) error { return &Refusal{fmt.Sprintf(format, args...)} }

// IsRefusal reports whether err is a Refusal.
func IsRefusal(err error) bool { var r *Refusal; return errors.As(err, &r) }

func loadPkg(u *stdtypes.Universe, req load.Request) (*load.Package, error) {
	req.Tests = true
	p, err := load.Load(u, req)
	if err != nil {
		return nil, err
	}
	if len(p.ParseErrs) > 0 {
		return nil, refuse("el paquete tiene errores de sintaxis; corrígelos antes de refactorizar (%s)", p.ParseErrs[0].Message)
	}
	return p, nil
}

func errorCount(p *load.Package) int { return len(p.ParseErrs) + len(p.TypeErrs) }

// verify applies the edits, re-checks the package and refuses if errors grew; it returns the changes.
func verify(u *stdtypes.Universe, req load.Request, before *load.Package, edits []edit.Edit, formatFiles bool) ([]edit.Change, error) {
	changes, err := edit.Changes(req.Files, edits)
	if err != nil {
		return nil, err
	}
	if len(changes) == 0 {
		return nil, refuse("no hay nada que cambiar")
	}
	files := map[string]string{}
	for k, v := range req.Files {
		files[k] = v
	}
	for i, c := range changes {
		after := c.After
		if formatFiles {
			if out, err := format.Source([]byte(after)); err == nil {
				after = string(out)
			}
		}
		changes[i].After = after
		changes[i].Diff = edit.Diff(c.File, c.Before, after)
		files[c.File] = after
	}
	r2 := req
	r2.Files = files
	r2.Tests = true
	after, err := load.Load(u, r2)
	if err != nil {
		return nil, err
	}
	if errorCount(after) > errorCount(before) {
		msg := ""
		if len(after.TypeErrs) > 0 {
			msg = after.TypeErrs[0].Msg
		} else if len(after.ParseErrs) > 0 {
			msg = after.ParseErrs[0].Message
		}
		return nil, refuse("el cambio dejaría el código con errores (%s); no se aplica", msg)
	}
	return changes, nil
}

func identAt(p *load.Package, file string, offset int) *ast.Ident {
	f := p.FileOf(file)
	if f == nil {
		return nil
	}
	pos := p.Pos(file, offset)
	path, _ := astutil.PathEnclosingInterval(f, pos, pos)
	for _, n := range path {
		if id, ok := n.(*ast.Ident); ok {
			return id
		}
	}
	// cursor right after an identifier
	if offset > 0 {
		pos = p.Pos(file, offset-1)
		path, _ = astutil.PathEnclosingInterval(f, pos, pos)
		if len(path) > 0 {
			if id, ok := path[0].(*ast.Ident); ok {
				return id
			}
		}
	}
	return nil
}

func validIdent(s string) bool {
	if s == "" || s == "_" || token.IsKeyword(s) || !token.IsIdentifier(s) {
		return false
	}
	return true
}

// Rename renames the symbol under the cursor in every file of the package (refactoring/tip002, gopls rename).
func Rename(u *stdtypes.Universe, req Request) (Result, error) {
	p, err := loadPkg(u, req.Request)
	if err != nil {
		return Result{}, err
	}
	if !validIdent(req.NewName) {
		return Result{}, refuse("%q no es un identificador válido de Go", req.NewName)
	}
	id := identAt(p, req.File, req.Start)
	if id == nil {
		return Result{}, refuse("coloca el cursor sobre un nombre")
	}
	obj := p.Info.ObjectOf(id)
	if obj == nil {
		return Result{}, refuse("%s no se puede resolver (¿falta un módulo o hay errores?)", id.Name)
	}
	if obj.Pkg() != p.Types {
		return Result{}, refuse("%s está declarado en %s, fuera de este paquete: no se puede renombrar desde aquí", obj.Name(), pkgPath(obj))
	}
	if _, ok := obj.(*types.PkgName); ok {
		return Result{}, refuse("renombrar importaciones no está disponible")
	}
	if obj.Name() == req.NewName {
		return Result{}, refuse("el nombre ya es %s", req.NewName)
	}
	if obj.Name() == "main" || obj.Name() == "init" {
		if _, ok := obj.(*types.Func); ok && obj.Parent() == p.Types.Scope() {
			return Result{}, refuse("%s es una función especial de Go y no se renombra", obj.Name())
		}
	}
	if err := renameConflicts(p, obj, req.NewName); err != nil {
		return Result{}, err
	}
	if fn, ok := obj.(*types.Func); ok {
		if sig := fn.Type().(*types.Signature); sig.Recv() != nil && implementsLocalInterface(p, fn) {
			return Result{}, refuse("%s cumple una interfaz del paquete; renombrarlo solo aquí rompería la implementación (no disponible)", fn.Name())
		}
	}
	if tn, ok := obj.(*types.TypeName); ok && embeddedSomewhere(p, tn) {
		return Result{}, refuse("%s está incrustado en un struct; renombrarlo cambiaría el nombre del campo (no disponible)", tn.Name())
	}
	var edits []edit.Edit
	count := 0
	for i, f := range p.Files {
		name := p.Paths[i]
		ast.Inspect(f, func(n ast.Node) bool {
			x, ok := n.(*ast.Ident)
			if !ok || x.Name != obj.Name() {
				return true
			}
			if p.Info.Defs[x] == obj || p.Info.Uses[x] == obj {
				edits = append(edits, edit.Edit{File: name, Start: p.Offset(x.Pos()), End: p.Offset(x.End()), New: req.NewName})
				count++
			}
			return true
		})
	}
	if !obj.Exported() && token.IsExported(req.NewName) || obj.Exported() && !token.IsExported(req.NewName) {
		// visibility change: fine inside the package; other packages are not visible here, so say it in the summary
	}
	changes, err := verify(u, req.Request, p, edits, false)
	if err != nil {
		return Result{}, err
	}
	sum := fmt.Sprintf("%s → %s: %d referencias en %d archivos", obj.Name(), req.NewName, count, len(changes))
	if obj.Exported() && obj.Parent() == p.Types.Scope() {
		sum += ". Es un nombre exportado: otros paquetes que lo usen no están abiertos aquí y no se cambian"
	}
	return Result{Changes: changes, Summary: sum}, nil
}

func pkgPath(o types.Object) string {
	if o.Pkg() == nil {
		return "el lenguaje"
	}
	return o.Pkg().Path()
}

func renameConflicts(p *load.Package, obj types.Object, name string) error {
	if obj.Parent() != nil {
		if prev := obj.Parent().Lookup(name); prev != nil {
			return refuse("ya existe %s en el mismo ámbito (%s)", name, where(p, prev))
		}
		// every use must not be shadowed by an inner declaration with the new name
		for id, o := range p.Info.Uses {
			if o != obj {
				continue
			}
			for s := innermost(p, id.Pos()); s != nil && s != obj.Parent(); s = s.Parent() {
				if prev := s.Lookup(name); prev != nil && prev.Pos() < id.Pos() {
					return refuse("%s quedaría oculto por otra declaración %s en %s", obj.Name(), name, where(p, prev))
				}
			}
		}
		// and the new name must not capture an outer use of the same name inside obj's scope
		if obj.Parent() != p.Types.Scope() {
			for id, o := range p.Info.Uses {
				if id.Name == name && o != nil && o.Parent() != nil && obj.Parent().Contains(id.Pos()) && id.Pos() > obj.Pos() {
					return refuse("el nuevo nombre ocultaría %s usado en %s", name, where(p, o))
				}
			}
		}
		return nil
	}
	// fields and methods: the receiver type must not have the new name already
	if v, ok := obj.(*types.Var); ok && v.IsField() {
		for _, sel := range p.Info.Selections {
			if sel.Obj() == obj {
				if o, _, _ := types.LookupFieldOrMethod(sel.Recv(), true, p.Types, name); o != nil {
					return refuse("el tipo ya tiene un campo o método %s", name)
				}
			}
		}
		for _, n := range p.Types.Scope().Names() {
			tn, ok := p.Types.Scope().Lookup(n).(*types.TypeName)
			if !ok {
				continue
			}
			if st, ok := tn.Type().Underlying().(*types.Struct); ok {
				for i := 0; i < st.NumFields(); i++ {
					if st.Field(i) == v {
						if o, _, _ := types.LookupFieldOrMethod(tn.Type(), true, p.Types, name); o != nil {
							return refuse("%s ya tiene un campo o método %s", tn.Name(), name)
						}
					}
				}
			}
		}
	}
	if fn, ok := obj.(*types.Func); ok {
		recv := fn.Type().(*types.Signature).Recv()
		if recv != nil {
			if o, _, _ := types.LookupFieldOrMethod(recv.Type(), true, p.Types, name); o != nil {
				return refuse("el tipo ya tiene un campo o método %s", name)
			}
		}
	}
	return nil
}

func innermost(p *load.Package, pos token.Pos) *types.Scope {
	return p.Types.Scope().Innermost(pos)
}

func where(p *load.Package, o types.Object) string {
	f, l, _ := p.Position(o.Pos())
	if f == "" {
		return "otro paquete"
	}
	return fmt.Sprintf("%s:%d", f, l)
}

func implementsLocalInterface(p *load.Package, fn *types.Func) bool {
	recv := fn.Type().(*types.Signature).Recv().Type()
	for _, n := range p.Types.Scope().Names() {
		tn, ok := p.Types.Scope().Lookup(n).(*types.TypeName)
		if !ok {
			continue
		}
		it, ok := tn.Type().Underlying().(*types.Interface)
		if !ok || it.NumMethods() == 0 {
			continue
		}
		has := false
		for i := 0; i < it.NumMethods(); i++ {
			if it.Method(i).Name() == fn.Name() {
				has = true
			}
		}
		if !has {
			continue
		}
		base := recv
		if ptr, ok := base.(*types.Pointer); ok {
			base = ptr.Elem()
		}
		if types.Implements(base, it) || types.Implements(types.NewPointer(base), it) {
			return true
		}
	}
	return false
}

func embeddedSomewhere(p *load.Package, tn *types.TypeName) bool {
	found := false
	for _, f := range p.Files {
		ast.Inspect(f, func(n ast.Node) bool {
			st, ok := n.(*ast.StructType)
			if !ok || found {
				return !found
			}
			for _, fl := range st.Fields.List {
				if len(fl.Names) == 0 {
					x := fl.Type
					if s, ok := x.(*ast.StarExpr); ok {
						x = s.X
					}
					if id, ok := x.(*ast.Ident); ok && p.Info.Uses[id] == tn {
						found = true
					}
				}
			}
			return true
		})
	}
	return found
}

// OrganizeImports removes unused imports, adds missing standard ones (resolved by the names actually used) and sorts them.
func OrganizeImports(u *stdtypes.Universe, req Request) (Result, error) {
	p, err := loadPkg(u, req.Request)
	if err != nil {
		return Result{}, err
	}
	f := p.FileOf(req.File)
	src := req.Files[req.File]
	fset := token.NewFileSet()
	nf, err := parseFile(fset, req.File, src)
	if err != nil {
		return Result{}, err
	}
	var removed, added []string
	for _, te := range p.TypeErrs {
		if p.Fset.Position(te.Pos).Filename != req.File {
			continue
		}
		if strings.Contains(te.Msg, "imported and not used") {
			for _, imp := range f.Imports {
				if imp.Pos() <= te.Pos && te.Pos <= imp.End() {
					path, _ := strconv.Unquote(imp.Path.Value)
					name := ""
					if imp.Name != nil {
						name = imp.Name.Name
					}
					astutil.DeleteNamedImport(fset, nf, name, path)
					removed = append(removed, path)
				}
			}
		}
	}
	// missing: «x.Sel» where x is unresolved and a standard package named x exports Sel
	need := map[string]map[string]bool{}
	ast.Inspect(f, func(n ast.Node) bool {
		sel, ok := n.(*ast.SelectorExpr)
		if !ok {
			return true
		}
		id, ok := sel.X.(*ast.Ident)
		if !ok || p.Info.Uses[id] != nil || p.Info.Defs[id] != nil {
			return true
		}
		if need[id.Name] == nil {
			need[id.Name] = map[string]bool{}
		}
		need[id.Name][sel.Sel.Name] = true
		return true
	})
	names := make([]string, 0, len(need))
	for n := range need {
		names = append(names, n)
	}
	sort.Strings(names)
	var ambiguous []string
	for _, name := range names {
		var candidates []string
		for _, sp := range u.Public() {
			if sp.Name != name {
				continue
			}
			pkg, err := u.Import(sp.Path)
			if err != nil {
				continue
			}
			ok := true
			for sel := range need[name] {
				if o := pkg.Scope().Lookup(sel); o == nil || !o.Exported() {
					ok = false
				}
			}
			if ok {
				candidates = append(candidates, sp.Path)
			}
		}
		switch len(candidates) {
		case 0:
		case 1:
			astutil.AddImport(fset, nf, candidates[0])
			added = append(added, candidates[0])
		default:
			ambiguous = append(ambiguous, name+": "+strings.Join(candidates, " o "))
		}
	}
	var buf strings.Builder
	if err := format.Node(&buf, fset, nf); err != nil {
		return Result{}, err
	}
	out, err := format.Source([]byte(buf.String()))
	if err != nil {
		return Result{}, err
	}
	changes, err := verify(u, req.Request, p, []edit.Edit{{File: req.File, Start: 0, End: len(src), New: string(out)}}, false)
	if err != nil {
		if IsRefusal(err) && strings.Contains(err.Error(), "nada que cambiar") {
			msg := "las importaciones ya están ordenadas"
			if len(ambiguous) > 0 {
				msg += "; ambiguas, elige a mano: " + strings.Join(ambiguous, "; ")
			}
			return Result{Summary: msg}, nil
		}
		return Result{}, err
	}
	sum := []string{}
	if len(removed) > 0 {
		sum = append(sum, "quitadas: "+strings.Join(removed, ", "))
	}
	if len(added) > 0 {
		sum = append(sum, "añadidas: "+strings.Join(added, ", "))
	}
	if len(ambiguous) > 0 {
		sum = append(sum, "ambiguas, elige a mano: "+strings.Join(ambiguous, "; "))
	}
	if len(sum) == 0 {
		sum = append(sum, "ordenadas")
	}
	return Result{Changes: changes, Summary: strings.Join(sum, " · ")}, nil
}
