package refactor

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"go/types"
	"strings"

	"golang.org/x/tools/go/ast/astutil"

	"hashcod.dev/godev/internal/edit"
	"hashcod.dev/godev/internal/load"
	"hashcod.dev/godev/internal/stdtypes"
)

func parseFile(fset *token.FileSet, name, src string) (*ast.File, error) {
	return parser.ParseFile(fset, name, src, parser.ParseComments)
}

// selectedExpr finds the expression that exactly spans [start,end) (surrounding spaces ignored).
func selectedExpr(p *load.Package, file string, start, end int) (ast.Expr, []ast.Node, error) {
	src := string(p.Src[file])
	for start < end && start < len(src) && strings.ContainsRune(" \t\n", rune(src[start])) {
		start++
	}
	for end > start && strings.ContainsRune(" \t\n", rune(src[end-1])) {
		end--
	}
	if start >= end {
		return nil, nil, refuse("selecciona la expresión que quieres extraer")
	}
	f := p.FileOf(file)
	path, exact := astutil.PathEnclosingInterval(f, p.Pos(file, start), p.Pos(file, end))
	if !exact || len(path) == 0 {
		return nil, nil, refuse("la selección no es una expresión completa")
	}
	x, ok := path[0].(ast.Expr)
	if !ok || p.Offset(x.Pos()) != start || p.Offset(x.End()) != end {
		return nil, nil, refuse("la selección no es una expresión completa")
	}
	if _, isIdent := x.(*ast.Ident); isIdent {
		return nil, nil, refuse("la selección ya es un nombre; extrae una expresión")
	}
	if tv, ok := p.Info.Types[x]; !ok || tv.IsType() || tv.Type == nil {
		return nil, nil, refuse("la selección no es un valor")
	} else if tup, ok := tv.Type.(*types.Tuple); ok && tup.Len() != 1 {
		return nil, nil, refuse("la expresión devuelve %d valores; no se puede guardar en una sola variable", tup.Len())
	}
	return x, path, nil
}

// Extract moves the selected expression into a new variable (kind "variable") or constant (kind "constant") declared just before
// the statement that contains it (refactoring/tip004). It refuses when moving the evaluation could change behaviour: inside a loop
// header, on the right of && or ||, or when the expression uses names declared by the statement itself.
func Extract(u *stdtypes.Universe, req Request, kind string) (Result, error) {
	p, err := loadPkg(u, req.Request)
	if err != nil {
		return Result{}, err
	}
	if p.HasErrors() {
		return Result{}, refuse("el paquete tiene errores; corrígelos antes de extraer")
	}
	x, path, err := selectedExpr(p, req.File, req.Start, req.End)
	if err != nil {
		return Result{}, err
	}
	name := req.NewName
	if name == "" {
		name = "v"
		if kind == "constant" {
			name = "c"
		}
	}
	if !validIdent(name) {
		return Result{}, refuse("%q no es un identificador válido de Go", name)
	}
	tv := p.Info.Types[x]
	if kind == "constant" && tv.Value == nil {
		return Result{}, refuse("la expresión no es constante; usa «extraer variable»")
	}
	// the statement to insert before, and the block holding it
	var stmt ast.Stmt
	var prev ast.Node = x
	inFunc := false
	for _, n := range path[1:] {
		switch n := n.(type) {
		case *ast.BinaryExpr:
			if (n.Op == token.LAND || n.Op == token.LOR) && n.Y == prev {
				return Result{}, refuse("la expresión está a la derecha de %s y solo se evalúa a veces; extraerla cambiaría el comportamiento", n.Op)
			}
		case *ast.ForStmt:
			if prev == n.Cond || prev == n.Post {
				return Result{}, refuse("la expresión está en la cabecera de un for y se evalúa en cada vuelta")
			}
		case *ast.FuncLit:
			if stmt == nil {
				return Result{}, refuse("la expresión está en una función anónima sin bloque propio")
			}
		}
		if s, ok := n.(ast.Stmt); ok && stmt == nil {
			switch path[indexOf(path, n)+1].(type) {
			case *ast.BlockStmt, *ast.CaseClause, *ast.CommClause:
				if _, isCase := n.(*ast.CaseClause); !isCase {
					stmt = s
				}
			}
		}
		if _, ok := n.(*ast.BlockStmt); ok {
			inFunc = true
		}
		if stmt != nil && inFunc {
			break
		}
		prev = n
	}
	src := req.Files[req.File]
	exprText := src[p.Offset(x.Pos()):p.Offset(x.End())]
	if stmt == nil {
		if kind != "constant" {
			return Result{}, refuse("solo se pueden extraer variables dentro de funciones")
		}
		// package level: a const before the declaration
		var decl ast.Decl
		for _, d := range p.FileOf(req.File).Decls {
			if d.Pos() <= x.Pos() && x.End() <= d.End() {
				decl = d
			}
		}
		if decl == nil {
			return Result{}, refuse("no se encontró la declaración que contiene la expresión")
		}
		if p.Types.Scope().Lookup(name) != nil {
			return Result{}, refuse("ya existe %s en el paquete", name)
		}
		at := p.Offset(decl.Pos())
		edits := []edit.Edit{{File: req.File, Start: at, End: at, New: fmt.Sprintf("const %s = %s\n\n", name, exprText)},
			{File: req.File, Start: p.Offset(x.Pos()), End: p.Offset(x.End()), New: name}}
		changes, err := verify(u, req.Request, p, edits, true)
		if err != nil {
			return Result{}, err
		}
		return Result{Changes: changes, Summary: fmt.Sprintf("constante %s = %s", name, exprText)}, nil
	}
	// names used by the expression must be declared before the statement
	var bad string
	ast.Inspect(x, func(n ast.Node) bool {
		id, ok := n.(*ast.Ident)
		if !ok || bad != "" {
			return bad == ""
		}
		o := p.Info.Uses[id]
		if o == nil || o.Parent() == nil || o.Parent() == types.Universe || o.Parent() == p.Types.Scope() {
			return true
		}
		if o.Pos() >= stmt.Pos() {
			bad = id.Name
		}
		return true
	})
	if bad != "" {
		return Result{}, refuse("la expresión usa %s, que se declara en la misma sentencia; no se puede mover antes", bad)
	}
	scope := p.Types.Scope().Innermost(stmt.Pos())
	if scope != nil {
		if _, o := scope.LookupParent(name, stmt.Pos()); o != nil {
			return Result{}, refuse("ya existe %s en este ámbito; elige otro nombre", name)
		}
	}
	at := p.Offset(stmt.Pos())
	lineStart := strings.LastIndex(src[:at], "\n") + 1
	indent := src[lineStart:at]
	if strings.TrimSpace(indent) != "" {
		indent = ""
	}
	decl := fmt.Sprintf("%s := %s\n%s", name, exprText, indent)
	if kind == "constant" {
		decl = fmt.Sprintf("const %s = %s\n%s", name, exprText, indent)
	}
	edits := []edit.Edit{{File: req.File, Start: at, End: at, New: decl}, {File: req.File, Start: p.Offset(x.Pos()), End: p.Offset(x.End()), New: name}}
	changes, err := verify(u, req.Request, p, edits, true)
	if err != nil {
		return Result{}, err
	}
	word := "variable"
	if kind == "constant" {
		word = "constante"
	}
	return Result{Changes: changes, Summary: fmt.Sprintf("%s %s = %s", word, name, exprText)}, nil
}

func indexOf(path []ast.Node, n ast.Node) int {
	for i, x := range path {
		if x == n {
			return i
		}
	}
	return -1
}
