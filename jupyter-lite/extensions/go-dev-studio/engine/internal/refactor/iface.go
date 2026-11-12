package refactor

import (
	"fmt"
	"go/ast"
	"go/token"
	"go/types"
	"sort"
	"strconv"
	"strings"

	"hashcod.dev/godev/internal/edit"
	"hashcod.dev/godev/internal/stdtypes"
)

func localType(pkgScope *types.Scope, name string) (*types.TypeName, error) {
	tn, ok := pkgScope.Lookup(name).(*types.TypeName)
	if !ok {
		return nil, refuse("no hay ningún tipo %s en el paquete", name)
	}
	if _, isIface := tn.Type().Underlying().(*types.Interface); isIface {
		return nil, refuse("%s ya es una interfaz", name)
	}
	return tn, nil
}

// ImplementInterface adds stubs for the methods of req.Iface that req.Type is missing (refactoring/tip001).
func ImplementInterface(u *stdtypes.Universe, req Request) (Result, error) {
	p, err := loadPkg(u, req.Request)
	if err != nil {
		return Result{}, err
	}
	tn, err := localType(p.Types.Scope(), req.Type)
	if err != nil {
		return Result{}, err
	}
	iface, ifacePkgPath, err := resolveInterface(u, p.Types, req.Iface)
	if err != nil {
		return Result{}, err
	}
	T := tn.Type()
	ptrRecv := false
	ms := types.NewMethodSet(types.NewPointer(T))
	for i := 0; i < ms.Len(); i++ {
		if sig := ms.At(i).Obj().Type().(*types.Signature); sig.Recv() != nil {
			if _, ok := sig.Recv().Type().(*types.Pointer); ok {
				ptrRecv = true
			}
		}
	}
	var file string
	var declEnd int
	for i, f := range p.Files {
		for _, d := range f.Decls {
			if gd, ok := d.(*ast.GenDecl); ok && gd.Tok == token.TYPE {
				for _, sp := range gd.Specs {
					if ts := sp.(*ast.TypeSpec); p.Info.Defs[ts.Name] == tn {
						file, declEnd = p.Paths[i], p.Offset(gd.End())
					}
				}
			}
		}
	}
	if file == "" {
		return Result{}, refuse("no se encontró la declaración de %s", req.Type)
	}
	recvName := strings.ToLower(req.Type[:1])
	recv := req.Type
	if ptrRecv {
		recv = "*" + req.Type
	}
	imports := map[string]bool{}
	qual := func(pk *types.Package) string {
		if pk == p.Types {
			return ""
		}
		imports[pk.Path()] = true
		return pk.Name()
	}
	var missing []string
	var b strings.Builder
	for i := 0; i < iface.NumMethods(); i++ {
		m := iface.Method(i)
		if o, _, _ := types.LookupFieldOrMethod(types.NewPointer(T), true, p.Types, m.Name()); o != nil {
			if _, isFunc := o.(*types.Func); isFunc {
				continue
			}
			return Result{}, refuse("%s tiene un campo %s que choca con el método de la interfaz", req.Type, m.Name())
		}
		if !m.Exported() && m.Pkg() != p.Types {
			return Result{}, refuse("la interfaz tiene el método no exportado %s de otro paquete; no se puede implementar fuera de él", m.Name())
		}
		sig := m.Type().(*types.Signature)
		params := tupleString(sig.Params(), sig.Variadic(), qual)
		results := ""
		if sig.Results().Len() == 1 && sig.Results().At(0).Name() == "" {
			results = " " + types.TypeString(sig.Results().At(0).Type(), qual)
		} else if sig.Results().Len() > 0 {
			results = " " + tupleString(sig.Results(), false, qual)
		}
		fmt.Fprintf(&b, "\n// %s implementa %s.\nfunc (%s %s) %s%s%s {\n\tpanic(\"sin implementar\")\n}\n", m.Name(), req.Iface, recvName, recv, m.Name(), params, results)
		missing = append(missing, m.Name())
	}
	if len(missing) == 0 {
		return Result{}, refuse("%s ya implementa %s", recv, req.Iface)
	}
	_ = ifacePkgPath
	edits := []edit.Edit{{File: file, Start: declEnd, End: declEnd, New: "\n" + b.String()}}
	edits = append(edits, importEdits(p.FileOf(file), p, file, imports)...)
	changes, err := verify(u, req.Request, p, edits, true)
	if err != nil {
		return Result{}, err
	}
	return Result{Changes: changes, Summary: fmt.Sprintf("%s implementa ahora %s: %s", recv, req.Iface, strings.Join(missing, ", "))}, nil
}

func tupleString(t *types.Tuple, variadic bool, qual types.Qualifier) string {
	parts := make([]string, t.Len())
	for i := 0; i < t.Len(); i++ {
		v := t.At(i)
		ts := types.TypeString(v.Type(), qual)
		if variadic && i == t.Len()-1 {
			ts = "..." + strings.TrimPrefix(ts, "[]")
		}
		if v.Name() != "" && v.Name() != "_" {
			parts[i] = v.Name() + " " + ts
		} else {
			parts[i] = ts
		}
	}
	return "(" + strings.Join(parts, ", ") + ")"
}

