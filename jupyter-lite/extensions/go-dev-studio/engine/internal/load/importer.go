package load

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"go/types"
	"sort"
	"strings"

	"hashcod.dev/godev/internal/stdtypes"
)

// importer resolves standard packages from the bundle and downloaded-module packages from their source, type-checking those
// recursively (their own imports go through the same importer). Unknown paths become empty, incomplete packages so the rest of
// the file still checks; they are listed in missing.
type importer struct {
	u       *stdtypes.Universe
	modules map[string]map[string]string
	fset    *token.FileSet
	done    map[string]*types.Package
	missing []string
	stack   []string
	files   []*ast.File
}

func (im *importer) Import(path string) (*types.Package, error) {
	if im.u.Has(path) || path == "unsafe" {
		return im.u.Import(path)
	}
	if p, ok := im.done[path]; ok {
		return p, nil
	}
	files, ok := im.modules[path]
	if !ok {
		im.missing = append(im.missing, path)
		p := types.NewPackage(path, lastElem(path))
		im.done[path] = p
		return p, fmt.Errorf("no se encontró el paquete %q: añade su módulo con Go Module Manager", path)
	}
	for _, s := range im.stack {
		if s == path {
			return nil, fmt.Errorf("ciclo de importación en %s", path)
		}
	}
	im.stack = append(im.stack, path)
	defer func() { im.stack = im.stack[:len(im.stack)-1] }()
	names := make([]string, 0, len(files))
	for n := range files {
		if strings.HasSuffix(n, ".go") && !strings.HasSuffix(n, "_test.go") {
			names = append(names, n)
		}
	}
	sort.Strings(names)
	var parsed []*ast.File
	name := ""
	for _, n := range names {
		f, err := parser.ParseFile(im.fset, path+"/"+n, files[n], parser.SkipObjectResolution|parser.ParseComments)
		if f == nil || err != nil || ignored(f) || f.Name.Name == "main" || strings.HasSuffix(f.Name.Name, "_test") {
			continue
		}
		if name == "" {
			name = f.Name.Name
		}
		if f.Name.Name == name {
			parsed = append(parsed, f)
			im.files = append(im.files, f)
		}
	}
	conf := types.Config{Importer: im, GoVersion: GoVersion, Sizes: types.SizesFor("gc", "wasm"), Error: func(error) {}, IgnoreFuncBodies: true}
	p, _ := conf.Check(path, im.fset, parsed, nil)
	im.done[path] = p
	return p, nil
}

func lastElem(p string) string {
	if i := strings.LastIndex(p, "/"); i >= 0 {
		p = p[i+1:]
	}
	if len(p) > 1 && p[0] == 'v' && strings.Trim(p[1:], "0123456789") == "" {
		return p
	}
	return strings.ReplaceAll(p, "-", "_")
}
