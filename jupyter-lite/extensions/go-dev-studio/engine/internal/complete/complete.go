// Package complete is Smart Completion's engine. Every candidate comes from go/types over the real package — scopes, method
// sets, package scopes of the standard library — never from text patterns:
//
//   - identifiers in scope at the cursor, ranked first when their type fits what the position expects (GoLand completion/tip002);
//   - members after «x.»: fields and methods of x's type, or the exported names of a package (tip004);
//   - standard packages not imported yet, adding the import on accept (tip001);
//   - postfix templates after «expr.» chosen by expr's type: .if .not .nn .nil .for .fori .var .return .print (tip003);
//   - code templates: iferr, for, fori, func, meth, test, bench… (tip005);
//   - partial matching: prefix, camelCase humps and subsequence, so «nR» finds «newRequest» (tip006);
//   - after «x.(»: the types of the package and of its imports that implement x's interface (tip008);
//   - signature help with parameter names inside a call (tip009).
package complete

import (
	"fmt"
	"go/ast"
	"go/token"
	"go/types"
	"sort"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/tools/go/ast/astutil"

	"hashcod.dev/godev/internal/edit"
	"hashcod.dev/godev/internal/load"
	"hashcod.dev/godev/internal/stdtypes"
)

// Item is one candidate. It replaces the text from From to To (offsets in the file) with Insert; Snippet marks ${n:…} fields.
type Item struct {
	Label   string      `json:"label"`
	Kind    string      `json:"kind"`
	Detail  string      `json:"detail,omitempty"`
	Doc     string      `json:"doc,omitempty"`
	Insert  string      `json:"insert"`
	Snippet bool        `json:"snippet,omitempty"`
	From    int         `json:"from"`
	To      int         `json:"to"`
	Extra   []edit.Edit `json:"extra,omitempty"` // e.g. the import to add
	Score   int         `json:"score"`
	Fits    bool        `json:"fits,omitempty"` // matches the expected type
}

// Signature describes the call around the cursor.
type Signature struct {
	Label  string   `json:"label"`
	Params []string `json:"params"`
	Active int      `json:"active"`
	Doc    string   `json:"doc,omitempty"`
}

// Result is the completion answer.
type Result struct {
	Items     []Item     `json:"items"`
	Context   string     `json:"context"` // ident, member, package, assert, postfix
	Expected  string     `json:"expected,omitempty"`
	Signature *Signature `json:"signature,omitempty"`
}

// Request is load.Request plus the cursor.
type Request struct {
	load.Request
	Offset int `json:"offset"`
	Limit  int `json:"limit,omitempty"`
}

// Complete computes candidates at req.Offset in req.File.
func Complete(u *stdtypes.Universe, req Request) (Result, error) {
	src := req.Files[req.File]
	if req.Offset < 0 || req.Offset > len(src) {
		return Result{}, fmt.Errorf("posición fuera del archivo")
	}
	start := req.Offset
	for start > 0 {
		r, size := utf8.DecodeLastRuneInString(src[:start])
		if r != '_' && !unicode.IsLetter(r) && !unicode.IsDigit(r) {
			break
		}
		start -= size
	}
	prefix := src[start:req.Offset]
	ctx := "ident"
	patched := src
	probe := start // where the identifier under analysis sits in the patched source
	switch {
	case start >= 2 && src[start-1] == '(' && src[start-2] == '.':
		ctx = "assert"
		patched = src[:start] + "_)" + src[req.Offset:]
	case start >= 1 && src[start-1] == '.':
		ctx = "member"
		if prefix == "" {
			patched = src[:start] + "_" + src[req.Offset:]
		}
	default:
		if prefix == "" {
			patched = src[:start] + "_" + src[req.Offset:]
		}
	}
	files := map[string]string{}
	for k, v := range req.Files {
		files[k] = v
	}
	files[req.File] = patched
	lr := req.Request
	lr.Files = files
	p, err := load.Load(u, lr)
	if err != nil {
		return Result{}, err
	}
	c := &completer{p: p, file: p.FileOf(req.File), name: req.File, prefix: prefix, from: start, to: req.Offset, pos: p.Pos(req.File, probe), src: src}
	if c.file == nil {
		return Result{}, fmt.Errorf("no se pudo leer %s", req.File)
	}
	c.path, _ = astutil.PathEnclosingInterval(c.file, c.pos, c.pos)
	res := Result{Context: ctx, Items: []Item{}}
	switch ctx {
	case "member":
		c.members(&res)
	case "assert":
		c.asserts(&res)
	default:
		c.idents(&res)
	}
	res.Signature = c.signature()
	if c.expected != nil {
		res.Expected = types.TypeString(c.expected, c.qual)
	}
	sort.SliceStable(res.Items, func(i, j int) bool {
		a, b := res.Items[i], res.Items[j]
		if a.Fits != b.Fits {
			return a.Fits
		}
		if a.Score != b.Score {
			return a.Score > b.Score
		}
		if kindRank(a.Kind) != kindRank(b.Kind) {
			return kindRank(a.Kind) < kindRank(b.Kind)
		}
		return a.Label < b.Label
	})
	limit := req.Limit
	if limit <= 0 {
		limit = 200
	}
	if len(res.Items) > limit {
		res.Items = res.Items[:limit]
	}
	return res, nil
}