func resolveInterface(u *stdtypes.Universe, pkg *types.Package, expr string) (*types.Interface, string, error) {
	expr = strings.TrimSpace(expr)
	if expr == "" {
		return nil, "", refuse("indica la interfaz, por ejemplo io.Reader o fmt.Stringer")
	}
	var obj types.Object
	if i := strings.LastIndex(expr, "."); i > 0 {
		pkgName, name := expr[:i], expr[i+1:]
		path := ""
		for _, imp := range pkg.Imports() {
			if imp.Name() == pkgName || imp.Path() == pkgName {
				path = imp.Path()
			}
		}
		if path == "" {
			for _, sp := range u.Public() {
				if sp.Path == pkgName || sp.Name == pkgName && (path == "" || len(sp.Path) < len(path)) {
					path = sp.Path
				}
			}
		}
		if path == "" {
			return nil, "", refuse("no se encontró el paquete %s", pkgName)
		}
		ip, err := u.Import(path)
		if err != nil {
			return nil, "", refuse("%v", err)
		}
		obj = ip.Scope().Lookup(name)
	} else {
		obj = pkg.Scope().Lookup(expr)
	}
	tn, ok := obj.(*types.TypeName)
	if !ok {
		return nil, "", refuse("%s no es un tipo conocido", expr)
	}
	it, ok := tn.Type().Underlying().(*types.Interface)
	if !ok {
		return nil, "", refuse("%s no es una interfaz", expr)
	}
	path := ""
	if tn.Pkg() != nil {
		path = tn.Pkg().Path()
	}
	return it, path, nil
}

func importEdits(f *ast.File, p interface{ Offset(token.Pos) int }, file string, imports map[string]bool) []edit.Edit {
	have := map[string]bool{}
	for _, imp := range f.Imports {
		path, _ := strconv.Unquote(imp.Path.Value)
		have[path] = true
	}
	var paths []string
	for path := range imports {
		if !have[path] {
			paths = append(paths, path)
		}
	}
	sort.Strings(paths)
	if len(paths) == 0 {
		return nil
	}
	var b strings.Builder
	for _, path := range paths {
		b.WriteString("\nimport " + strconv.Quote(path))
	}
	at := p.Offset(f.Name.End())
	return []edit.Edit{{File: file, Start: at, End: at, New: "\n" + b.String()}}
}

// ExtractInterface declares an interface with the exported methods of req.Type, named req.NewName (refactoring/tip003).
func ExtractInterface(u *stdtypes.Universe, req Request) (Result, error) {
	p, err := loadPkg(u, req.Request)
	if err != nil {
		return Result{}, err
	}
	tn, err := localType(p.Types.Scope(), req.Type)
	if err != nil {
		return Result{}, err
	}
	name := req.NewName
	if name == "" {
		name = req.Type + "er"
	}
	if !validIdent(name) {
		return Result{}, refuse("%q no es un identificador válido de Go", name)
	}
	if p.Types.Scope().Lookup(name) != nil {
		return Result{}, refuse("ya existe %s en el paquete", name)
	}
	ms := types.NewMethodSet(types.NewPointer(tn.Type()))
	imports := map[string]bool{}
	qual := func(pk *types.Package) string {
		if pk == p.Types {
			return ""
		}
		imports[pk.Path()] = true
		return pk.Name()
	}
	var lines []string
	for i := 0; i < ms.Len(); i++ {
		m := ms.At(i).Obj()
		if !m.Exported() {
			continue
		}
		sig := m.Type().(*types.Signature)
		res := ""
		if sig.Results().Len() == 1 && sig.Results().At(0).Name() == "" {
			res = " " + types.TypeString(sig.Results().At(0).Type(), qual)
		} else if sig.Results().Len() > 0 {
			res = " " + tupleString(sig.Results(), false, qual)
		}
		lines = append(lines, "\t"+m.Name()+tupleString(sig.Params(), sig.Variadic(), qual)+res)
	}
	if len(lines) == 0 {
		return Result{}, refuse("%s no tiene métodos exportados", req.Type)
	}
	var file string
	var declEnd int
	for i, f := range p.Files {
		for _, d := range f.Decls {
			if gd, ok := d.(*ast.GenDecl); ok && gd.Tok == token.TYPE {
				for _, sp := range gd.Specs {
					if ts := sp.(*ast.TypeSpec); p.Info.Defs[ts.Name] == tn {
						file, declEnd = p.Paths[i], p.Offset(gd.End())
					}
				}
			}
		}
	}
	text := fmt.Sprintf("\n\n// %s describe el comportamiento de %s.\ntype %s interface {\n%s\n}\n", name, req.Type, name, strings.Join(lines, "\n"))
	edits := append([]edit.Edit{{File: file, Start: declEnd, End: declEnd, New: text}}, importEdits(p.FileOf(file), p, file, imports)...)
	changes, err := verify(u, req.Request, p, edits, true)
	if err != nil {
		return Result{}, err
	}
	return Result{Changes: changes, Summary: fmt.Sprintf("interfaz %s con %d métodos de %s", name, len(lines), req.Type)}, nil
}
