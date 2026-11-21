package sheet

import (
	"archive/zip"
	"bytes"
	"encoding/csv"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"
)

func xmlEsc(s string) string {
	var b strings.Builder
	for _, r := range s {
		switch r {
		case '&':
			b.WriteString("&amp;")
		case '<':
			b.WriteString("&lt;")
		case '>':
			b.WriteString("&gt;")
		case '"':
			b.WriteString("&quot;")
		case '\t', '\n', '\r':
			b.WriteRune(r)
		default:
			if r < 0x20 || r == 0xFFFE || r == 0xFFFF {
				continue // caracteres no válidos en XML
			}
			b.WriteRune(r)
		}
	}
	return b.String()
}

func rgbHex(c *Color) string {
	if c == nil {
		return ""
	}
	s := strings.TrimPrefix(strings.TrimSpace(c.RGB), "#")
	if len(s) == 3 {
		s = string([]byte{s[0], s[0], s[1], s[1], s[2], s[2]})
	}
	if strings.HasPrefix(strings.ToLower(c.RGB), "rgb") { // rgb(r,g,b)
		var r, g, bb int
		if _, err := fmt.Sscanf(strings.ReplaceAll(strings.ToLower(c.RGB), " ", ""), "rgb(%d,%d,%d)", &r, &g, &bb); err == nil {
			return fmt.Sprintf("FF%02X%02X%02X", r&255, g&255, bb&255)
		}
		if _, err := fmt.Sscanf(strings.ReplaceAll(strings.ToLower(c.RGB), " ", ""), "rgba(%d,%d,%d", &r, &g, &bb); err == nil {
			return fmt.Sprintf("FF%02X%02X%02X", r&255, g&255, bb&255)
		}
		return ""
	}
	if len(s) != 6 {
		return ""
	}
	if _, err := strconv.ParseUint(s, 16, 32); err != nil {
		return ""
	}
	return "FF" + strings.ToUpper(s)
}

// styleTable construye fuentes, rellenos, formatos y xfs de styles.xml.
type styleTable struct {
	fonts, fills, numFmts []string
	xfs                   []string
	xfOf                  map[string]int
	fontOf, fillOf        map[string]int
	fmtOf                 map[string]int
}

func newStyleTable() *styleTable {
	return &styleTable{
		fonts:   []string{`<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>`},
		fills:   []string{`<fill><patternFill patternType="none"/></fill>`, `<fill><patternFill patternType="gray125"/></fill>`},
		xfs:     []string{`<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>`},
		xfOf:    map[string]int{"": 0},
		fontOf:  map[string]int{},
		fillOf:  map[string]int{},
		fmtOf:   map[string]int{},
		numFmts: nil,
	}
}

