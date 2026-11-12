package runner

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"sort"
	"strings"
)

// segment maps a run of lines of the combined main source back to a Jupyter file.
type segment struct {
	file      string
	from, to  int // combined lines [from, to]
	origStart int // original line of combined line `from`
}

// combined is the main package as one source, so the debugger's line breakpoints are unambiguous across files.
type combined struct {
	name     string
	src      string
	segments []segment
}

func (c *combined) toOriginal(line int) (string, int) {
	for _, s := range c.segments {
		if line >= s.from && line <= s.to {
			return s.file, s.origStart + line - s.from
		}
	}
	return "", 0
}

func (c *combined) toCombined(file string, line int) int {
	for _, s := range c.segments {
		if s.file == file {
			l := s.from + line - s.origStart
			if l >= s.from && l <= s.to {
				return l
			}
		}
	}
	return 0
}

// combineMain joins the non-test files of the main package: one package clause, the union of imports, then each file's body.
func (l *Layout) combineMain() (*combined, error) {
	prefix := "src/" + l.ImportPath + "/"
	var names []string
	for k := range l.FS {
		rest := strings.TrimPrefix(k, prefix)
		if strings.HasPrefix(k, prefix) && !strings.Contains(rest, "/") && strings.HasSuffix(k, ".go") && !strings.HasSuffix(k, "_test.go") {
			names = append(names, k)
		}
	}
	sort.Strings(names)
	c := &combined{name: prefix + "main·depuracion.go"}
	var imports []string
	seen := map[string]bool{}
	type body struct {
		file  string
		text  string
		start int
	}
	var bodies []body
	for _, n := range names {
		src := string(l.FS[n].Data)
		fset := token.NewFileSet()
		f, err := parser.ParseFile(fset, n, src, parser.ImportsOnly|parser.ParseComments)
		if err != nil {
			return nil, fmt.Errorf("%s", l.Clean(err.Error()))
		}
		if f.Name.Name != "main" {
			continue
		}
		end := fset.Position(f.Name.End()).Offset
		for _, d := range f.Decls {
			if gd, ok := d.(*ast.GenDecl); ok && gd.Tok == token.IMPORT {
				end = fset.Position(gd.End()).Offset
				for _, sp := range gd.Specs {
					is := sp.(*ast.ImportSpec)
					spec := is.Path.Value
					if is.Name != nil {
						spec = is.Name.Name + " " + spec
					}
					if !seen[spec] {
						seen[spec] = true
						imports = append(imports, spec)
					}
				}
			}
		}
		startLine := fset.Position(f.Name.End()).Line
		if end > fset.Position(f.Name.End()).Offset {
			startLine = strings.Count(src[:end], "\n") + 1
		}
		bodies = append(bodies, body{file: l.Back[n], text: src[end:], start: startLine})
	}
	var b strings.Builder
	b.WriteString("package main\n")
	if len(imports) > 0 {
		b.WriteString("\nimport (\n")
		for _, s := range imports {
			b.WriteString("\t" + s + "\n")
		}
		b.WriteString(")\n")
	}
	line := strings.Count(b.String(), "\n") + 1
	for _, bd := range bodies {
		n := strings.Count(bd.text, "\n")
		c.segments = append(c.segments, segment{file: bd.file, from: line, to: line + n, origStart: bd.start})
		b.WriteString(bd.text)
		if !strings.HasSuffix(bd.text, "\n") {
			b.WriteString("\n")
			n++
		}
		line += n
	}
	c.src = b.String()
	return c, nil
}
