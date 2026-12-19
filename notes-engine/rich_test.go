package main

import (
	"strings"
	"testing"
)

func TestNormalizeRich(t *testing.T) {
	got, err := normalizeRich([]Span{
		{T: "hola ", B: true}, {T: "mundo", B: true}, {T: ""}, {T: "x\x00y\u0085", Color: "red_bg"},
		{T: "enlace", Href: "javascript:alert(1)"}, {T: "ok", Href: "https://hashcod.com/a"}, {T: "c", Color: "url(x)"},
		{T: "d", Color: "default"}, {T: "a\nb"},
	})
	if err != nil {
		t.Fatal(err)
	}
	want := []Span{{T: "hola mundo", B: true}, {T: "xy", Color: "red_bg"}, {T: "enlace"}, {T: "ok", Href: "https://hashcod.com/a"}, {T: "cda\nb"}}
	if len(got) != len(want) {
		t.Fatalf("got %+v", got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("trozo %d: got %+v want %+v", i, got[i], want[i])
		}
	}
	if _, err := normalizeRich([]Span{{T: strings.Repeat("a", maxTextBytes+1)}}); err == nil {
		t.Fatal("aceptó un bloque demasiado largo")
	}
	if r, _ := normalizeRich([]Span{{T: ""}}); r != nil {
		t.Fatal("un bloque vacío debe quedar sin trozos")
	}
}

func TestNormalizePageRichPerType(t *testing.T) {
	p := &Page{ID: "p", Blocks: []Block{
		{ID: "a", Type: "code", Text: "x := 1\x07", Rich: plain("no")},
		{ID: "b", Type: "divider", Text: "x", Rich: plain("no")},
		{ID: "c", Type: "h1", Text: "<b>x</b>", Rich: plain("Título")},
		{ID: "d", Type: "image", Caption: "pie\x00 de foto"},
	}}
	if err := normalizePage(p, nil, 1); err != nil {
		t.Fatal(err)
	}
	b := p.Blocks
	if b[0].Text != "x := 1" || b[0].Rich != nil || b[1].Text != "" || b[1].Rich != nil || b[2].Text != "" || richPlain(b[2].Rich) != "Título" || b[3].Caption != "pie de foto" {
		t.Fatalf("%+v", b)
	}
}
