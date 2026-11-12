package complete

import (
	"go/ast"
	"strconv"
	"strings"

	"hashcod.dev/godev/internal/edit"
	"hashcod.dev/godev/internal/load"
)

// addImport returns the edit that adds `import "path"` to file: into an existing parenthesized block, after a single import,
// or after the package clause.
func addImport(p *load.Package, name string, f *ast.File, path string) []edit.Edit {
	q := strconv.Quote(path)
	for _, d := range f.Decls {
		gd, ok := d.(*ast.GenDecl)
		if !ok || gd.Tok.String() != "import" {
			continue
		}
		if gd.Lparen.IsValid() {
			at := p.Offset(gd.Rparen)
			return []edit.Edit{{File: name, Start: at, End: at, New: "\t" + q + "\n"}}
		}
		at := p.Offset(gd.End())
		return []edit.Edit{{File: name, Start: at, End: at, New: "\nimport " + q}}
	}
	at := p.Offset(f.Name.End())
	return []edit.Edit{{File: name, Start: at, End: at, New: "\n\nimport " + q}}
}

type template struct{ name, detail, body string }

// templates are GoLand-style live templates (completion/tip005); ${n:…} are fields, $0 the final cursor.
func templates(inFunc bool) []template {
	if !inFunc {
		return []template{
			{"func", "función", "func ${1:nombre}(${2}) ${3}{\n\t$0\n}"},
			{"meth", "método", "func (${1:r} ${2:*Tipo}) ${3:Nombre}(${4}) ${5}{\n\t$0\n}"},
			{"struct", "tipo struct", "type ${1:Nombre} struct {\n\t$0\n}"},
			{"interface", "tipo interface", "type ${1:Nombre} interface {\n\t$0\n}"},
			{"main", "func main", "func main() {\n\t$0\n}"},
			{"test", "función de prueba", "func Test${1:Nombre}(t *testing.T) {\n\t$0\n}"},
			{"bench", "benchmark", "func Benchmark${1:Nombre}(b *testing.B) {\n\tfor b.Loop() {\n\t\t$0\n\t}\n}"},
			{"tabletest", "prueba por tabla con subpruebas", "func Test${1:Nombre}(t *testing.T) {\n\ttests := []struct {\n\t\tname string\n\t\tin   ${2:int}\n\t\twant ${3:int}\n\t}{\n\t\t{\"${4:caso}\", ${5}, ${6}},\n\t}\n\tfor _, tt := range tests {\n\t\tt.Run(tt.name, func(t *testing.T) {\n\t\t\t$0\n\t\t})\n\t}\n}"},
		}
	}
	return []template{
		{"iferr", "if err != nil { return err }", "if err != nil {\n\treturn ${1:err}\n}"},
		{"for", "for range", "for ${1:i}, ${2:v} := range ${3:lista} {\n\t$0\n}"},
		{"fori", "for con índice", "for ${1:i} := 0; ${1:i} < ${2:n}; ${1:i}++ {\n\t$0\n}"},
		{"forr", "for range sin índice", "for _, ${1:v} := range ${2:lista} {\n\t$0\n}"},
		{"switch", "switch", "switch ${1:x} {\ncase ${2}:\n\t$0\n}"},
		{"select", "select", "select {\ncase ${1:v} := <-${2:ch}:\n\t$0\n}"},
		{"gofunc", "go func() { }()", "go func() {\n\t$0\n}()"},
		{"errorf", "fmt.Errorf con %w", "fmt.Errorf(\"${1:contexto}: %w\", ${2:err})"},
		{"trun", "t.Run subprueba", "t.Run(\"${1:caso}\", func(t *testing.T) {\n\t$0\n})"},
	}
}

var _ = strings.TrimSpace
