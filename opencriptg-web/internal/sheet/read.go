package sheet

import (
	"bytes"
	"encoding/csv"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"math"
	"path"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

// Supported dice si la herramienta puede abrir el archivo como hoja de cálculo.
func Supported(name string) bool {
	switch strings.ToLower(path.Ext(name)) {
	case ".xlsx", ".xlsm", ".ods", ".csv", ".tsv", ".tab":
		return true
	}
	return false
}

// Read abre un archivo de hoja de cálculo.
func Read(name string, data []byte) (*Workbook, error) {
	switch strings.ToLower(path.Ext(name)) {
	case ".xlsx", ".xlsm":
		return ReadXLSX(name, data)
	case ".ods":
		return ReadODS(name, data)
	case ".csv", ".tsv", ".tab":
		return ReadCSV(name, data)
	case ".xls":
		return nil, errors.New("el formato .xls antiguo (Excel 97-2003) no se admite: guárdalo como .xlsx")
	}
	return nil, errors.New("formato no admitido: usa .xlsx, .ods, .csv o .tsv")
}

// ── CSV ──

var reNum = regexp.MustCompile(`^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$`)

// ReadCSV lee un CSV/TSV detectando el separador (coma, punto y coma o tabulador) y la codificación.
func ReadCSV(name string, data []byte) (*Workbook, error) {
	data = bytes.TrimPrefix(data, []byte("\xEF\xBB\xBF"))
	if !utf8.Valid(data) { // Windows-1252 / Latin-1
		var b strings.Builder
		for _, c := range data {
			b.WriteRune(rune(c))
		}
		data = []byte(b.String())
	}
	sep := ','
	if ext := strings.ToLower(path.Ext(name)); ext == ".tsv" || ext == ".tab" {
		sep = '\t'
	} else {
		first := string(data[:min(len(data), 4096)])
		if i := strings.IndexByte(first, '\n'); i > 0 {
			first = first[:i]
		}
		best := strings.Count(first, ",")
		for _, s := range []rune{';', '\t', '|'} {
			if n := strings.Count(first, string(s)); n > best {
				best, sep = n, s
			}
		}
	}
	r := csv.NewReader(bytes.NewReader(data))
	r.Comma, r.FieldsPerRecord, r.LazyQuotes = sep, -1, true
	w := New(strings.TrimSuffix(name, path.Ext(name)))
	sh := w.AddSheet(strings.TrimSuffix(path.Base(name), path.Ext(name)))
	total := 0
	for row := 0; ; row++ {
		rec, err := r.Read()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, fmt.Errorf("CSV dañado en la fila %d", row+1)
		}
		if row >= MaxRows {
			break
		}
		for c, v := range rec {
			if v == "" || c >= MaxCols {
				continue
			}
			total++
			if total > MaxCells {
				return nil, fmt.Errorf("el CSV tiene más de %d celdas", MaxCells)
			}
			sh.Set(row, c, guess(v))
		}
	}
	fixSize(sh)
	return w, nil
}

func guess(v string) *Cell {
	t := strings.TrimSpace(v)
	if strings.HasPrefix(t, "=") && len(t) > 1 {
		return &Cell{F: t}
	}
	if reNum.MatchString(t) && !(len(t) > 1 && t[0] == '0' && t[1] != '.') { // conserva ceros a la izquierda (códigos)
		if f, err := strconv.ParseFloat(t, 64); err == nil && !math.IsInf(f, 0) {
			return &Cell{V: f, T: TNumber}
		}
	}
	switch strings.ToUpper(t) {
	case "TRUE", "VERDADERO":
		return &Cell{V: true, T: TBoolean}
	case "FALSE", "FALSO":
		return &Cell{V: false, T: TBoolean}
	}
	return &Cell{V: v, T: TString}
}

// ── ODS (OpenDocument) ──

type odsNode struct {
	XMLName xml.Name
	Attr    []xml.Attr `xml:",any,attr"`
	Nodes   []odsNode  `xml:",any"`
	Text    string     `xml:",chardata"`
}

func (n *odsNode) attr(local string) string {
	for _, a := range n.Attr {
		if a.Name.Local == local {
			return a.Value
		}
	}
	return ""
}

