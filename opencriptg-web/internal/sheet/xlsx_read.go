package sheet

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"math"
	"path"
	"strconv"
	"strings"
)

const maxPart = 64 << 20 // tamaño máximo de una parte descomprimida (protección contra bombas zip)

type zipFiles map[string]*zip.File

func openZip(data []byte) (zipFiles, error) {
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, errors.New("el archivo no es un libro válido (zip dañado)")
	}
	m := zipFiles{}
	for _, f := range zr.File {
		m[strings.TrimPrefix(f.Name, "/")] = f
	}
	return m, nil
}

func (z zipFiles) read(name string) ([]byte, error) {
	f := z[strings.TrimPrefix(name, "/")]
	if f == nil {
		return nil, fmt.Errorf("falta %s", name)
	}
	rc, err := f.Open()
	if err != nil {
		return nil, err
	}
	defer rc.Close()
	b, err := io.ReadAll(io.LimitReader(rc, maxPart+1))
	if err != nil {
		return nil, err
	}
	if len(b) > maxPart {
		return nil, fmt.Errorf("%s es demasiado grande", name)
	}
	return b, nil
}

// Estructuras mínimas de SpreadsheetML.
type xRels struct {
	Rel []struct {
		ID     string `xml:"Id,attr"`
		Target string `xml:"Target,attr"`
	} `xml:"Relationship"`
}

type xWorkbook struct {
	Sheets []struct {
		Name  string `xml:"name,attr"`
		RID   string `xml:"http://schemas.openxmlformats.org/officeDocument/2006/relationships id,attr"`
		State string `xml:"state,attr"`
	} `xml:"sheets>sheet"`
}

type xRun struct {
	T string `xml:"t"`
}

type xSI struct {
	T string `xml:"t"`
	R []xRun `xml:"r"`
}

func (s xSI) text() string {
	if len(s.R) == 0 {
		return s.T
	}
	var b strings.Builder
	for _, r := range s.R {
		b.WriteString(r.T)
	}
	return b.String()
}

type xVal struct {
	Val string `xml:"val,attr"`
}

type xColor struct {
	RGB string `xml:"rgb,attr"`
}

type xStyles struct {
	NumFmts []struct {
		ID   int    `xml:"numFmtId,attr"`
		Code string `xml:"formatCode,attr"`
	} `xml:"numFmts>numFmt"`
	Fonts []struct {
		B      *xVal   `xml:"b"`
		I      *xVal   `xml:"i"`
		U      *xVal   `xml:"u"`
		Strike *xVal   `xml:"strike"`
		Sz     *xVal   `xml:"sz"`
		Color  *xColor `xml:"color"`
		Name   *xVal   `xml:"name"`
	} `xml:"fonts>font"`
	Fills []struct {
		Pattern struct {
			Type string  `xml:"patternType,attr"`
			Fg   *xColor `xml:"fgColor"`
		} `xml:"patternFill"`
	} `xml:"fills>fill"`
	Xfs []struct {
		NumFmtID int `xml:"numFmtId,attr"`
		FontID   int `xml:"fontId,attr"`
		FillID   int `xml:"fillId,attr"`
		Align    *struct {
			H    string `xml:"horizontal,attr"`
			V    string `xml:"vertical,attr"`
			Wrap string `xml:"wrapText,attr"`
		} `xml:"alignment"`
	} `xml:"cellXfs>xf"`
}

type xCell struct {
	R string `xml:"r,attr"`
	T string `xml:"t,attr"`
	S int    `xml:"s,attr"`
	F *struct {
		T   string `xml:"t,attr"`
		Ref string `xml:"ref,attr"`
		SI  string `xml:"si,attr"`
		X   string `xml:",chardata"`
	} `xml:"f"`
	V  *string `xml:"v"`
	IS *xSI    `xml:"is"`
}