type completer struct {
	p        *load.Package
	file     *ast.File
	name     string
	src      string
	prefix   string
	from, to int
	pos      token.Pos
	path     []ast.Node
	expected types.Type
	seen     map[string]bool
}

func (c *completer) qual(p *types.Package) string {
	if p == c.p.Types {
		return ""
	}
	for _, imp := range c.file.Imports {
		if strings.Trim(imp.Path.Value, `"`) == p.Path() && imp.Name != nil {
			return imp.Name.Name
		}
	}
	return p.Name()
}

func (c *completer) add(res *Result, it Item) {
	if c.seen == nil {
		c.seen = map[string]bool{}
	}
	key := it.Kind + "|" + it.Label
	if c.seen[key] {
		return
	}
	score := match(c.prefix, it.Label)
	if score == 0 {
		return
	}
	c.seen[key] = true
	it.Score = score
	if it.From == 0 && it.To == 0 {
		it.From, it.To = c.from, c.to
	}
	if it.Insert == "" {
		it.Insert = it.Label
	}
	res.Items = append(res.Items, it)
}

// match scores how well prefix matches label: 4 exact prefix, 3 case-insensitive prefix, 2 camelCase humps, 1 subsequence.
func match(prefix, label string) int {
	if prefix == "" {
		return 1
	}
	if strings.HasPrefix(label, prefix) {
		return 4
	}
	if strings.HasPrefix(strings.ToLower(label), strings.ToLower(prefix)) {
		return 3
	}
	// humps: each prefix rune starts a word of label (start, uppercase after lowercase, after _ or digit)
	pr := []rune(prefix)
	lr := []rune(label)
	i := 0
	for j := 0; j < len(lr) && i < len(pr); j++ {
		start := j == 0 || unicode.IsUpper(lr[j]) && !unicode.IsUpper(lr[j-1]) || lr[j-1] == '_'
		if (start || i > 0 && unicode.ToLower(lr[j]) == unicode.ToLower(pr[i]) && j > 0 && unicode.ToLower(lr[j-1]) == unicode.ToLower(pr[i-1])) && unicode.ToLower(lr[j]) == unicode.ToLower(pr[i]) {
			i++
		}
	}
	if i == len(pr) && unicode.ToLower(lr[0]) == unicode.ToLower(pr[0]) {
		return 2
	}
	i = 0
	for _, r := range lr {
		if i < len(pr) && unicode.ToLower(r) == unicode.ToLower(pr[i]) {
			i++
		}
	}
	if i == len(pr) && len(pr) >= 2 {
		return 1
	}
	return 0
}

func kindRank(k string) int {
	switch k {
	case "variable", "parameter", "field":
		return 0
	case "constant":
		return 1
	case "function", "method":
		return 2
	case "type":
		return 3
	case "package":
		return 4
	case "postfix":
		return 5
	case "snippet":
		return 6
	case "keyword":
		return 7
	}
	return 8
}

