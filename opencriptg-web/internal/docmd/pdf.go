package docmd

import (
	"bytes"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
	"unicode"

	"github.com/ledongthuc/pdf"
)

// pdfToMD extrae el texto de cada página respetando el orden de lectura y deduce encabezados por el
// tamaño de letra (más grande que el texto normal) y párrafos por el espacio entre líneas.
func pdfToMD(data []byte) (*Result, error) {
	r, err := pdf.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "encrypt") {
			return nil, errors.New("el PDF está protegido con contraseña")
		}
		return nil, fmt.Errorf("no se pudo abrir el PDF: %v", err)
	}
	n := r.NumPage()
	type line struct {
		text  string
		cells []string
		size  float64
		bold  bool
		y     float64
		page  int
	}
	var lines []line
	var sizes []float64
	for i := 1; i <= n; i++ {
		p := r.Page(i)
		if p.V.IsNull() {
			continue
		}
		glyphs := p.Content().Text
		if len(glyphs) == 0 {
			continue
		}
		// agrupa las letras en líneas por su altura (Y) y las ordena de arriba abajo y de izquierda a derecha
		sort.SliceStable(glyphs, func(a, b int) bool {
			ga, gb := glyphs[a], glyphs[b]
			tol := math.Max(ga.FontSize, gb.FontSize) * 0.35
			if math.Abs(ga.Y-gb.Y) > tol {
				return ga.Y > gb.Y
			}
			return ga.X < gb.X
		})
		var cur []pdf.Text
		emit := func() {
			if len(cur) == 0 {
				return
			}
			sort.SliceStable(cur, func(a, b int) bool { return cur[a].X < cur[b].X })
			// el lector a veces inserta letras fantasma (comas, «h»…) en los cambios de fuente: glifos que ocupan
			// la misma posición que el siguiente, o que aparecen tras un espacio o un punto al final de la línea
			kept := cur[:0:0]
			for k, g := range cur {
				if len([]rune(g.S)) == 1 && g.S != " " {
					prev := ""
					if len(kept) > 0 {
						prev = kept[len(kept)-1].S
					}
					overlap := k+1 < len(cur) && math.Abs(cur[k+1].X-g.X) < 0.6 && (cur[k+1].S != " " || k+2 >= len(cur))
					last := k == len(cur)-1
					if overlap || (g.S == "," && (prev == " " || prev == "." || prev == ":" || prev == ";" || prev == "," || prev == "")) || (last && (prev == " " || prev == ".") && !unicode.IsDigit([]rune(g.S)[0])) {
						continue
					}
				}
				kept = append(kept, g)
			}
			cur = kept
			var b strings.Builder
			var cells []string
			cellStart := 0
			lastEnd, maxSize := -1.0, 0.0
			bold, glyphsN := 0, 0
			for _, g := range cur {
				if g.S == "" {
					continue
				}
				gap := g.X - lastEnd
				if lastEnd >= 0 && gap > g.FontSize*1.4 { // hueco grande: otra celda de una tabla
					cells = append(cells, strings.TrimSpace(b.String()[cellStart:]))
					b.WriteString(" ")
					cellStart = b.Len()
				} else if lastEnd >= 0 && gap > g.FontSize*0.16 && !strings.HasSuffix(b.String(), " ") && g.S != " " {
					b.WriteString(" ")
				}
				b.WriteString(g.S)
				lastEnd = g.X + g.W
				maxSize = math.Max(maxSize, g.FontSize)
				if g.S != " " {
					glyphsN++
					if strings.Contains(strings.ToLower(g.Font), "bold") || strings.Contains(strings.ToLower(g.Font), "black") || strings.Contains(strings.ToLower(g.Font), "heavy") {
						bold++
					}
				}
			}
			if len(cells) > 0 {
				cells = append(cells, strings.TrimSpace(b.String()[cellStart:]))
			}
			t := strings.Join(strings.Fields(b.String()), " ")
			if t != "" {
				lines = append(lines, line{text: t, cells: cells, size: maxSize, bold: glyphsN > 0 && bold*10 >= glyphsN*9, y: cur[0].Y, page: i})
				for range strings.Fields(t) {
					sizes = append(sizes, maxSize)
				}
			}
			cur = cur[:0]
		}
		for _, g := range glyphs {
			if len(cur) > 0 && math.Abs(g.Y-cur[0].Y) > math.Max(g.FontSize, cur[0].FontSize)*0.35 {
				emit()
			}
			cur = append(cur, g)
		}
		emit()
	}
	res := &Result{Format: "PDF", Pages: n}
	if len(lines) == 0 {
		res.Warnings = append(res.Warnings, "El PDF no tiene texto seleccionable (probablemente es un escaneo). Para leerlo, exporta sus páginas como imagen y súbelas: se leerán con OCR.")
		return res, nil
	}
	sort.Float64s(sizes)
	body := sizes[len(sizes)/2]
	var out strings.Builder
	var para []string
	flush := func() {
		if len(para) > 0 {
			out.WriteString(joinLines(para) + "\n\n")
			para = nil
		}
	}
	prev := line{page: -1}
	var table [][]string
	flushTable := func() {
		if len(table) >= 2 {
			out.WriteString(Table(table) + "\n")
		} else if len(table) == 1 {
			out.WriteString(strings.Join(table[0], " ") + "\n\n")
		}
		table = nil
	}
	for _, l := range lines {
		gap := prev.y - l.y
		newPara := l.page != prev.page || gap > l.size*1.75 || gap < 0
		short := len([]rune(l.text)) < 120 && !strings.HasSuffix(l.text, ".") && !strings.HasSuffix(l.text, ",")
		if len(l.cells) == 2 && isBullet(l.cells[0]+" ") {
			flushTable()
			flush()
			out.WriteString("- " + l.cells[1] + "\n")
			prev = l
			continue
		}
		if len(l.cells) >= 2 {
			flush()
			if len(table) > 0 && len(table[0]) != len(l.cells) {
				flushTable()
			}
			table = append(table, l.cells)
			prev = l
			continue
		}
		flushTable()
		switch {
		case body > 0 && l.size >= body*1.3 && short:
			flush()
			out.WriteString("# " + l.text + "\n\n")
		case body > 0 && l.size >= body*1.12 && short:
			flush()
			out.WriteString("## " + l.text + "\n\n")
		case l.bold && short && len([]rune(l.text)) < 90 && newPara:
			flush()
			out.WriteString("### " + l.text + "\n\n")
		case isBullet(l.text):
			flush()
			out.WriteString("- " + strings.TrimSpace(strings.TrimLeft(l.text, "•·▪◦‣-–*")) + "\n")
		default:
			if newPara {
				flush()
			}
			para = append(para, l.text)
		}
		prev = l
	}
	flushTable()
	flush()
	res.Markdown = out.String()
	return res, nil
}

func isBullet(s string) bool {
	for _, p := range []string{"• ", "· ", "▪ ", "◦ ", "‣ ", "– ", "- ", "* ", "\uf0b7 ", "\uf0a7 ", "\uf076 "} {
		if strings.HasPrefix(s, p) {
			return true
		}
	}
	return false
}

// joinLines une las líneas de un párrafo y repara las palabras cortadas con guion al final de línea.
func joinLines(ls []string) string {
	var b strings.Builder
	for i, l := range ls {
		if i > 0 {
			prev := b.String()
			if strings.HasSuffix(prev, "-") && len(l) > 0 && l[0] >= 'a' && l[0] <= 'z' {
				s := strings.TrimSuffix(prev, "-")
				b.Reset()
				b.WriteString(s)
			} else {
				b.WriteString(" ")
			}
		}
		b.WriteString(l)
	}
	return b.String()
}