type xSheet struct {
	Format *struct {
		W float64 `xml:"defaultColWidth,attr"`
		H float64 `xml:"defaultRowHeight,attr"`
	} `xml:"sheetFormatPr"`
	Pane *struct {
		X     float64 `xml:"xSplit,attr"`
		Y     float64 `xml:"ySplit,attr"`
		State string  `xml:"state,attr"`
	} `xml:"sheetViews>sheetView>pane"`
	Cols []struct {
		Min    int     `xml:"min,attr"`
		Max    int     `xml:"max,attr"`
		Width  float64 `xml:"width,attr"`
		Hidden string  `xml:"hidden,attr"`
	} `xml:"cols>col"`
	Rows []struct {
		R      int     `xml:"r,attr"`
		Ht     float64 `xml:"ht,attr"`
		Custom string  `xml:"customHeight,attr"`
		Hidden string  `xml:"hidden,attr"`
		C      []xCell `xml:"c"`
	} `xml:"sheetData>row"`
	Merges []struct {
		Ref string `xml:"ref,attr"`
	} `xml:"mergeCells>mergeCell"`
}

// Formatos de número integrados de Excel más comunes.
var builtinFmt = map[int]string{1: "0", 2: "0.00", 3: "#,##0", 4: "#,##0.00", 9: "0%", 10: "0.00%", 11: "0.00E+00", 12: "# ?/?", 13: "# ??/??",
	14: "dd/mm/yyyy", 15: "d-mmm-yy", 16: "d-mmm", 17: "mmm-yy", 18: "h:mm AM/PM", 19: "h:mm:ss AM/PM", 20: "h:mm", 21: "h:mm:ss", 22: "dd/mm/yyyy h:mm",
	37: "#,##0 ;(#,##0)", 38: "#,##0 ;[Red](#,##0)", 39: "#,##0.00;(#,##0.00)", 40: "#,##0.00;[Red](#,##0.00)", 45: "mm:ss", 46: "[h]:mm:ss", 47: "mmss.0", 48: "##0.0E+0", 49: "@"}

func argb(s string) string {
	s = strings.TrimPrefix(strings.TrimSpace(s), "#")
	if len(s) == 8 {
		s = s[2:]
	}
	if len(s) != 6 {
		return ""
	}
	return "#" + strings.ToUpper(s)
}

func on(v *xVal) bool { return v != nil && v.Val != "0" && v.Val != "false" && v.Val != "none" }

// Excel: ancho en caracteres → píxeles; alto en puntos → píxeles.
func colPx(w float64) float64  { return math.Round(w*7 + 5) }
func rowPx(pt float64) float64 { return math.Round(pt * 4 / 3) }

