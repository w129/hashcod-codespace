package main

import (
	"strings"
	"unicode/utf8"
)

// Span es un trozo de texto con formato. El texto de los bloques se guarda como una lista de Span (datos tipados), nunca como
// HTML: el navegador lo pinta creando nodos de texto, así que no hay nada que sanear ni que se pueda inyectar.
// Los saltos de línea dentro de un bloque (Mayús+Intro) son "\n" dentro de T.
type Span struct {
	T     string `json:"t"`
	B     bool   `json:"b,omitempty"`     // negrita
	I     bool   `json:"i,omitempty"`     // cursiva
	U     bool   `json:"u,omitempty"`     // subrayado
	S     bool   `json:"s,omitempty"`     // tachado
	Code  bool   `json:"code,omitempty"`  // código en línea
	Color string `json:"color,omitempty"` // gray … red, o gray_bg … red_bg
	Href  string `json:"href,omitempty"`  // https:, mailto: o #ancla
}

const maxSpans = 4000

func (s Span) sameFormat(o Span) bool {
	return s.B == o.B && s.I == o.I && s.U == o.U && s.S == o.S && s.Code == o.Code && s.Color == o.Color && s.Href == o.Href
}

// cleanText quita caracteres de control (deja \n y \t) y bytes UTF-8 inválidos.
func cleanText(s string) string {
	if !utf8.ValidString(s) {
		s = strings.ToValidUTF8(s, "")
	}
	return strings.Map(func(r rune) rune {
		if r == '\n' || r == '\t' {
			return r
		}
		if r < 0x20 || r == 0x7f || (r >= 0x80 && r < 0xa0) {
			return -1
		}
		return r
	}, s)
}

// normalizeRich valida y compacta el texto con formato: quita trozos vacíos, colores y enlaces no permitidos, y une trozos
// seguidos con el mismo formato. Devuelve error si se pasa de tamaño.
func normalizeRich(in []Span) ([]Span, error) {
	if len(in) > maxSpans {
		return nil, invalid("demasiados trozos de formato en un bloque")
	}
	out := make([]Span, 0, len(in))
	total := 0
	for _, s := range in {
		s.T = cleanText(s.T)
		if s.T == "" {
			continue
		}
		total += len(s.T)
		if total > maxTextBytes {
			return nil, invalid("bloque demasiado largo")
		}
		if s.Color == "default" || (s.Color != "" && !colorRe.MatchString(s.Color)) {
			s.Color = ""
		}
		if s.Href != "" && !(safeHref(s.Href) && len(s.Href) <= 2048) {
			s.Href = ""
		}
		if n := len(out); n > 0 && out[n-1].sameFormat(s) {
			out[n-1].T += s.T
			continue
		}
		out = append(out, s)
	}
	if len(out) == 0 {
		return nil, nil
	}
	return out, nil
}

// richPlain es el texto sin formato (búsqueda, vistas previas, diferencias entre versiones).
func richPlain(spans []Span) string {
	var b strings.Builder
	for _, s := range spans {
		b.WriteString(s.T)
	}
	return b.String()
}

// blockPlain: el texto de un bloque, sea de formato (Rich) o plano (código, ecuación).
func blockPlain(bl Block) string {
	if bl.Type == "code" || bl.Type == "equation" {
		return bl.Text
	}
	if bl.Type == "table" {
		lines := make([]string, 0, len(bl.Rows))
		for _, r := range bl.Rows {
			lines = append(lines, strings.Join(r, " · "))
		}
		return strings.Join(lines, "\n")
	}
	return richPlain(bl.Rich)
}

// richTypes son los bloques que llevan texto con formato.
var richTypes = map[string]bool{
	"text": true, "h1": true, "h2": true, "h3": true, "bullet": true, "number": true, "todo": true, "toggle": true,
	"quote": true, "callout": true, "th1": true, "th2": true, "th3": true,
}

// plain construye un texto sin formato (para bloques que crea el servidor).
func plain(t string) []Span { return []Span{{T: t}} }