func (t *styleTable) xf(s *Style) int {
	if s.empty() {
		return 0
	}
	k := s.key()
	if i, ok := t.xfOf[k]; ok {
		return i
	}
	font := 0
	if s.Bl != 0 || s.It != 0 || s.Ul != nil || s.St != nil || s.Fs != 0 || s.Ff != "" || s.Cl != nil {
		var b strings.Builder
		b.WriteString("<font>")
		if s.Bl != 0 {
			b.WriteString("<b/>")
		}
		if s.It != 0 {
			b.WriteString("<i/>")
		}
		if s.St != nil && s.St.S != 0 {
			b.WriteString("<strike/>")
		}
		if s.Ul != nil && s.Ul.S != 0 {
			b.WriteString("<u/>")
		}
		sz := 11.0
		if s.Fs > 0 {
			sz = s.Fs
		}
		b.WriteString(`<sz val="` + strconv.FormatFloat(sz, 'f', -1, 64) + `"/>`)
		if c := rgbHex(s.Cl); c != "" {
			b.WriteString(`<color rgb="` + c + `"/>`)
		}
		name := "Calibri"
		if s.Ff != "" {
			name = s.Ff
		}
		b.WriteString(`<name val="` + xmlEsc(name) + `"/></font>`)
		fk := b.String()
		if i, ok := t.fontOf[fk]; ok {
			font = i
		} else {
			font = len(t.fonts)
			t.fonts = append(t.fonts, fk)
			t.fontOf[fk] = font
		}
	}
	fill := 0
	if c := rgbHex(s.Bg); c != "" {
		if i, ok := t.fillOf[c]; ok {
			fill = i
		} else {
			fill = len(t.fills)
			t.fills = append(t.fills, `<fill><patternFill patternType="solid"><fgColor rgb="`+c+`"/><bgColor indexed="64"/></patternFill></fill>`)
			t.fillOf[c] = fill
		}
	}
	numFmt := 0
	if s.N != nil && s.N.Pattern != "" && s.N.Pattern != "General" {
		if i, ok := t.fmtOf[s.N.Pattern]; ok {
			numFmt = i
		} else {
			numFmt = 164 + len(t.numFmts)
			t.numFmts = append(t.numFmts, `<numFmt numFmtId="`+strconv.Itoa(numFmt)+`" formatCode="`+xmlEsc(s.N.Pattern)+`"/>`)
			t.fmtOf[s.N.Pattern] = numFmt
		}
	}
	var x strings.Builder
	fmt.Fprintf(&x, `<xf numFmtId="%d" fontId="%d" fillId="%d" borderId="0" xfId="0"`, numFmt, font, fill)
	if numFmt != 0 {
		x.WriteString(` applyNumberFormat="1"`)
	}
	if font != 0 {
		x.WriteString(` applyFont="1"`)
	}
	if fill != 0 {
		x.WriteString(` applyFill="1"`)
	}
	h := map[int]string{1: "left", 2: "center", 3: "right"}[s.Ht]
	v := map[int]string{1: "top", 2: "center", 3: "bottom"}[s.Vt]
	if h != "" || v != "" || s.Tb == 3 {
		x.WriteString(` applyAlignment="1"><alignment`)
		if h != "" {
			x.WriteString(` horizontal="` + h + `"`)
		}
		if v != "" {
			x.WriteString(` vertical="` + v + `"`)
		}
		if s.Tb == 3 {
			x.WriteString(` wrapText="1"`)
		}
		x.WriteString(`/></xf>`)
	} else {
		x.WriteString(`/>`)
	}
	i := len(t.xfs)
	t.xfs = append(t.xfs, x.String())
	t.xfOf[k] = i
	return i
}