// ReadXLSX convierte un .xlsx (o .xlsm) en un libro.
func ReadXLSX(name string, data []byte) (*Workbook, error) {
	z, err := openZip(data)
	if err != nil {
		return nil, err
	}
	wbPath := "xl/workbook.xml"
	if b, err := z.read("_rels/.rels"); err == nil {
		var rr xRels
		if xml.Unmarshal(b, &rr) == nil {
			for _, r := range rr.Rel {
				if strings.HasSuffix(r.Target, "workbook.xml") {
					wbPath = strings.TrimPrefix(r.Target, "/")
				}
			}
		}
	}
	wb, err := z.read(wbPath)
	if err != nil {
		return nil, errors.New("no es un libro de Excel (falta workbook.xml)")
	}
	var xw xWorkbook
	if err := xml.Unmarshal(wb, &xw); err != nil {
		return nil, errors.New("workbook.xml dañado")
	}
	dir := path.Dir(wbPath)
	rels := map[string]string{}
	if b, err := z.read(dir + "/_rels/" + path.Base(wbPath) + ".rels"); err == nil {
		var rr xRels
		_ = xml.Unmarshal(b, &rr)
		for _, r := range rr.Rel {
			t := r.Target
			if strings.HasPrefix(t, "/") {
				t = strings.TrimPrefix(t, "/")
			} else {
				t = path.Join(dir, t)
			}
			rels[r.ID] = t
		}
	}
	var shared []string
	if b, err := z.read(dir + "/sharedStrings.xml"); err == nil {
		var ss struct {
			SI []xSI `xml:"si"`
		}
		_ = xml.Unmarshal(b, &ss)
		for _, s := range ss.SI {
			shared = append(shared, s.text())
		}
	}
	var st xStyles
	if b, err := z.read(dir + "/styles.xml"); err == nil {
		_ = xml.Unmarshal(b, &st)
	}
	custom := map[int]string{}
	for _, f := range st.NumFmts {
		custom[f.ID] = f.Code
	}
	w := New(strings.TrimSuffix(name, path.Ext(name)))
	styleOf := map[int]string{}
	xfStyle := func(i int) string {
		if id, ok := styleOf[i]; ok {
			return id
		}
		s := &Style{}
		if i >= 0 && i < len(st.Xfs) {
			x := st.Xfs[i]
			if x.FontID >= 0 && x.FontID < len(st.Fonts) && x.FontID != 0 {
				f := st.Fonts[x.FontID]
				if on(f.B) || (f.B != nil && f.B.Val == "") {
					s.Bl = 1
				}
				if on(f.I) || (f.I != nil && f.I.Val == "") {
					s.It = 1
				}
				if f.U != nil && f.U.Val != "none" {
					s.Ul = &Flag{S: 1}
				}
				if f.Strike != nil && f.Strike.Val != "0" {
					s.St = &Flag{S: 1}
				}
				if f.Sz != nil {
					if v, err := strconv.ParseFloat(f.Sz.Val, 64); err == nil && v != 11 {
						s.Fs = v
					}
				}
				if f.Color != nil {
					if c := argb(f.Color.RGB); c != "" && c != "#000000" {
						s.Cl = &Color{RGB: c}
					}
				}
			}
			if x.FillID >= 2 && x.FillID < len(st.Fills) {
				p := st.Fills[x.FillID].Pattern
				if p.Type == "solid" && p.Fg != nil {
					if c := argb(p.Fg.RGB); c != "" {
						s.Bg = &Color{RGB: c}
					}
				}
			}
			if x.NumFmtID != 0 {
				code := custom[x.NumFmtID]
				if code == "" {
					code = builtinFmt[x.NumFmtID]
				}
				if code != "" && code != "General" {
					s.N = &NumFmt{Pattern: code}
				}
			}
			if a := x.Align; a != nil {
				s.Ht = map[string]int{"left": 1, "center": 2, "centerContinuous": 2, "right": 3}[a.H]
				s.Vt = map[string]int{"top": 1, "center": 2, "bottom": 3}[a.V]
				if a.Wrap == "1" || a.Wrap == "true" {
					s.Tb = 3
				}
			}
		}
		id := w.StyleID(s)
		styleOf[i] = id
		return id
	}
	total := 0
	for si, xs := range xw.Sheets {
		if si >= MaxSheets {
			break
		}
		b, err := z.read(rels[xs.RID])
		if err != nil {
			continue
		}
		var x xSheet
		if err := xml.Unmarshal(b, &x); err != nil {
			return nil, fmt.Errorf("la hoja «%s» está dañada", xs.Name)
		}
		sh := w.AddSheet(xs.Name)
		if xs.State == "hidden" || xs.State == "veryHidden" {
			sh.Hidden = 1
		}
		if x.Format != nil {
			if x.Format.W > 0 {
				sh.DefaultColumnWidth = colPx(x.Format.W)
			}
			if x.Format.H > 0 {
				sh.DefaultRowHeight = rowPx(x.Format.H)
			}
		}
		if p := x.Pane; p != nil && (p.State == "frozen" || p.State == "frozenSplit") && (p.X > 0 || p.Y > 0) {
			sh.Freeze = &Freeze{XSplit: int(p.X), YSplit: int(p.Y), StartRow: int(p.Y), StartColumn: int(p.X)}
		}
		for _, c := range x.Cols {
			for i := max(c.Min, 1); i <= c.Max && i <= MaxCols; i++ {
				d := &Dim{}
				if c.Width > 0 {
					d.W = colPx(c.Width)
				}
				if c.Hidden == "1" || c.Hidden == "true" {
					d.HD = 1
				}
				sh.ColumnData[i-1] = d
			}
		}
		prevRow := -1
		for _, row := range x.Rows {
			r := row.R - 1
			if r < 0 {
				r = prevRow + 1
			}
			prevRow = r
			if r >= MaxRows {
				break
			}
			if row.Ht > 0 && (row.Custom == "1" || row.Custom == "true") || row.Hidden == "1" {
				d := &Dim{}
				if row.Ht > 0 {
					d.H = rowPx(row.Ht)
				}
				if row.Hidden == "1" || row.Hidden == "true" {
					d.HD = 1
				}
				sh.RowData[r] = d
			}
			prevCol := -1
			for _, xc := range row.C {
				c := prevCol + 1
				if xc.R != "" {
					if rr, cc, ok := ParseRef(xc.R); ok {
						r, c = rr, cc
					}
				}
				prevCol = c
				cell := &Cell{}
				raw := ""
				if xc.V != nil {
					raw = *xc.V
				}
				switch xc.T {
				case "s":
					if i, err := strconv.Atoi(strings.TrimSpace(raw)); err == nil && i >= 0 && i < len(shared) {
						cell.V, cell.T = shared[i], TString
					}
				case "inlineStr":
					if xc.IS != nil {
						cell.V, cell.T = xc.IS.text(), TString
					}
				case "b":
					cell.V, cell.T = raw == "1" || strings.EqualFold(raw, "true"), TBoolean
				case "str", "e":
					if raw != "" {
						cell.V, cell.T = raw, TString
					}
				default:
					if raw != "" {
						if f, err := strconv.ParseFloat(strings.TrimSpace(raw), 64); err == nil {
							cell.V, cell.T = f, TNumber
						} else {
							cell.V, cell.T = raw, TString
						}
					}
				}
				if xc.F != nil {
					fx := strings.TrimSpace(xc.F.X)
					if xc.F.T == "shared" && xc.F.SI != "" {
						cell.SI = fmt.Sprintf("x%d_%s", si, xc.F.SI)
					}
					if fx != "" {
						cell.F = "=" + strings.TrimPrefix(fx, "=")
					}
				}
				if xc.S > 0 {
					if id := xfStyle(xc.S); id != "" {
						cell.S = []byte(strconv.Quote(id))
					}
				}
				if cell.V == nil && cell.F == "" && cell.SI == "" && len(cell.S) == 0 {
					continue
				}
				total++
				if total > MaxCells {
					return nil, fmt.Errorf("el libro tiene más de %d celdas", MaxCells)
				}
				sh.Set(r, c, cell)
			}
		}
		for _, m := range x.Merges {
			parts := strings.Split(m.Ref, ":")
			if len(parts) != 2 {
				continue
			}
			r1, c1, ok1 := ParseRef(parts[0])
			r2, c2, ok2 := ParseRef(parts[1])
			if ok1 && ok2 {
				sh.MergeData = append(sh.MergeData, Range{StartRow: min(r1, r2), EndRow: max(r1, r2), StartColumn: min(c1, c2), EndColumn: max(c1, c2)})
			}
		}
		fixSize(sh)
	}
	if len(w.Sheets) == 0 {
		return nil, errors.New("el libro no tiene hojas legibles")
	}
	return w, nil
}

// fixSize deja margen de filas y columnas para editar.
func fixSize(sh *Sheet) {
	rows, cols := sh.Used()
	for _, m := range sh.MergeData {
		rows, cols = max(rows, m.EndRow+1), max(cols, m.EndColumn+1)
	}
	sh.RowCount = min(MaxRows, max(1000, rows+100))
	sh.ColumnCount = min(MaxCols, max(26, cols+10))
}