func objKind(o types.Object) string {
	switch o := o.(type) {
	case *types.Var:
		if o.IsField() {
			return "field"
		}
		return "variable"
	case *types.Const:
		return "constant"
	case *types.Func:
		if sig, ok := o.Type().(*types.Signature); ok && sig.Recv() != nil {
			return "method"
		}
		return "function"
	case *types.TypeName:
		return "type"
	case *types.PkgName:
		return "package"
	case *types.Builtin:
		return "function"
	case *types.Nil:
		return "constant"
	}
	return "other"
}

func (c *completer) objItem(o types.Object) Item {
	it := Item{Label: o.Name(), Kind: objKind(o), Detail: c.detail(o), Doc: c.doc(o)}
	if c.expected != nil {
		if t := o.Type(); t != nil && !isInvalid(t) {
			if _, isType := o.(*types.TypeName); !isType && types.AssignableTo(t, c.expected) {
				it.Fits = true
			}
			if sig, ok := t.(*types.Signature); ok && sig.Results().Len() == 1 && types.AssignableTo(sig.Results().At(0).Type(), c.expected) {
				it.Fits = true
			}
		}
	}
	if sig, ok := o.Type().(*types.Signature); ok {
		if _, isFunc := o.(*types.Func); isFunc {
			it.Insert, it.Snippet = callSnippet(o.Name(), sig), true
		}
	}
	return it
}

func isInvalid(t types.Type) bool { b, ok := t.(*types.Basic); return ok && b.Kind() == types.Invalid }

func callSnippet(name string, sig *types.Signature) string {
	var b strings.Builder
	b.WriteString(name)
	b.WriteByte('(')
	for i := 0; i < sig.Params().Len(); i++ {
		if i > 0 {
			b.WriteString(", ")
		}
		pn := sig.Params().At(i).Name()
		if pn == "" || pn == "_" {
			pn = fmt.Sprintf("p%d", i+1)
		}
		fmt.Fprintf(&b, "${%d:%s}", i+1, pn)
	}
	b.WriteByte(')')
	return b.String()
}

func (c *completer) detail(o types.Object) string {
	switch o := o.(type) {
	case *types.Func:
		return types.TypeString(o.Type(), c.qual)
	case *types.TypeName:
		return types.TypeString(o.Type().Underlying(), c.qual)
	case *types.PkgName:
		return "paquete " + o.Imported().Path()
	case *types.Builtin:
		return "función predefinida"
	}
	if o.Type() == nil {
		return ""
	}
	return types.TypeString(o.Type(), c.qual)
}

// doc finds the doc comment of objects declared in this package's files.
func (c *completer) doc(o types.Object) string {
	if pn, ok := o.(*types.PkgName); ok {
		return c.synopsis(pn.Imported().Path())
	}
	if !o.Pos().IsValid() {
		return ""
	}
	for _, f := range append(append([]*ast.File{}, c.p.Files...), c.p.Deps...) {
		if f.Pos() > o.Pos() || f.End() < o.Pos() {
			continue
		}
		path, _ := astutil.PathEnclosingInterval(f, o.Pos(), o.Pos())
		for _, n := range path {
			switch n := n.(type) {
			case *ast.FuncDecl:
				return n.Doc.Text()
			case *ast.GenDecl:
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
				if n.Comment != nil {
					return n.Comment.Text()
				}
			}
		}
	}
	return ""
}

func (c *completer) synopsis(path string) string {
	for _, sp := range c.p.Universe.Public() {
		if sp.Path == path {
			return sp.Synopsis
		}
	}
	return ""
}

// scope returns the innermost scope containing the cursor.
func (c *completer) scope() *types.Scope {
	for _, n := range c.path {
		if s, ok := c.p.Info.Scopes[n]; ok {
			return s
		}
		if fd, ok := n.(*ast.FuncDecl); ok {
			if s, ok := c.p.Info.Scopes[fd.Type]; ok {
				return s
			}
		}
	}
	if s, ok := c.p.Info.Scopes[c.file]; ok {
		return s
	}
	return c.p.Types.Scope()
}