func (n *odsNode) text() string {
	var b strings.Builder
	var walk func(x *odsNode, top bool)
	walk = func(x *odsNode, top bool) {
		switch x.XMLName.Local {
		case "s":
			c, _ := strconv.Atoi(x.attr("c"))
			b.WriteString(strings.Repeat(" ", max(1, c)))
			return
		case "tab":
			b.WriteString("\t")
			return
		case "line-break":
			b.WriteString("\n")
			return
		case "annotation":
			return
		}
		if !top {
			b.WriteString(x.Text)
		}
		for i := range x.Nodes {
			walk(&x.Nodes[i], false)
		}
	}
	first := true
	for i := range n.Nodes {
		if n.Nodes[i].XMLName.Local == "p" {
			if !first {
				b.WriteString("\n")
			}
			first = false
			walk(&n.Nodes[i], false)
		}
	}
	return b.String()
}

var reODSRef = regexp.MustCompile(`\[(\$?'?[^\[\].]*'?)?\.(\$?[A-Z]+\$?\d+)(?::\.?(\$?[A-Z]+\$?\d+))?\]`)

// odsFormula: "of:=SUM([.A1:.A3];[Hoja2.B1])" → "=SUM(A1:A3,Hoja2!B1)".
func odsFormula(f string) string {
	if i := strings.Index(f, ":="); i >= 0 && i < 6 {
		f = f[i+1:]
	}
	f = reODSRef.ReplaceAllStringFunc(f, func(m string) string {
		g := reODSRef.FindStringSubmatch(m)
		ref := g[2]
		if g[3] != "" {
			ref += ":" + g[3]
		}
		if sh := strings.TrimPrefix(g[1], "$"); sh != "" {
			return sh + "!" + ref
		}
		return ref
	})
	var b strings.Builder
	inStr := false
	for _, r := range f {
		if r == '"' {
			inStr = !inStr
		}
		if r == ';' && !inStr {
			r = ','
		}
		b.WriteRune(r)
	}
	out := b.String()
	if !strings.HasPrefix(out, "=") {
		out = "=" + out
	}
	return out
}

func odsLen(s string) float64 { // "2.258cm", "0.889in", "64.01pt", "12mm" → píxeles
	s = strings.TrimSpace(s)
	for unit, k := range map[string]float64{"cm": 96 / 2.54, "mm": 96 / 25.4, "in": 96, "pt": 96.0 / 72, "pc": 16, "px": 1} {
		if strings.HasSuffix(s, unit) {
			if v, err := strconv.ParseFloat(strings.TrimSuffix(s, unit), 64); err == nil {
				return math.Round(v * k)
			}
		}
	}
	return 0
}

