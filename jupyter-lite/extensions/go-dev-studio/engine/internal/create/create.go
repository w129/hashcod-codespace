// Package create is Go File Creator's engine: it validates names (Go identifiers, package names, module paths, file names) and
// generates gofmt-formatted, parse-checked Go files from templates (GoLand editing/tip004 templates, editing/tip005 types,
// modules/tip001 go.mod, completion/tip005 reusable templates). It never writes: the browser checks for existing files and asks.
package create

import (
	"fmt"
	"go/format"
	"go/parser"
	"go/token"
	"path"
	"regexp"
	"strings"

	"hashcod.dev/godev/internal/gomod"
)

// Request describes what to create.
type Request struct {
	Dir     string `json:"dir"`     // folder in the file browser ("" = root)
	Kind    string `json:"kind"`    // file, main, struct, interface, func, test, bench, template, module, project
	Name    string `json:"name"`    // file name (without .go) or project folder
	Package string `json:"package"` // package clause
	Symbol  string `json:"symbol"`  // type / function / interface name
	Module  string `json:"module"`  // module path (module, project)
}

// File is one file to write.
type File struct {
	Path    string `json:"path"`
	Content string `json:"content"`
}

// Result lists the files and which one to open.
type Result struct {
	Files []File `json:"files"`
	Open  string `json:"open"`
}

var fileNameRe = regexp.MustCompile(`^[a-z0-9][a-z0-9_\-]*$`)

// Kinds are the creatable kinds with their labels (for the dialog).
var Kinds = []struct{ ID, Label string }{
	{"main", "Programa (package main)"}, {"file", "Archivo del paquete"}, {"struct", "Struct con constructor"},
	{"interface", "Interfaz"}, {"func", "Función documentada"}, {"test", "Pruebas con subpruebas"}, {"bench", "Benchmark"},
	{"template", "Plantilla text/template"}, {"module", "Módulo (go mod init)"}, {"project", "Proyecto completo"},
}

func checkIdent(what, s string) error {
	if !token.IsIdentifier(s) || token.IsKeyword(s) || s == "_" {
		return fmt.Errorf("%s «%s» no es un identificador válido de Go", what, s)
	}
	return nil
}

func checkPackage(s string) error {
	if err := checkIdent("el paquete", s); err != nil {
		return err
	}
	if strings.ToLower(s) != s {
		return fmt.Errorf("el paquete «%s» debe ir en minúsculas", s)
	}
	return nil
}

func checkDir(dir string) error {
	if dir == "" {
		return nil
	}
	clean := path.Clean(dir)
	if clean != dir || strings.HasPrefix(dir, "/") || strings.HasPrefix(dir, "..") || strings.Contains(dir, "/../") {
		return fmt.Errorf("carpeta no permitida: %s", dir)
	}
	return nil
}

func join(dir, name string) string {
	if dir == "" {
		return name
	}
	return dir + "/" + name
}

func gofile(p string, src string) (File, error) {
	out, err := format.Source([]byte(src))
	if err != nil {
		return File{}, fmt.Errorf("plantilla no válida para %s: %v", p, err)
	}
	if _, err := parser.ParseFile(token.NewFileSet(), p, out, parser.AllErrors); err != nil {
		return File{}, err
	}
	return File{Path: p, Content: string(out)}, nil
}

func exported(s string) string   { return strings.ToUpper(s[:1]) + s[1:] }
func lowerFirst(s string) string { return strings.ToLower(s[:1]) + s[1:] }

