package docmd

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"path"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

func openZip(data []byte) (*zip.Reader, error) {
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, errors.New("el archivo no es un documento válido (ZIP dañado)")
	}
	return z, nil
}

func zipFile(z *zip.Reader, name string) ([]byte, bool) {
	for _, f := range z.File {
		if f.Name == name {
			if f.UncompressedSize64 > 200<<20 {
				return nil, false
			}
			rc, err := f.Open()
			if err != nil {
				return nil, false
			}
			defer rc.Close()
			b, err := io.ReadAll(io.LimitReader(rc, 200<<20))
			return b, err == nil
		}
	}
	return nil, false
}

// rels devuelve id → destino de un archivo de relaciones.
func rels(z *zip.Reader, name, base string) map[string]string {
	out := map[string]string{}
	b, ok := zipFile(z, name)
	if !ok {
		return out
	}
	var r struct {
		Rels []struct {
			ID     string `xml:"Id,attr"`
			Target string `xml:"Target,attr"`
			Mode   string `xml:"TargetMode,attr"`
		} `xml:"Relationship"`
	}
	_ = xml.Unmarshal(b, &r)
	for _, x := range r.Rels {
		t := x.Target
		if x.Mode != "External" && !strings.HasPrefix(t, "/") {
			t = path.Clean(path.Join(base, t))
		}
		out[x.ID] = strings.TrimPrefix(t, "/")
	}
	return out
}

func attrv(se xml.StartElement, local string) string {
	for _, a := range se.Attr {
		if a.Name.Local == local {
			return a.Value
		}
	}
	return ""
}

// ── DOCX ──

var reHeading = regexp.MustCompile(`(?i)^(heading|título|titulo|encabezado|überschrift|titre)\s*(\d)$`)