// ReadODS lee un .ods (valores, fórmulas, celdas combinadas, anchos de columna y negrita).
func ReadODS(name string, data []byte) (*Workbook, error) {
	z, err := openZip(data)
	if err != nil {
		return nil, err
	}
	b, err := z.read("content.xml")
	if err != nil {
		return nil, errors.New("no es un documento OpenDocument válido")
	}
	var root odsNode
	if err := xml.Unmarshal(b, &root); err != nil {
		return nil, errors.New("content.xml dañado")
	}
	colW, rowH, bold := map[string]float64{}, map[string]float64{}, map[string]bool{}
	var tables []*odsNode
	var walk func(n *odsNode)
	walk = func(n *odsNode) {
		switch n.XMLName.Local {
		case "style":
			nm := n.attr("name")
			for i := range n.Nodes {
				p := &n.Nodes[i]
				switch p.XMLName.Local {
				case "table-column-properties":
					colW[nm] = odsLen(p.attr("column-width"))
				case "table-row-properties":
					if p.attr("use-optimal-row-height") != "true" {
						rowH[nm] = odsLen(p.attr("row-height"))
					}
				case "text-properties":
					if p.attr("font-weight") == "bold" {
						bold[nm] = true
					}
				}
			}
			return
		case "table":
			tables = append(tables, n)
			return
		}
		for i := range n.Nodes {
			walk(&n.Nodes[i])
		}
	}
	walk(&root)
	w := New(strings.TrimSuffix(name, path.Ext(name)))
	boldID := w.StyleID(&Style{Bl: 1})
	dateID := w.StyleID(&Style{N: &NumFmt{Pattern: "dd/mm/yyyy"}})
	total := 0
	for ti, t := range tables {
		if ti >= MaxSheets {
			break
		}
		sh := w.AddSheet(t.attr("name"))
		r, col := 0, 0
		var rows []*odsNode
		var collect func(n *odsNode)
		collect = func(n *odsNode) {
			for i := range n.Nodes {
				x := &n.Nodes[i]
				switch x.XMLName.Local {
				case "table-row":
					rows = append(rows, x)
				case "table-column":
					rep := max(1, atoi(x.attr("number-columns-repeated")))
					for k := 0; k < rep && col < MaxCols; k++ {
						if px := colW[x.attr("style-name")]; px > 0 {
							sh.ColumnData[col] = &Dim{W: px}
						}
						col++
					}
				case "table-header-rows", "table-rows", "table-row-group", "table-header-columns", "table-columns", "table-column-group":
					collect(x)
				}
			}
		}
		collect(t)
		for _, row := range rows {
			rep := max(1, atoi(row.attr("number-rows-repeated")))
			cells := row.Nodes
			empty := true
			for i := range cells {
				if cells[i].XMLName.Local == "table-cell" && (len(cells[i].Nodes) > 0 || cells[i].attr("value-type") != "") {
					empty = false
				}
			}
			if empty {
				r += rep
				if r >= MaxRows {
					break
				}
				continue
			}
			for k := 0; k < min(rep, 1000); k++ {
				if r >= MaxRows {
					break
				}
				if h := rowH[row.attr("style-name")]; h > 0 {
					sh.RowData[r] = &Dim{H: h}
				}
				c := 0
				for i := range cells {
					x := &cells[i]
					if x.XMLName.Local != "table-cell" && x.XMLName.Local != "covered-table-cell" {
						continue
					}
					crep := max(1, atoi(x.attr("number-columns-repeated")))
					cell := odsCell(x)
					if cell != nil && x.XMLName.Local == "table-cell" {
						if bold[x.attr("style-name")] {
							cell.S = []byte(strconv.Quote(boldID))
						} else if x.attr("value-type") == "date" {
							cell.S = []byte(strconv.Quote(dateID))
						}
						for j := 0; j < min(crep, 256); j++ {
							total++
							if total > MaxCells {
								return nil, fmt.Errorf("el libro tiene más de %d celdas", MaxCells)
							}
							sh.Set(r, c+j, cell)
						}
						if cs, rs := atoi(x.attr("number-columns-spanned")), atoi(x.attr("number-rows-spanned")); cs > 1 || rs > 1 {
							sh.MergeData = append(sh.MergeData, Range{StartRow: r, EndRow: r + max(1, rs) - 1, StartColumn: c, EndColumn: c + max(1, cs) - 1})
						}
					}
					c += crep
					if c >= MaxCols {
						break
					}
				}
				r++
			}
			if rep > 1000 {
				r += rep - 1000
			}
		}
		fixSize(sh)
	}
	if len(w.Sheets) == 0 {
		return nil, errors.New("el documento no tiene hojas")
	}
	return w, nil
}

func odsCell(x *odsNode) *Cell {
	cell := &Cell{}
	switch x.attr("value-type") {
	case "float", "percentage", "currency":
		if f, err := strconv.ParseFloat(x.attr("value"), 64); err == nil {
			cell.V, cell.T = f, TNumber
		}
	case "boolean":
		cell.V, cell.T = x.attr("boolean-value") == "true", TBoolean
	case "date":
		if t, err := parseODSDate(x.attr("date-value")); err == nil {
			cell.V, cell.T = excelSerial(t), TNumber
		}
	case "time":
		cell.V, cell.T = x.text(), TString
	}
	if cell.V == nil {
		if s := x.text(); s != "" {
			cell.V, cell.T = s, TString
		}
	}
	if f := x.attr("formula"); f != "" {
		cell.F = odsFormula(f)
	}
	if cell.V == nil && cell.F == "" {
		return nil
	}
	return cell
}

func parseODSDate(s string) (time.Time, error) {
	for _, l := range []string{"2006-01-02T15:04:05", "2006-01-02T15:04:05.999999999", "2006-01-02"} {
		if t, err := time.Parse(l, s); err == nil {
			return t, nil
		}
	}
	return time.Time{}, errors.New("fecha")
}

// excelSerial: fecha → número de serie de Excel (días desde 1899-12-30).
func excelSerial(t time.Time) float64 {
	base := time.Date(1899, 12, 30, 0, 0, 0, 0, time.UTC)
	return math.Round(t.Sub(base).Hours()/24*1e6) / 1e6
}

func atoi(s string) int { n, _ := strconv.Atoi(s); return n }
