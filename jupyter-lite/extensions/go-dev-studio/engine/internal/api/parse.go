package api

import (
	"go/ast"
	"go/parser"
	"go/token"
)

func parserParseImports(name, src string) (*ast.File, error) {
	return parser.ParseFile(token.NewFileSet(), name, src, parser.ImportsOnly)
}