func docxToMD(data []byte) (*Result, error) {
	z, err := openZip(data)
	if err != nil {
		return nil, err
	}
	doc, ok := zipFile(z, "word/document.xml")
	if !ok {
		return nil, errors.New("el DOCX no contiene word/document.xml")
	}
	// estilos: id → nivel de encabezado (0 = no)
	heading := map[string]int{}
	if b, ok := zipFile(z, "word/styles.xml"); ok {
		var st struct {
			Styles []struct {
				ID   string `xml:"styleId,attr"`
				Name struct {
					Val string `xml:"val,attr"`
				} `xml:"name"`
			} `xml:"style"`
		}
		_ = xml.Unmarshal(b, &st)
		for _, s := range st.Styles {
			n := strings.ToLower(s.Name.Val)
			if m := reHeading.FindStringSubmatch(n); m != nil {
				heading[s.ID], _ = strconv.Atoi(m[2])
			} else if n == "title" || n == "título" {
				heading[s.ID] = 1
			} else if n == "subtitle" || n == "subtítulo" {
				heading[s.ID] = 2
			}
		}
	}
	// numeraciones: numId → nivel → ordenada
	ordered := map[string]map[string]bool{}
	if b, ok := zipFile(z, "word/numbering.xml"); ok {
		var nb struct {
			Abs []struct {
				ID  string `xml:"abstractNumId,attr"`
				Lvl []struct {
					Ilvl   string `xml:"ilvl,attr"`
					NumFmt struct {
						Val string `xml:"val,attr"`
					} `xml:"numFmt"`
				} `xml:"lvl"`
			} `xml:"abstractNum"`
			Num []struct {
				ID  string `xml:"numId,attr"`
				Abs struct {
					Val string `xml:"val,attr"`
				} `xml:"abstractNumId"`
			} `xml:"num"`
		}
		_ = xml.Unmarshal(b, &nb)
		abs := map[string]map[string]bool{}
		for _, a := range nb.Abs {
			m := map[string]bool{}
			for _, l := range a.Lvl {
				m[l.Ilvl] = l.NumFmt.Val != "bullet" && l.NumFmt.Val != "none" && l.NumFmt.Val != ""
			}
			abs[a.ID] = m
		}
		for _, n := range nb.Num {
			ordered[n.ID] = abs[n.Abs.Val]
		}
	}
	links := rels(z, "word/_rels/document.xml.rels", "word")

	var out strings.Builder
	dec := xml.NewDecoder(bytes.NewReader(doc))
	type para struct {
		style      string
		numID, lvl string
		inList     bool
		text       strings.Builder
		bold, ital bool
	}
	var p *para
	var tableRows [][]string
	var row []string
	var cell *strings.Builder
	depthTbl := 0
	listCount := map[string]int{}
	inRunProps, bold, ital := false, false, false
	var link string
	for {
		tok, err := dec.Token()
		if err != nil {
			break
		}
		switch t := tok.(type) {
		case xml.StartElement:
			switch t.Name.Local {
			case "tbl":
				depthTbl++
				if depthTbl == 1 {
					tableRows = nil
				}
			case "tr":
				if depthTbl == 1 {
					row = nil
				}
			case "tc":
				if depthTbl == 1 {
					cell = &strings.Builder{}
				}
			case "p":
				p = &para{}
			case "pStyle":
				if p != nil {
					p.style = attrv(t, "val")
				}
			case "numId":
				if p != nil {
					p.numID, p.inList = attrv(t, "val"), true
				}
			case "ilvl":
				if p != nil {
					p.lvl = attrv(t, "val")
				}
			case "rPr":
				inRunProps = true
			case "b":
				if inRunProps && attrv(t, "val") != "0" && attrv(t, "val") != "false" {
					bold = true
				}
			case "i":
				if inRunProps && attrv(t, "val") != "0" && attrv(t, "val") != "false" {
					ital = true
				}
			case "r":
				bold, ital = false, false
			case "hyperlink":
				link = links[attrv(t, "id")]
				if p != nil && link != "" {
					p.text.WriteString("[")
				}
			case "t", "delText":
				var s string
				if err := dec.DecodeElement(&s, &t); err == nil && p != nil && t.Name.Local == "t" {
					s = mdEsc.Replace(s)
					switch {
					case bold && ital && strings.TrimSpace(s) != "":
						s = "***" + s + "***"
					case bold && strings.TrimSpace(s) != "":
						s = "**" + s + "**"
					case ital && strings.TrimSpace(s) != "":
						s = "*" + s + "*"
					}
					p.text.WriteString(s)
				}
			case "tab":
				if p != nil {
					p.text.WriteString(" ")
				}
			case "br", "cr":
				if p != nil {
					p.text.WriteString("  \n")
				}
			}
		case xml.EndElement:
			switch t.Name.Local {
			case "rPr":
				inRunProps = false
			case "hyperlink":
				if p != nil && link != "" {
					p.text.WriteString("](" + link + ")")
				}
				link = ""
			case "p":
				if p == nil {
					continue
				}
				txt := strings.TrimSpace(strings.ReplaceAll(p.text.String(), "****", ""))
				if depthTbl > 0 && cell != nil {
					if txt != "" {
						if cell.Len() > 0 {
							cell.WriteString(" ")
						}
						cell.WriteString(txt)
					}
					p = nil
					continue
				}
				if txt == "" {
					p = nil
					continue
				}
				if lvl := heading[p.style]; lvl > 0 {
					out.WriteString(strings.Repeat("#", min(lvl, 6)) + " " + strings.Trim(txt, "*") + "\n\n")
				} else if p.inList && p.numID != "0" {
					ind, _ := strconv.Atoi(p.lvl)
					mark := "- "
					if ordered[p.numID][p.lvl] {
						key := p.numID + ":" + p.lvl
						listCount[key]++
						mark = strconv.Itoa(listCount[key]) + ". "
					}
					out.WriteString(strings.Repeat("   ", ind) + mark + txt + "\n")
				} else {
					if s := out.String(); len(s) > 0 && !strings.HasSuffix(s, "\n\n") {
						out.WriteString("\n")
					}
					out.WriteString(txt + "\n\n")
				}
				p = nil
			case "tc":
				if depthTbl == 1 && cell != nil {
					row = append(row, cell.String())
					cell = nil
				}
			case "tr":
				if depthTbl == 1 {
					tableRows = append(tableRows, row)
				}
			case "tbl":
				if depthTbl == 1 && len(tableRows) > 0 {
					out.WriteString("\n" + Table(tableRows) + "\n")
				}
				depthTbl--
			}
		}
	}
	return &Result{Markdown: out.String(), Format: "Word (DOCX)"}, nil
}

// ── XLSX ──