func (c *completer) inFunc() bool {
	for _, n := range c.path {
		if _, ok := n.(*ast.BlockStmt); ok {
			return true
		}
	}
	return false
}

func (c *completer) idents(res *Result) {
	c.expected = c.expectedType()
	scope := c.scope()
	for s := scope; s != nil; s = s.Parent() {
		for _, name := range s.Names() {
			o := s.Lookup(name)
			if name == "_" || (s != types.Universe && s != c.p.Types.Scope() && s.Parent() != types.Universe && o.Pos() > c.pos && o.Pos().IsValid()) {
				continue // declared after the cursor in a local scope
			}
			if s == c.p.Types.Scope() || s.Parent() == types.Universe || s == types.Universe || o.Pos() <= c.pos {
				c.add(res, c.objItem(o))
			}
		}
	}
	if !c.inFunc() {
		for _, kw := range []string{"func", "type", "var", "const", "import"} {
			c.add(res, Item{Label: kw, Kind: "keyword"})
		}
	} else {
		for _, kw := range []string{"return", "if", "for", "range", "switch", "select", "case", "default", "break", "continue", "go", "defer", "var", "const", "type", "func", "map", "chan", "struct", "interface", "fallthrough", "goto"} {
			c.add(res, Item{Label: kw, Kind: "keyword"})
		}
	}
	// standard packages not imported yet (tip001): only when something was typed, to keep the list useful
	if c.prefix != "" {
		imported := map[string]bool{}
		for _, imp := range c.file.Imports {
			imported[strings.Trim(imp.Path.Value, `"`)] = true
		}
		for _, sp := range c.p.Universe.Public() {
			if imported[sp.Path] || match(c.prefix, sp.Name) < 3 {
				continue
			}
			it := Item{Label: sp.Name, Kind: "package", Detail: `import "` + sp.Path + `"`, Doc: sp.Synopsis, Extra: addImport(c.p, c.name, c.file, sp.Path)}
			if strings.Count(sp.Path, "/") > 0 && sp.Path != c.preferred(sp.Name) {
				it.Label = sp.Name + " (" + sp.Path + ")"
				it.Insert = sp.Name
			}
			c.add(res, it)
		}
	}
	for _, t := range templates(c.inFunc()) {
		c.add(res, Item{Label: t.name, Kind: "snippet", Detail: t.detail, Insert: t.body, Snippet: true})
	}
}

// preferred picks the usual package for an ambiguous name (rand → math/rand, template → text/template).
func (c *completer) preferred(name string) string {
	best := ""
	for _, sp := range c.p.Universe.Public() {
		if sp.Name == name && (best == "" || strings.Count(sp.Path, "/") < strings.Count(best, "/") || strings.HasPrefix(sp.Path, "math/") || strings.HasPrefix(sp.Path, "text/")) {
			best = sp.Path
		}
	}
	return best
}

func (c *completer) selector() *ast.SelectorExpr {
	for _, n := range c.path {
		if s, ok := n.(*ast.SelectorExpr); ok {
			return s
		}
	}
	return nil
}

func (c *completer) members(res *Result) {
	sel := c.selector()
	if sel == nil {
		return
	}
	c.expected = c.expectedType()
	if id, ok := sel.X.(*ast.Ident); ok {
		if pn, ok := c.p.Info.Uses[id].(*types.PkgName); ok {
			c.packageMembers(res, pn.Imported(), nil)
			res.Context = "package"
			return
		}
		if c.p.Info.Uses[id] == nil && c.p.Info.Defs[id] == nil {
			// not imported yet: a standard package with that name (tip001)
			if path := c.preferred(id.Name); path != "" {
				if pkg, err := c.p.Universe.Import(path); err == nil {
					c.packageMembers(res, pkg, addImport(c.p, c.name, c.file, path))
					res.Context = "package"
					return
				}
			}
		}
	}
	tv, ok := c.p.Info.Types[sel.X]
	if !ok || tv.Type == nil || isInvalid(tv.Type) {
		return
	}
	if tv.IsType() {
		// method expressions T.Method
		ms := types.NewMethodSet(types.NewPointer(tv.Type))
		for i := 0; i < ms.Len(); i++ {
			c.add(res, c.objItem(ms.At(i).Obj()))
		}
		return
	}
	t := tv.Type
	seen := map[string]bool{}
	c.fields(res, t, seen, 0)
	ms := types.NewMethodSet(t)
	if _, isPtr := t.Underlying().(*types.Pointer); !isPtr && tv.Addressable() {
		ms = types.NewMethodSet(types.NewPointer(t))
	}
	for i := 0; i < ms.Len(); i++ {
		o := ms.At(i).Obj()
		if !seen[o.Name()] && (o.Exported() || o.Pkg() == c.p.Types) {
			seen[o.Name()] = true
			c.add(res, c.objItem(o))
		}
	}
	c.postfix(res, sel, t)
}

