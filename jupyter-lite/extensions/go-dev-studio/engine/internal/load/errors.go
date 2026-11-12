package load

import (
	"go/scanner"
	"go/token"
)

func parseErrorList(err error) []Problem {
	switch e := err.(type) {
	case scanner.ErrorList:
		out := make([]Problem, 0, len(e))
		for _, x := range e {
			out = append(out, Problem{File: x.Pos.Filename, Line: x.Pos.Line, Col: x.Pos.Column, EndLine: x.Pos.Line, EndCol: x.Pos.Column + 1, Message: x.Msg})
		}
		return out
	case *scanner.Error:
		return []Problem{{File: e.Pos.Filename, Line: e.Pos.Line, Col: e.Pos.Column, EndLine: e.Pos.Line, EndCol: e.Pos.Column + 1, Message: e.Msg}}
	}
	return []Problem{{Message: err.Error()}}
}

var _ token.Pos