func xlsxToMD(data []byte) (*Result, error) {
	z, err := openZip(data)
	if err != nil {
		return nil, err
	}
	var shared []string
	if b, ok := zipFile(z, "xl/sharedStrings.xml"); ok {
		dec := xml.NewDecoder(bytes.NewReader(b))
		var cur strings.Builder
		in := false
		for {
			tok, err := dec.Token()
			if err != nil {
				break
			}
			switch t := tok.(type) {
			case xml.StartElement:
				if t.Name.Local == "si" {
					cur.Reset()
					in = true
				} else if t.Name.Local == "t" && in {
					var s string
					_ = dec.DecodeElement(&s, &t)
					cur.WriteString(s)
				}
			case xml.EndElement:
				if t.Name.Local == "si" {
					shared = append(shared, cur.String())
					in = false
				}
			}
		}
	}
	wb, ok := zipFile(z, "xl/workbook.xml")
	if !ok {
		return nil, errors.New("el XLSX no contiene xl/workbook.xml")
	}
	var w struct {
		Sheets []struct {
			Name string `xml:"name,attr"`
			RID  string `xml:"http://schemas.openxmlformats.org/officeDocument/2006/relationships id,attr"`
		} `xml:"sheets>sheet"`
	}
	_ = xml.Unmarshal(wb, &w)
	rl := rels(z, "xl/_rels/workbook.xml.rels", "xl")
	res := &Result{Format: "Excel (XLSX)", Pages: len(w.Sheets)}
	var out strings.Builder
	for i, sh := range w.Sheets {
		target := rl[sh.RID]
		if target == "" {
			target = fmt.Sprintf("xl/worksheets/sheet%d.xml", i+1)
		}
		b, ok := zipFile(z, target)
		if !ok {
			continue
		}
		grid := map[int]map[int]string{}
		maxR, maxC := 0, 0
		dec := xml.NewDecoder(bytes.NewReader(b))
		var ref, typ string
		for {
			tok, err := dec.Token()
			if err != nil {
				break
			}
			se, ok := tok.(xml.StartElement)
			if !ok {
				continue
			}
			switch se.Name.Local {
			case "c":
				ref, typ = attrv(se, "r"), attrv(se, "t")
			case "v", "t":
				var s string
				_ = dec.DecodeElement(&s, &se)
				if typ == "s" && se.Name.Local == "v" {
					if n, err := strconv.Atoi(s); err == nil && n < len(shared) {
						s = shared[n]
					}
				} else if typ == "b" {
					s = map[string]string{"1": "VERDADERO", "0": "FALSO"}[s]
				}
				r, c := cellRef(ref)
				if r < 0 || r > 20000 || c > 300 {
					continue
				}
				if grid[r] == nil {
					grid[r] = map[int]string{}
				}
				grid[r][c] += s
				maxR, maxC = max(maxR, r), max(maxC, c)
			}
		}
		if len(grid) == 0 {
			continue
		}
		var rows [][]string
		keys := make([]int, 0, len(grid))
		for r := range grid {
			keys = append(keys, r)
		}
		sort.Ints(keys)
		for _, r := range keys {
			row := make([]string, maxC+1)
			for c, v := range grid[r] {
				row[c] = v
			}
			rows = append(rows, row)
		}
		if len(rows) > 3000 {
			res.Warnings = append(res.Warnings, fmt.Sprintf("Hoja «%s»: se muestran 3.000 de %d filas.", sh.Name, len(rows)))
			rows = rows[:3000]
		}
		out.WriteString("## " + sh.Name + "\n\n" + Table(rows) + "\n")
	}
	res.Markdown = out.String()
	return res, nil
}

// cellRef convierte «B12» en (11, 1).
func cellRef(ref string) (int, int) {
	c, i := 0, 0
	for i < len(ref) && ref[i] >= 'A' && ref[i] <= 'Z' {
		c = c*26 + int(ref[i]-'A'+1)
		i++
	}
	r, err := strconv.Atoi(ref[i:])
	if err != nil || c == 0 {
		return -1, -1
	}
	return r - 1, c - 1
}

// ── PPTX ──

func pptxToMD(data []byte) (*Result, error) {
	z, err := openZip(data)
	if err != nil {
		return nil, err
	}
	pres, ok := zipFile(z, "ppt/presentation.xml")
	if !ok {
		return nil, errors.New("el PPTX no contiene ppt/presentation.xml")
	}
	var p struct {
		IDs []struct {
			RID string `xml:"http://schemas.openxmlformats.org/officeDocument/2006/relationships id,attr"`
		} `xml:"sldIdLst>sldId"`
	}
	_ = xml.Unmarshal(pres, &p)
	rl := rels(z, "ppt/_rels/presentation.xml.rels", "ppt")
	var out strings.Builder
	for i, id := range p.IDs {
		b, ok := zipFile(z, rl[id.RID])
		if !ok {
			continue
		}
		dec := xml.NewDecoder(bytes.NewReader(b))
		var title string
		var bullets []string
		isTitle := false
		lvl := 0
		var para strings.Builder
		for {
			tok, err := dec.Token()
			if err != nil {
				break
			}
			switch t := tok.(type) {
			case xml.StartElement:
				switch t.Name.Local {
				case "sp":
					isTitle = false
				case "ph":
					ty := attrv(t, "type")
					isTitle = ty == "title" || ty == "ctrTitle"
				case "p":
					para.Reset()
					lvl = 0
				case "pPr":
					lvl, _ = strconv.Atoi(attrv(t, "lvl"))
				case "t":
					var s string
					_ = dec.DecodeElement(&s, &t)
					para.WriteString(s)
				case "br":
					para.WriteString(" ")
				}
			case xml.EndElement:
				if t.Name.Local == "p" {
					s := strings.TrimSpace(para.String())
					if s == "" {
						continue
					}
					if isTitle {
						title = strings.TrimSpace(title + " " + s)
					} else {
						bullets = append(bullets, strings.Repeat("   ", lvl)+"- "+mdEsc.Replace(s))
					}
				}
			}
		}
		head := fmt.Sprintf("## Diapositiva %d", i+1)
		if title != "" {
			head += ": " + title
		}
		out.WriteString(head + "\n\n")
		if len(bullets) > 0 {
			out.WriteString(strings.Join(bullets, "\n") + "\n\n")
		}
	}
	return &Result{Markdown: out.String(), Format: "PowerPoint (PPTX)", Pages: len(p.IDs)}, nil
}