// Create validates req and returns the files.
func Create(req Request) (Result, error) {
	if err := checkDir(req.Dir); err != nil {
		return Result{}, err
	}
	name := strings.TrimSuffix(strings.TrimSpace(req.Name), ".go")
	pkg := strings.TrimSpace(req.Package)
	sym := strings.TrimSpace(req.Symbol)
	needName := func() error {
		if !fileNameRe.MatchString(name) {
			return fmt.Errorf("nombre de archivo no válido: usa minúsculas, números, - o _ (ej. «cliente»)")
		}
		return nil
	}
	needPkg := func() error {
		if pkg == "" {
			pkg = "main"
		}
		return checkPackage(pkg)
	}
	needSym := func(what string) error {
		if sym == "" {
			return fmt.Errorf("indica el nombre del %s", what)
		}
		return checkIdent("el nombre", sym)
	}
	var files []File
	add := func(p, src string) error {
		f, err := gofile(p, src)
		if err != nil {
			return err
		}
		files = append(files, f)
		return nil
	}
	switch req.Kind {
	case "file":
		if err := firstErr(needName(), needPkg()); err != nil {
			return Result{}, err
		}
		if err := add(join(req.Dir, name+".go"), fmt.Sprintf("package %s\n", pkg)); err != nil {
			return Result{}, err
		}
	case "main":
		if err := needName(); err != nil {
			return Result{}, err
		}
		if err := add(join(req.Dir, name+".go"), "package main\n\nimport \"fmt\"\n\nfunc main() {\n\tfmt.Println(\"Hola desde Go\")\n}\n"); err != nil {
			return Result{}, err
		}
	case "struct":
		if err := firstErr(needName(), needPkg(), needSym("tipo")); err != nil {
			return Result{}, err
		}
		t := exported(sym)
		r := lowerFirst(sym)[:1]
		src := fmt.Sprintf("package %s\n\nimport \"fmt\"\n\n// %s representa … (describe el tipo).\ntype %s struct {\n\tNombre string\n}\n\n// New%s crea un %s.\nfunc New%s(nombre string) *%s {\n\treturn &%s{Nombre: nombre}\n}\n\n// String implementa fmt.Stringer.\nfunc (%s *%s) String() string {\n\treturn fmt.Sprintf(\"%s(%%s)\", %s.Nombre)\n}\n", pkg, t, t, t, t, t, t, t, r, t, t, r)
		if err := add(join(req.Dir, name+".go"), src); err != nil {
			return Result{}, err
		}
	case "interface":
		if err := firstErr(needName(), needPkg(), needSym("interfaz")); err != nil {
			return Result{}, err
		}
		t := exported(sym)
		src := fmt.Sprintf("package %s\n\n// %s describe … (qué comportamiento pide).\ntype %s interface {\n\t// Ejecutar hace el trabajo y devuelve un error si falla.\n\tEjecutar() error\n}\n", pkg, t, t)
		if err := add(join(req.Dir, name+".go"), src); err != nil {
			return Result{}, err
		}
	case "func":
		if err := firstErr(needName(), needPkg(), needSym("función")); err != nil {
			return Result{}, err
		}
		src := fmt.Sprintf("package %s\n\n// %s … (describe qué hace).\nfunc %s(a, b int) int {\n\treturn a + b\n}\n", pkg, sym, sym)
		if err := add(join(req.Dir, name+".go"), src); err != nil {
			return Result{}, err
		}
	case "test":
		if err := firstErr(needName(), needPkg(), needSym("función a probar")); err != nil {
			return Result{}, err
		}
		src := fmt.Sprintf("package %s\n\nimport \"testing\"\n\nfunc Test%s(t *testing.T) {\n\ttests := []struct {\n\t\tname string\n\t\ta, b int\n\t\twant int\n\t}{\n\t\t{\"ceros\", 0, 0, 0},\n\t\t{\"positivos\", 2, 3, 5},\n\t}\n\tfor _, tt := range tests {\n\t\tt.Run(tt.name, func(t *testing.T) {\n\t\t\tif got := %s(tt.a, tt.b); got != tt.want {\n\t\t\t\tt.Errorf(\"%s(%%d, %%d) = %%d; quiero %%d\", tt.a, tt.b, got, tt.want)\n\t\t\t}\n\t\t})\n\t}\n}\n", pkg, exported(sym), sym, sym)
		if err := add(join(req.Dir, strings.TrimSuffix(name, "_test")+"_test.go"), src); err != nil {
			return Result{}, err
		}
	case "bench":
		if err := firstErr(needName(), needPkg(), needSym("función a medir")); err != nil {
			return Result{}, err
		}
		src := fmt.Sprintf("package %s\n\nimport \"testing\"\n\nfunc Benchmark%s(b *testing.B) {\n\tfor i := 0; i < b.N; i++ {\n\t\t%s(i, i)\n\t}\n}\n", pkg, exported(sym), sym)
		if err := add(join(req.Dir, strings.TrimSuffix(name, "_test")+"_test.go"), src); err != nil {
			return Result{}, err
		}
	case "template":
		if err := needName(); err != nil {
			return Result{}, err
		}
		src := "package main\n\nimport (\n\t\"os\"\n\t\"text/template\"\n)\n\n// Pedido son los datos que pinta la plantilla.\ntype Pedido struct {\n\tCliente   string\n\tArticulos []string\n}\n\nconst plantilla = `Hola {{.Cliente}}, tu pedido:\n{{range $i, $a := .Articulos}}  {{$i}}. {{$a}}\n{{else}}  (vacío)\n{{end}}`\n\nfunc main() {\n\tt := template.Must(template.New(\"pedido\").Parse(plantilla))\n\tif err := t.Execute(os.Stdout, Pedido{Cliente: \"Ana\", Articulos: []string{\"libro\", \"lápiz\"}}); err != nil {\n\t\tpanic(err)\n\t}\n}\n"
		if err := add(join(req.Dir, name+".go"), src); err != nil {
			return Result{}, err
		}
	case "module":
		mod, err := gomod.Init(strings.TrimSpace(req.Module), "")
		if err != nil {
			return Result{}, err
		}
		files = append(files, File{Path: join(req.Dir, "go.mod"), Content: mod})
	case "project":
		if !fileNameRe.MatchString(name) {
			return Result{}, fmt.Errorf("nombre de proyecto no válido: usa minúsculas, números, - o _")
		}
		modPath := strings.TrimSpace(req.Module)
		if modPath == "" {
			modPath = "example.com/" + name
		}
		mod, err := gomod.Init(modPath, "")
		if err != nil {
			return Result{}, err
		}
		if pkg == "" || pkg == "main" {
			pkg = "saludo"
		}
		if err := checkPackage(pkg); err != nil {
			return Result{}, err
		}
		root := join(req.Dir, name)
		files = append(files, File{Path: root + "/go.mod", Content: mod})
		steps := []struct{ p, src string }{
			{root + "/main.go", fmt.Sprintf("package main\n\nimport (\n\t\"fmt\"\n\n\t%q\n)\n\nfunc main() {\n\tfmt.Println(%s.Saludar(\"mundo\"))\n}\n", modPath+"/internal/"+pkg, pkg)},
			{root + "/internal/" + pkg + "/" + pkg + ".go", fmt.Sprintf("// Package %s saluda.\npackage %s\n\n// Saludar devuelve un saludo para nombre.\nfunc Saludar(nombre string) string {\n\treturn \"Hola, \" + nombre\n}\n", pkg, pkg)},
			{root + "/internal/" + pkg + "/" + pkg + "_test.go", fmt.Sprintf("package %s\n\nimport \"testing\"\n\nfunc TestSaludar(t *testing.T) {\n\tif got := Saludar(\"Ana\"); got != \"Hola, Ana\" {\n\t\tt.Errorf(\"Saludar = %%q\", got)\n\t}\n}\n", pkg)},
		}
		for _, s := range steps {
			if err := add(s.p, s.src); err != nil {
				return Result{}, err
			}
		}
		files = append(files, File{Path: root + "/README.md", Content: fmt.Sprintf("# %s\n\nMódulo `%s`.\n\n- `main.go`: el programa.\n- `internal/%s`: el paquete y sus pruebas (Go Test Lab).\n", name, modPath, pkg)})
		return Result{Files: files, Open: root + "/main.go"}, nil
	default:
		return Result{}, fmt.Errorf("tipo de archivo desconocido: %s", req.Kind)
	}
	return Result{Files: files, Open: files[0].Path}, nil
}

func firstErr(errs ...error) error {
	for _, e := range errs {
		if e != nil {
			return e
		}
	}
	return nil
}