func (c *completer) fields(res *Result, t types.Type, seen map[string]bool, depth int) {
	if depth > 4 {
		return
	}
	if p, ok := t.Underlying().(*types.Pointer); ok {
		t = p.Elem()
	}
	st, ok := t.Underlying().(*types.Struct)
	if !ok {
		return
	}
	for i := 0; i < st.NumFields(); i++ {
		f := st.Field(i)
		if !f.Exported() && f.Pkg() != c.p.Types {
			continue
		}
		if !seen[f.Name()] {
			seen[f.Name()] = true
			c.add(res, c.objItem(f))
		}
		if f.Embedded() {
			c.fields(res, f.Type(), seen, depth+1)
		}
	}
}

func (c *completer) packageMembers(res *Result, pkg *types.Package, extra []edit.Edit) {
	s := pkg.Scope()
	for _, name := range s.Names() {
		o := s.Lookup(name)
		if !o.Exported() {
			continue
		}
		it := c.objItem(o)
		it.Extra = extra
		if it.Doc == "" {
			it.Doc = types.ObjectString(o, c.qual)
		}
		c.add(res, it)
	}
}

// postfix offers templates that rewrite «expr.name» as a statement, chosen by expr's type (tip003).
func (c *completer) postfix(res *Result, sel *ast.SelectorExpr, t types.Type) {
	statement := false
	for i, n := range c.path {
		if n == sel && i+1 < len(c.path) {
			_, statement = c.path[i+1].(*ast.ExprStmt)
			break
		}
	}
	exprStart := c.p.Offset(sel.X.Pos())
	exprEnd := c.p.Offset(sel.X.End())
	if exprEnd > len(c.src) || exprStart > exprEnd {
		return
	}
	x := c.src[exprStart:exprEnd]
	add := func(label, detail, body string, extra []edit.Edit) {
		c.add(res, Item{Label: "." + label, Kind: "postfix", Detail: detail, Insert: body, Snippet: true, From: exprStart, To: c.to, Extra: extra})
	}
	u := t.Underlying()
	isBool := false
	if b, ok := u.(*types.Basic); ok {
		isBool = b.Info()&types.IsBoolean != 0
	}
	if isBool {
		add("not", "!expr", "!"+x, nil)
	}
	if !statement {
		return
	}
	saved := c.prefix
	c.prefix = strings.TrimPrefix(saved, ".")
	defer func() { c.prefix = saved }()
	nilable := false
	switch u.(type) {
	case *types.Pointer, *types.Interface, *types.Map, *types.Slice, *types.Chan, *types.Signature:
		nilable = true
	}
	if isBool {
		add("if", "if expr { }", "if "+x+" {\n\t$0\n}", nil)
	}
	if nilable {
		if types.Identical(t, types.Universe.Lookup("error").Type()) {
			add("nn", "if expr != nil { return expr }", "if "+x+" != nil {\n\treturn ${1:"+x+"}\n}", nil)
		} else {
			add("nn", "if expr != nil { }", "if "+x+" != nil {\n\t$0\n}", nil)
		}
		add("nil", "if expr == nil { }", "if "+x+" == nil {\n\t$0\n}", nil)
	}
	switch v := u.(type) {
	case *types.Slice, *types.Array:
		add("for", "for i, v := range expr", "for ${1:i}, ${2:v} := range "+x+" {\n\t$0\n}", nil)
	case *types.Map:
		add("for", "for k, v := range expr", "for ${1:k}, ${2:v} := range "+x+" {\n\t$0\n}", nil)
	case *types.Chan:
		add("for", "for v := range expr", "for ${1:v} := range "+x+" {\n\t$0\n}", nil)
	case *types.Basic:
		if v.Info()&types.IsInteger != 0 {
			add("fori", "for i := 0; i < expr; i++", "for ${1:i} := 0; ${1:i} < "+x+"; ${1:i}++ {\n\t$0\n}", nil)
		}
		if v.Info()&types.IsString != 0 {
			add("for", "for i, r := range expr", "for ${1:i}, ${2:r} := range "+x+" {\n\t$0\n}", nil)
		}
	}
	add("var", "nombre := expr", "${1:v} := "+x, nil)
	add("return", "return expr", "return "+x, nil)
	var imp []edit.Edit
	if !c.imports("fmt") {
		imp = addImport(c.p, c.name, c.file, "fmt")
	}
	add("print", "fmt.Println(expr)", "fmt.Println("+x+")", imp)
}