// ── OpenDocument (ODT, ODS, ODP) ──

func odfToMD(data []byte, ext string) (*Result, error) {
	z, err := openZip(data)
	if err != nil {
		return nil, err
	}
	b, ok := zipFile(z, "content.xml")
	if !ok {
		return nil, errors.New("el documento OpenDocument no contiene content.xml")
	}
	dec := xml.NewDecoder(bytes.NewReader(b))
	var out strings.Builder
	var cur *strings.Builder
	heading, listDepth, slide := 0, 0, 0
	var rows [][]string
	var row []string
	var cell *strings.Builder
	inTable := 0
	tableName := ""
	for {
		tok, err := dec.Token()
		if err != nil {
			break
		}
		switch t := tok.(type) {
		case xml.StartElement:
			switch t.Name.Local {
			case "page":
				slide++
				out.WriteString(fmt.Sprintf("## Diapositiva %d\n\n", slide))
			case "table":
				if t.Name.Space != "" && strings.Contains(t.Name.Space, "table") {
					inTable++
					rows, tableName = nil, attrv(t, "name")
				}
			case "table-row":
				row = nil
			case "table-cell":
				cell = &strings.Builder{}
				if rep, _ := strconv.Atoi(attrv(t, "number-columns-repeated")); rep > 1 && rep < 50 {
					for k := 1; k < rep; k++ {
						row = append(row, "")
					}
				}
			case "h":
				heading, _ = strconv.Atoi(attrv(t, "outline-level"))
				if heading == 0 {
					heading = 1
				}
				cur = &strings.Builder{}
			case "p":
				cur = &strings.Builder{}
			case "list":
				listDepth++
			case "s":
				if cur != nil {
					cur.WriteString(" ")
				}
			case "tab":
				if cur != nil {
					cur.WriteString(" ")
				}
			case "line-break":
				if cur != nil {
					cur.WriteString("  \n")
				}
			}
		case xml.CharData:
			if cur != nil {
				cur.WriteString(mdEsc.Replace(string(t)))
			}
		case xml.EndElement:
			switch t.Name.Local {
			case "h", "p":
				if cur == nil {
					continue
				}
				s := strings.TrimSpace(cur.String())
				cur = nil
				if s == "" {
					heading = 0
					continue
				}
				switch {
				case inTable > 0 && cell != nil:
					if cell.Len() > 0 {
						cell.WriteString(" ")
					}
					cell.WriteString(s)
				case t.Name.Local == "h":
					out.WriteString(strings.Repeat("#", min(heading, 6)) + " " + s + "\n\n")
				case listDepth > 0:
					out.WriteString(strings.Repeat("   ", listDepth-1) + "- " + s + "\n")
				default:
					out.WriteString(s + "\n\n")
				}
				heading = 0
			case "list":
				listDepth--
				if listDepth == 0 {
					out.WriteString("\n")
				}
			case "table-cell":
				if cell != nil {
					row = append(row, cell.String())
					cell = nil
				}
			case "table-row":
				empty := true
				for _, c := range row {
					if strings.TrimSpace(c) != "" {
						empty = false
					}
				}
				if !empty {
					rows = append(rows, row)
				}
			case "table":
				if inTable > 0 && strings.Contains(t.Name.Space, "table") {
					inTable--
					if len(rows) > 0 {
						if ext == ".ods" && tableName != "" {
							out.WriteString("## " + tableName + "\n\n")
						}
						out.WriteString(Table(rows) + "\n")
					}
				}
			}
		}
	}
	format := map[string]string{".odt": "OpenDocument texto (ODT)", ".ods": "OpenDocument hoja (ODS)", ".odp": "OpenDocument presentación (ODP)"}[ext]
	return &Result{Markdown: out.String(), Format: format, Pages: slide}, nil
}

