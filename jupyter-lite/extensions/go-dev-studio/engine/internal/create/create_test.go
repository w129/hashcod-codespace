package create

import (
	"strings"
	"testing"
)

func TestEveryKindProducesValidFiles(t *testing.T) {
	for _, k := range Kinds {
		res, err := Create(Request{Dir: "proyectos", Kind: k.ID, Name: "cliente", Package: "tienda", Symbol: "Sumar", Module: "example.com/tienda"})
		if err != nil {
			t.Errorf("%s: %v", k.ID, err)
			continue
		}
		if len(res.Files) == 0 || res.Open == "" || !strings.HasPrefix(res.Open, "proyectos/") {
			t.Errorf("%s: %+v", k.ID, res)
		}
	}
}

func TestValidation(t *testing.T) {
	bad := []Request{
		{Kind: "main", Name: "../fuera"},
		{Kind: "main", Name: "Mal Nombre"},
		{Kind: "file", Name: "x", Package: "Tienda"},
		{Kind: "struct", Name: "x", Package: "p", Symbol: "func"},
		{Kind: "module", Module: "no válido"},
		{Kind: "main", Name: "x", Dir: "../.."},
	}
	for _, r := range bad {
		if _, err := Create(r); err == nil {
			t.Errorf("must be refused: %+v", r)
		}
	}
}