func (c *completer) imports(path string) bool {
	for _, imp := range c.file.Imports {
		if strings.Trim(imp.Path.Value, `"`) == path {
			return true
		}
	}
	return false
}

// asserts lists types that implement the interface of x in «x.(» (tip008).
func (c *completer) asserts(res *Result) {
	var ta *ast.TypeAssertExpr
	for _, n := range c.path {
		if t, ok := n.(*ast.TypeAssertExpr); ok {
			ta = t
			break
		}
	}
	if ta == nil {
		return
	}
	tv, ok := c.p.Info.Types[ta.X]
	if !ok || tv.Type == nil {
		return
	}
	iface, ok := tv.Type.Underlying().(*types.Interface)
	if !ok {
		return
	}
	consider := func(o types.Object, label string) {
		tn, ok := o.(*types.TypeName)
		if !ok || tn.IsAlias() {
			return
		}
		t := tn.Type()
		if _, isIface := t.Underlying().(*types.Interface); isIface {
			return
		}
		if types.Implements(t, iface) {
			c.add(res, Item{Label: label, Kind: "type", Detail: "implementa " + types.TypeString(tv.Type, c.qual), Insert: label})
		} else if types.Implements(types.NewPointer(t), iface) {
			c.add(res, Item{Label: "*" + label, Kind: "type", Detail: "implementa " + types.TypeString(tv.Type, c.qual), Insert: "*" + label})
		}
	}
	for _, name := range c.p.Types.Scope().Names() {
		consider(c.p.Types.Scope().Lookup(name), name)
	}
	for _, imp := range c.p.Types.Imports() {
		for _, name := range imp.Scope().Names() {
			if o := imp.Scope().Lookup(name); o.Exported() {
				consider(o, c.qual(imp)+"."+name)
			}
		}
	}
	for _, basic := range []string{"string", "int", "int64", "float64", "bool", "error"} {
		consider(types.Universe.Lookup(basic), basic)
	}
}