// ── EPUB ──

func epubToMD(data []byte) (*Result, error) {
	z, err := openZip(data)
	if err != nil {
		return nil, err
	}
	c, ok := zipFile(z, "META-INF/container.xml")
	if !ok {
		return nil, errors.New("el EPUB no contiene META-INF/container.xml")
	}
	var ct struct {
		Root struct {
			Path string `xml:"full-path,attr"`
		} `xml:"rootfiles>rootfile"`
	}
	_ = xml.Unmarshal(c, &ct)
	opf, ok := zipFile(z, ct.Root.Path)
	if !ok {
		return nil, errors.New("el EPUB no contiene su índice (OPF)")
	}
	var o struct {
		Title string `xml:"metadata>title"`
		Items []struct {
			ID   string `xml:"id,attr"`
			Href string `xml:"href,attr"`
		} `xml:"manifest>item"`
		Spine []struct {
			IDRef string `xml:"idref,attr"`
		} `xml:"spine>itemref"`
	}
	_ = xml.Unmarshal(opf, &o)
	base := path.Dir(ct.Root.Path)
	href := map[string]string{}
	for _, it := range o.Items {
		href[it.ID] = path.Clean(path.Join(base, it.Href))
	}
	var out strings.Builder
	if o.Title != "" {
		out.WriteString("# " + o.Title + "\n\n")
	}
	for _, s := range o.Spine {
		b, ok := zipFile(z, href[s.IDRef])
		if !ok {
			continue
		}
		md, _ := HTMLToMD(string(b))
		out.WriteString(md + "\n")
	}
	return &Result{Markdown: out.String(), Format: "EPUB", Title: o.Title, Pages: len(o.Spine)}, nil
}

// ── RTF ──

func rtfToMD(data []byte) string {
	var out strings.Builder
	type state struct {
		skip bool
		uc   int
	}
	stack := []state{{uc: 1}}
	skipChars := 0
	s := data
	for i := 0; i < len(s); i++ {
		top := &stack[len(stack)-1]
		c := s[i]
		switch c {
		case '{':
			stack = append(stack, *top)
			if i+2 < len(s) && s[i+1] == '\\' && s[i+2] == '*' {
				stack[len(stack)-1].skip = true
			}
		case '}':
			if len(stack) > 1 {
				stack = stack[:len(stack)-1]
			}
		case '\\':
			if i+1 >= len(s) {
				continue
			}
			n := s[i+1]
			if n == '\\' || n == '{' || n == '}' {
				if !top.skip {
					out.WriteByte(n)
				}
				i++
				continue
			}
			if n == '\'' && i+3 < len(s) {
				v, err := strconv.ParseUint(string(s[i+2:i+4]), 16, 8)
				if err == nil && !top.skip {
					if skipChars > 0 {
						skipChars--
					} else {
						out.WriteRune(cp1252(byte(v)))
					}
				}
				i += 3
				continue
			}
			j := i + 1
			for j < len(s) && ((s[j] >= 'a' && s[j] <= 'z') || (s[j] >= 'A' && s[j] <= 'Z')) {
				j++
			}
			word := string(s[i+1 : j])
			k := j
			if k < len(s) && (s[k] == '-' || (s[k] >= '0' && s[k] <= '9')) {
				k++
				for k < len(s) && s[k] >= '0' && s[k] <= '9' {
					k++
				}
			}
			num, _ := strconv.Atoi(string(s[j:k]))
			if k < len(s) && s[k] == ' ' {
				k++
			}
			i = k - 1
			switch word {
			case "fonttbl", "colortbl", "stylesheet", "info", "pict", "header", "footer", "listtable", "listoverridetable", "rsidtbl", "generator", "themedata", "datastore", "latentstyles", "xmlnstbl":
				top.skip = true
			case "par", "line":
				if !top.skip {
					out.WriteString("\n\n")
				}
			case "tab":
				if !top.skip {
					out.WriteString(" ")
				}
			case "uc":
				top.uc = num
			case "u":
				if !top.skip {
					if num < 0 {
						num += 65536
					}
					out.WriteRune(rune(num))
					skipChars = top.uc
				}
			}
		case '\r', '\n':
		default:
			if top.skip {
				continue
			}
			if skipChars > 0 {
				skipChars--
				continue
			}
			out.WriteByte(c)
		}
	}
	return textToMD(out.String())
}