func (t *styleTable) xml() string {
	var b strings.Builder
	b.WriteString(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` + "\n")
	b.WriteString(`<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`)
	if len(t.numFmts) > 0 {
		fmt.Fprintf(&b, `<numFmts count="%d">%s</numFmts>`, len(t.numFmts), strings.Join(t.numFmts, ""))
	}
	fmt.Fprintf(&b, `<fonts count="%d">%s</fonts>`, len(t.fonts), strings.Join(t.fonts, ""))
	fmt.Fprintf(&b, `<fills count="%d">%s</fills>`, len(t.fills), strings.Join(t.fills, ""))
	b.WriteString(`<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>`)
	b.WriteString(`<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>`)
	fmt.Fprintf(&b, `<cellXfs count="%d">%s</cellXfs>`, len(t.xfs), strings.Join(t.xfs, ""))
	b.WriteString(`<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`)
	return b.String()
}

// xlsxSheetName: máximo 31 caracteres, sin : \ / ? * [ ].
func xlsxSheetName(s string, used map[string]bool) string {
	s = strings.Map(func(r rune) rune {
		if strings.ContainsRune(`:\/?*[]`, r) {
			return '_'
		}
		return r
	}, strings.TrimSpace(s))
	if s == "" {
		s = "Hoja"
	}
	if r := []rune(s); len(r) > 31 {
		s = string(r[:31])
	}
	base, n := s, 2
	for used[strings.ToLower(s)] {
		suf := fmt.Sprintf(" (%d)", n)
		r := []rune(base)
		s = string(r[:min(len(r), 31-len(suf))]) + suf
		n++
	}
	used[strings.ToLower(s)] = true
	return s
}

// WriteXLSX genera un .xlsx (Office Open XML) con valores, fórmulas, estilos básicos, celdas combinadas,
// anchos y altos, paneles inmovilizados y hojas ocultas.
func WriteXLSX(w *Workbook) ([]byte, error) {
	sheets := w.Ordered()
	if len(sheets) == 0 {
		return nil, fmt.Errorf("el libro no tiene hojas")
	}
	st := newStyleTable()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	put := func(name, body string) error {
		h := &zip.FileHeader{Name: name, Method: zip.Deflate}
		h.Modified = time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
		f, err := zw.CreateHeader(h)
		if err != nil {
			return err
		}
		_, err = f.Write([]byte(body))
		return err
	}
	used := map[string]bool{}
	names := make([]string, len(sheets))
	for i, s := range sheets {
		names[i] = xlsxSheetName(s.Name, used)
	}
	var ct, wbx, rels strings.Builder
	ct.WriteString(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` + "\n" + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>`)
	wbx.WriteString(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` + "\n" + `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr date1904="0"/><bookViews><workbookView/></bookViews><sheets>`)
	rels.WriteString(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` + "\n" + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`)
	visible := 0
	for _, s := range sheets {
		if s.Hidden == 0 {
			visible++
		}
	}
	for i, s := range sheets {
		n := i + 1
		fmt.Fprintf(&ct, `<Override PartName="/xl/worksheets/sheet%d.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`, n)
		state := ""
		if s.Hidden != 0 && visible > 0 {
			state = ` state="hidden"`
		}
		fmt.Fprintf(&wbx, `<sheet name="%s" sheetId="%d"%s r:id="rId%d"/>`, xmlEsc(names[i]), n, state, n)
		fmt.Fprintf(&rels, `<Relationship Id="rId%d" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet%d.xml"/>`, n, n)
		body, err := sheetXML(w, s, st, names)
		if err != nil {
			return nil, err
		}
		if err := put(fmt.Sprintf("xl/worksheets/sheet%d.xml", n), body); err != nil {
			return nil, err
		}
	}
	ct.WriteString(`</Types>`)
	wbx.WriteString(`</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`)
	fmt.Fprintf(&rels, `<Relationship Id="rId%d" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`, len(sheets)+1)
	now := time.Now().UTC().Format("2006-01-02T15:04:05Z")
	parts := [][2]string{
		{"[Content_Types].xml", ct.String()},
		{"_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` + "\n" + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`},
		{"docProps/core.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` + "\n" + `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>` + xmlEsc(w.Name) + `</dc:title><dc:creator>OpencriptG by Hashcod</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">` + now + `</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">` + now + `</dcterms:modified></cp:coreProperties>`},
		{"docProps/app.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` + "\n" + `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>OpencriptG Desktop</Application></Properties>`},
		{"xl/workbook.xml", wbx.String()},
		{"xl/_rels/workbook.xml.rels", rels.String()},
		{"xl/styles.xml", st.xml()},
	}
	for _, p := range parts {
		if err := put(p[0], p[1]); err != nil {
			return nil, err
		}
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func sheetXML(w *Workbook, s *Sheet, st *styleTable, names []string) (string, error) {
	var b strings.Builder
	b.WriteString(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` + "\n" + `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`)
	rows, cols := s.Used()
	if rows > 0 {
		fmt.Fprintf(&b, `<dimension ref="A1:%s"/>`, CellRef(rows-1, max(cols-1, 0)))
	}
	b.WriteString(`<sheetViews><sheetView workbookViewId="0">`)
	if f := s.Freeze; f != nil && (f.XSplit > 0 || f.YSplit > 0) {
		x, y := f.XSplit, f.YSplit
		if f.StartColumn > 0 {
			x = f.StartColumn
		}
		if f.StartRow > 0 {
			y = f.StartRow
		}
		b.WriteString(`<pane`)
		if x > 0 {
			fmt.Fprintf(&b, ` xSplit="%d"`, x)
		}
		if y > 0 {
			fmt.Fprintf(&b, ` ySplit="%d"`, y)
		}
		fmt.Fprintf(&b, ` topLeftCell="%s" activePane="bottomRight" state="frozen"/>`, CellRef(y, x))
	}
	b.WriteString(`</sheetView></sheetViews>`)
	defW := 13.0
	if s.DefaultColumnWidth > 0 {
		defW = math.Max(1, (s.DefaultColumnWidth-5)/7)
	}
	defH := 15.0
	if s.DefaultRowHeight > 0 {
		defH = s.DefaultRowHeight * 0.75
	}
	fmt.Fprintf(&b, `<sheetFormatPr defaultColWidth="%s" defaultRowHeight="%s"/>`, strconv.FormatFloat(math.Round(defW*100)/100, 'f', -1, 64), strconv.FormatFloat(math.Round(defH*100)/100, 'f', -1, 64))
	var cidx []int
	for c, d := range s.ColumnData {
		if d != nil && (d.W > 0 || d.HD != 0) && c < MaxCols {
			cidx = append(cidx, c)
		}
	}
	sort.Ints(cidx)
	if len(cidx) > 0 {
		b.WriteString(`<cols>`)
		for _, c := range cidx {
			d := s.ColumnData[c]
			wch := defW
			if d.W > 0 {
				wch = math.Max(0.5, (d.W-5)/7)
			}
			fmt.Fprintf(&b, `<col min="%d" max="%d" width="%s" customWidth="1"`, c+1, c+1, strconv.FormatFloat(math.Round(wch*100)/100, 'f', -1, 64))
			if d.HD != 0 {
				b.WriteString(` hidden="1"`)
			}
			b.WriteString(`/>`)
		}
		b.WriteString(`</cols>`)
	}
	// filas con contenido o con alto propio
	rset := map[int]bool{}
	for r, row := range s.CellData {
		if len(row) > 0 {
			rset[r] = true
		}
	}
	for r, d := range s.RowData {
		if d != nil && (d.H > 0 || d.HD != 0) {
			rset[r] = true
		}
	}
	var ridx []int
	for r := range rset {
		if r >= 0 && r < MaxRows {
			ridx = append(ridx, r)
		}
	}
	sort.Ints(ridx)
	// fórmulas compartidas: la primera celda con F de cada grupo es la maestra
	type sgroup struct {
		master    [2]int
		r1, c1    int
		r2, c2    int
		id        int
		hasMaster bool
	}
	groups := map[string]*sgroup{}
	for _, r := range ridx {
		row := s.CellData[r]
		var cs []int
		for c := range row {
			cs = append(cs, c)
		}
		sort.Ints(cs)
		for _, c := range cs {
			cell := row[c]
			if cell == nil || cell.SI == "" {
				continue
			}
			g := groups[cell.SI]
			if g == nil {
				g = &sgroup{r1: r, c1: c, r2: r, c2: c, id: len(groups)}
				groups[cell.SI] = g
			}
			g.r1, g.c1, g.r2, g.c2 = min(g.r1, r), min(g.c1, c), max(g.r2, r), max(g.c2, c)
			if cell.F != "" && !g.hasMaster {
				g.master, g.hasMaster = [2]int{r, c}, true
			}
		}
	}
	b.WriteString(`<sheetData>`)
	for _, r := range ridx {
		fmt.Fprintf(&b, `<row r="%d"`, r+1)
		if d := s.RowData[r]; d != nil {
			if d.H > 0 {
				fmt.Fprintf(&b, ` ht="%s" customHeight="1"`, strconv.FormatFloat(math.Round(d.H*0.75*100)/100, 'f', -1, 64))
			}
			if d.HD != 0 {
				b.WriteString(` hidden="1"`)
			}
		}
		b.WriteString(`>`)
		row := s.CellData[r]
		var cs []int
		for c := range row {
			if c >= 0 && c < MaxCols {
				cs = append(cs, c)
			}
		}
		sort.Ints(cs)
		for _, c := range cs {
			cell := row[c]
			if cell == nil {
				continue
			}
			ref := CellRef(r, c)
			xf := 0
			if sty := w.CellStyle(cell); sty != nil {
				xf = st.xf(sty)
			}
			attrs := ` r="` + ref + `"`
			if xf != 0 {
				attrs += ` s="` + strconv.Itoa(xf) + `"`
			}
			// fórmula
			fx := ""
			if g := groups[cell.SI]; cell.SI != "" && g != nil && g.hasMaster {
				if g.master == [2]int{r, c} {
					fx = fmt.Sprintf(`<f t="shared" ref="%s:%s" si="%d">%s</f>`, CellRef(g.r1, g.c1), CellRef(g.r2, g.c2), g.id, xmlEsc(strings.TrimPrefix(cell.F, "=")))
				} else {
					fx = fmt.Sprintf(`<f t="shared" si="%d"/>`, g.id)
				}
			} else if cell.F != "" {
				fx = `<f>` + xmlEsc(strings.TrimPrefix(cell.F, "=")) + `</f>`
			}
			if v, ok := cell.Bool(); ok {
				bv := "0"
				if v {
					bv = "1"
				}
				fmt.Fprintf(&b, `<c%s t="b">%s<v>%s</v></c>`, attrs, fx, bv)
				continue
			}
			if f, ok := cell.Number(); ok && !math.IsNaN(f) && !math.IsInf(f, 0) {
				fmt.Fprintf(&b, `<c%s>%s<v>%s</v></c>`, attrs, fx, FormatNumber(f))
				continue
			}
			txt := cell.Text()
			switch {
			case fx != "" && txt != "":
				fmt.Fprintf(&b, `<c%s t="str">%s<v>%s</v></c>`, attrs, fx, xmlEsc(txt))
			case fx != "":
				fmt.Fprintf(&b, `<c%s>%s</c>`, attrs, fx)
			case txt != "":
				if len(txt) > 32767 {
					txt = txt[:32767]
				}
				fmt.Fprintf(&b, `<c%s t="inlineStr"><is><t xml:space="preserve">%s</t></is></c>`, attrs, xmlEsc(txt))
			case xf != 0:
				fmt.Fprintf(&b, `<c%s/>`, attrs)
			}
		}
		b.WriteString(`</row>`)
	}
	b.WriteString(`</sheetData>`)
	var ms []string
	for _, m := range s.MergeData {
		if m.EndRow > m.StartRow || m.EndColumn > m.StartColumn {
			if m.StartRow >= 0 && m.StartColumn >= 0 {
				ms = append(ms, fmt.Sprintf(`<mergeCell ref="%s:%s"/>`, CellRef(m.StartRow, m.StartColumn), CellRef(m.EndRow, m.EndColumn)))
			}
		}
	}
	if len(ms) > 0 {
		fmt.Fprintf(&b, `<mergeCells count="%d">%s</mergeCells>`, len(ms), strings.Join(ms, ""))
	}
	b.WriteString(`<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>`)
	_ = names
	return b.String(), nil
}

// WriteCSV exporta una hoja a CSV (UTF-8 con BOM para que Excel respete los acentos).
func WriteCSV(s *Sheet, sep rune) []byte {
	var buf bytes.Buffer
	buf.WriteString("\xEF\xBB\xBF")
	cw := csv.NewWriter(&buf)
	cw.Comma = sep
	cw.UseCRLF = true
	rows, cols := s.Used()
	for r := 0; r < rows; r++ {
		rec := make([]string, cols)
		for c := 0; c < cols; c++ {
			if cell := s.CellData[r][c]; cell != nil {
				rec[c] = cell.Text()
			}
		}
		_ = cw.Write(rec)
	}
	cw.Flush()
	return buf.Bytes()
}

// Markdown resume el libro como tablas Markdown (para el buscador y el detector de coincidencias).
func Markdown(w *Workbook, maxRows int) string {
	var b strings.Builder
	b.WriteString("# " + w.Name + "\n")
	for _, s := range w.Ordered() {
		rows, cols := s.Used()
		b.WriteString("\n## " + s.Name + "\n\n")
		if rows == 0 {
			b.WriteString("_(hoja vacía)_\n")
			continue
		}
		cols = min(cols, 40)
		cut := rows > maxRows
		rows = min(rows, maxRows)
		esc := func(t string) string {
			return strings.NewReplacer("|", `\|`, "\n", " ", "\r", "").Replace(t)
		}
		for r := 0; r < rows; r++ {
			b.WriteString("|")
			for c := 0; c < cols; c++ {
				b.WriteString(" " + esc(s.CellData[r][c].Text()) + " |")
			}
			b.WriteString("\n")
			if r == 0 {
				b.WriteString("|" + strings.Repeat(" --- |", cols) + "\n")
			}
		}
		if cut {
			b.WriteString("\n_(se muestran las primeras " + strconv.Itoa(maxRows) + " filas)_\n")
		}
	}
	return b.String()
}