// expectedType returns the type the cursor position should produce: right side of an assignment, a return value, a call
// argument, a typed var/const, a composite literal field (tip002).
func (c *completer) expectedType() types.Type {
	var prev ast.Node
	for _, n := range c.path {
		switch n := n.(type) {
		case *ast.AssignStmt:
			for i, r := range n.Rhs {
				if r == prev && i < len(n.Lhs) && len(n.Lhs) == len(n.Rhs) {
					if tv, ok := c.p.Info.Types[n.Lhs[i]]; ok && n.Tok != token.DEFINE {
						return tv.Type
					}
				}
			}
			return nil
		case *ast.ValueSpec:
			if n.Type != nil {
				if tv, ok := c.p.Info.Types[n.Type]; ok {
					return tv.Type
				}
			}
			return nil
		case *ast.ReturnStmt:
			idx := -1
			for i, r := range n.Results {
				if r == prev {
					idx = i
				}
			}
			if idx < 0 {
				return nil
			}
			for _, outer := range c.path {
				var ft *ast.FuncType
				switch f := outer.(type) {
				case *ast.FuncDecl:
					ft = f.Type
				case *ast.FuncLit:
					ft = f.Type
				}
				if ft != nil {
					if tv, ok := c.p.Info.Types[ft]; ok {
						if sig, ok := tv.Type.(*types.Signature); ok && idx < sig.Results().Len() {
							return sig.Results().At(idx).Type()
						}
					}
					if fd, ok := outer.(*ast.FuncDecl); ok {
						if o, ok := c.p.Info.Defs[fd.Name].(*types.Func); ok {
							if sig := o.Type().(*types.Signature); idx < sig.Results().Len() {
								return sig.Results().At(idx).Type()
							}
						}
					}
					return nil
				}
			}
			return nil
		case *ast.CallExpr:
			if prev == n.Fun {
				return nil
			}
			sig, ok := c.callSig(n)
			if !ok {
				return nil
			}
			for i, a := range n.Args {
				if a == prev {
					if sig.Variadic() && i >= sig.Params().Len()-1 {
						return sig.Params().At(sig.Params().Len() - 1).Type().(*types.Slice).Elem()
					}
					if i < sig.Params().Len() {
						return sig.Params().At(i).Type()
					}
				}
			}
			return nil
		case *ast.KeyValueExpr:
			if prev == n.Value {
				if tv, ok := c.p.Info.Types[n.Value]; ok && tv.Type != nil && !isInvalid(tv.Type) {
					return tv.Type
				}
				if id, ok := n.Key.(*ast.Ident); ok {
					if o := c.p.Info.Uses[id]; o != nil {
						return o.Type()
					}
				}
			}
			return nil
		case *ast.BlockStmt, *ast.FuncDecl:
			return nil
		}
		prev = n
	}
	return nil
}

func (c *completer) callSig(call *ast.CallExpr) (*types.Signature, bool) {
	tv, ok := c.p.Info.Types[call.Fun]
	if !ok || tv.Type == nil {
		return nil, false
	}
	sig, ok := tv.Type.Underlying().(*types.Signature)
	return sig, ok
}

// signature describes the innermost call whose parentheses contain the cursor (tip009).
func (c *completer) signature() *Signature {
	for _, n := range c.path {
		call, ok := n.(*ast.CallExpr)
		if !ok || c.pos <= call.Lparen || (call.Rparen.IsValid() && c.pos > call.Rparen) {
			continue
		}
		sig, ok := c.callSig(call)
		if !ok {
			return nil
		}
		s := &Signature{}
		for i := 0; i < sig.Params().Len(); i++ {
			prm := sig.Params().At(i)
			t := types.TypeString(prm.Type(), c.qual)
			if sig.Variadic() && i == sig.Params().Len()-1 {
				t = "..." + strings.TrimPrefix(t, "[]")
			}
			name := prm.Name()
			if name == "" {
				name = "_"
			}
			s.Params = append(s.Params, name+" "+t)
		}
		active := 0
		for i, a := range call.Args {
			if c.pos > a.End() {
				active = i + 1
			}
		}
		if sig.Variadic() && active >= len(s.Params) && len(s.Params) > 0 {
			active = len(s.Params) - 1
		}
		s.Active = active
		name := "func"
		switch f := call.Fun.(type) {
		case *ast.Ident:
			name = f.Name
			if o := c.p.Info.Uses[f]; o != nil {
				s.Doc = c.doc(o)
			}
		case *ast.SelectorExpr:
			name = f.Sel.Name
			if o := c.p.Info.Uses[f.Sel]; o != nil {
				s.Doc = c.doc(o)
			}
		}
		res := ""
		if sig.Results().Len() > 0 {
			res = " " + types.TypeString(sig.Results(), c.qual)
			if sig.Results().Len() == 1 && sig.Results().At(0).Name() == "" {
				res = " " + types.TypeString(sig.Results().At(0).Type(), c.qual)
			}
		}
		s.Label = name + "(" + strings.Join(s.Params, ", ") + ")" + res
		return s
	}
	return nil
}
