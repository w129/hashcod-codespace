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

func TestNormalizeNotionBlocks(t *testing.T) {
	b64 := "QUJD" // «ABC»
	p := &Page{ID: "p1", Title: "Bloques", Font: "serif", Small: true, Locked: true, Blocks: []Block{
		{ID: "a", Type: "th1", Rich: []Span{{T: "Título desplegable"}}, Open: true},
		{ID: "b", Type: "table", Header: true, Rows: [][]string{{"Nombre", "Valor", "Extra"}, {"uno"}, {"dos", "2\x00"}}},
		{ID: "c", Type: "toc"},
		{ID: "d", Type: "breadcrumb"},
		{ID: "e", Type: "link", Page: "p2"},
		{ID: "f", Type: "file", URL: "data:application/pdf;base64," + b64, Title: "informe.pdf"},
		{ID: "g", Type: "audio", URL: "data:audio/mpeg;base64," + b64, Title: "nota.mp3"},
		{ID: "h", Type: "audio", URL: "https://example.com/a.mp3"},
		{ID: "i", Type: "file", URL: "data:text/html,<script>"},
		{ID: "j", Type: "text", Rows: [][]string{{"x"}}, Header: true},
	}}
	if err := normalizePage(p, nil, 1); err != nil {
		t.Fatal(err)
	}
	if p.Font != "serif" || !p.Small || !p.Locked {
		t.Fatalf("opciones de página: %+v", p)
	}
	if got := richPlain(p.Blocks[0].Rich); got != "Título desplegable" || !p.Blocks[0].Open {
		t.Fatalf("título desplegable: %q", got)
	}
	tb := p.Blocks[1]
	if len(tb.Rows) != 3 || len(tb.Rows[1]) != 3 || len(tb.Rows[2]) != 3 || tb.Rows[2][1] != "2" || !tb.Header {
		t.Fatalf("tabla rectangular y limpia: %#v", tb.Rows)
	}
	if p.Blocks[4].Page != "p2" {
		t.Fatal("enlace a página")
	}
	if p.Blocks[5].URL == "" || p.Blocks[6].URL == "" {
		t.Fatal("archivo y audio en data URL se conservan")
	}
	if p.Blocks[7].URL != "" || p.Blocks[8].URL != "" {
		t.Fatal("audio por https (lo bloquea el CSP) y data URL sin base64 se quitan")
	}
	if p.Blocks[9].Rows != nil || p.Blocks[9].Header {
		t.Fatal("solo la tabla guarda celdas")
	}
	if blockPlain(tb) == "" {
		t.Fatal("la tabla entra en la búsqueda")
	}

	big := &Page{ID: "p3", Blocks: []Block{{ID: "t", Type: "table", Rows: make([][]string, maxTableRows+1)}}}
	if err := normalizePage(big, nil, 1); err == nil {
		t.Fatal("tabla con demasiadas filas")
	}
	font := &Page{ID: "p4", Font: "comic"}
	if _ = normalizePage(font, nil, 1); font.Font != "" {
		t.Fatal("tipo de letra desconocido")
	}
}

func TestCleanIcon(t *testing.T) {
	img := "data:image/webp;base64,UklGRg=="
	for in, want := range map[string]string{
		"🚀": "🚀", "👋🏽": "👋🏽", "icon:rocket:blue": "icon:rocket:blue", "icon:arrow-big-down:default": "icon:arrow-big-down:default",
		"icon:rocket:teal": "", "icon:Rocket:blue": "", "icon:../x:red": "", "icon:rocket": "", img: img,
		"data:image/svg+xml;base64,PHN2Zz4=": "", "data:image/png;base64," + strings.Repeat("A", maxIconData): "",
		"<b>": "", "abcdefghijklmnopqrstuvwxyz": "abcdefghijklmnop",
	} {
		if got := cleanIcon(in); got != want {
			t.Errorf("cleanIcon(%.40q) = %.40q, quería %.40q", in, got, want)
		}
	}
}
