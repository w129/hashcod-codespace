// Package sheet lee y escribe libros de hojas de cálculo (XLSX, ODS, CSV) en el formato de libro de
// Univer (IWorkbookData), que es lo que usa la hoja de cálculo de OpencriptG. Implementación propia:
// no usa los conversores comerciales de Univer.
package sheet

import (
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"
)

// Tipos de celda de Univer (CellValueType).
const (
	TString  = 1
	TNumber  = 2
	TBoolean = 3
)

// Límites para no cargar libros desproporcionados.
const (
	MaxRows   = 100000
	MaxCols   = 1024
	MaxCells  = 400000
	MaxSheets = 64
)

type Workbook struct {
	ID         string            `json:"id"`
	Name       string            `json:"name"`
	AppVersion string            `json:"appVersion,omitempty"`
	Locale     string            `json:"locale,omitempty"`
	SheetOrder []string          `json:"sheetOrder"`
	Sheets     map[string]*Sheet `json:"sheets"`
	Styles     map[string]*Style `json:"styles"`
}

type Sheet struct {
	ID                 string                `json:"id"`
	Name               string                `json:"name"`
	RowCount           int                   `json:"rowCount"`
	ColumnCount        int                   `json:"columnCount"`
	DefaultColumnWidth float64               `json:"defaultColumnWidth,omitempty"`
	DefaultRowHeight   float64               `json:"defaultRowHeight,omitempty"`
	CellData           map[int]map[int]*Cell `json:"cellData"`
	MergeData          []Range               `json:"mergeData"`
	ColumnData         map[int]*Dim          `json:"columnData"`
	RowData            map[int]*Dim          `json:"rowData"`
	Freeze             *Freeze               `json:"freeze,omitempty"`
	Hidden             int                   `json:"hidden,omitempty"`
	TabColor           string                `json:"tabColor,omitempty"`
}

type Freeze struct {
	XSplit      int `json:"xSplit"`
	YSplit      int `json:"ySplit"`
	StartRow    int `json:"startRow"`
	StartColumn int `json:"startColumn"`
}

type Range struct {
	StartRow    int `json:"startRow"`
	EndRow      int `json:"endRow"`
	StartColumn int `json:"startColumn"`
	EndColumn   int `json:"endColumn"`
}

type Dim struct {
	W  float64 `json:"w,omitempty"`
	H  float64 `json:"h,omitempty"`
	HD int     `json:"hd,omitempty"`
}

// Cell: V es string, float64 o bool; S es el ID de un estilo del libro o un estilo en línea.
type Cell struct {
	V  any             `json:"v,omitempty"`
	T  int             `json:"t,omitempty"`
	F  string          `json:"f,omitempty"`
	SI string          `json:"si,omitempty"`
	S  json.RawMessage `json:"s,omitempty"`
	P  json.RawMessage `json:"p,omitempty"`
}

type Color struct {
	RGB string `json:"rgb,omitempty"`
}

type Flag struct {
	S int `json:"s"`
}

type NumFmt struct {
	Pattern string `json:"pattern"`
}

type Style struct {
	Ff string  `json:"ff,omitempty"`
	Fs float64 `json:"fs,omitempty"`
	Bl int     `json:"bl,omitempty"`
	It int     `json:"it,omitempty"`
	Ul *Flag   `json:"ul,omitempty"`
	St *Flag   `json:"st,omitempty"`
	Cl *Color  `json:"cl,omitempty"`
	Bg *Color  `json:"bg,omitempty"`
	Ht int     `json:"ht,omitempty"` // 1 izquierda · 2 centro · 3 derecha
	Vt int     `json:"vt,omitempty"` // 1 arriba · 2 centro · 3 abajo
	Tb int     `json:"tb,omitempty"` // 3 = ajustar texto
	N  *NumFmt `json:"n,omitempty"`
}

func (s *Style) empty() bool {
	return s == nil || (s.Ff == "" && s.Fs == 0 && s.Bl == 0 && s.It == 0 && s.Ul == nil && s.St == nil && s.Cl == nil && s.Bg == nil && s.Ht == 0 && s.Vt == 0 && s.Tb == 0 && s.N == nil)
}

func (s *Style) key() string { b, _ := json.Marshal(s); return string(b) }

// New crea un libro vacío.
func New(name string) *Workbook {
	return &Workbook{ID: "wb", Name: name, Locale: "esES", Sheets: map[string]*Sheet{}, Styles: map[string]*Style{}}
}

// AddSheet añade una hoja vacía.
func (w *Workbook) AddSheet(name string) *Sheet {
	id := fmt.Sprintf("s%d", len(w.SheetOrder)+1)
	sh := &Sheet{ID: id, Name: uniqueName(w, name), RowCount: 1000, ColumnCount: 26, CellData: map[int]map[int]*Cell{}, MergeData: []Range{}, ColumnData: map[int]*Dim{}, RowData: map[int]*Dim{}}
	w.Sheets[id] = sh
	w.SheetOrder = append(w.SheetOrder, id)
	return sh
}

func uniqueName(w *Workbook, name string) string {
	name = strings.TrimSpace(name)
	if name == "" {
		name = fmt.Sprintf("Hoja%d", len(w.SheetOrder)+1)
	}
	base, n := name, 2
	for {
		taken := false
		for _, s := range w.Sheets {
			if strings.EqualFold(s.Name, name) {
				taken = true
			}
		}
		if !taken {
			return name
		}
		name = fmt.Sprintf("%s (%d)", base, n)
		n++
	}
}

// Set escribe una celda.
func (s *Sheet) Set(r, c int, cell *Cell) {
	if r < 0 || c < 0 || r >= MaxRows || c >= MaxCols {
		return
	}
	row := s.CellData[r]
	if row == nil {
		row = map[int]*Cell{}
		s.CellData[r] = row
	}
	row[c] = cell
	if r+1 > s.RowCount {
		s.RowCount = r + 1
	}
	if c+1 > s.ColumnCount {
		s.ColumnCount = c + 1
	}
}

// StyleID registra un estilo (deduplicado) y devuelve su ID.
func (w *Workbook) StyleID(st *Style) string {
	if st.empty() {
		return ""
	}
	k := st.key()
	for id, x := range w.Styles {
		if x.key() == k {
			return id
		}
	}
	id := fmt.Sprintf("st%d", len(w.Styles)+1)
	w.Styles[id] = st
	return id
}

// CellStyle resuelve el estilo de una celda (ID del libro o estilo en línea).
func (w *Workbook) CellStyle(c *Cell) *Style {
	if c == nil || len(c.S) == 0 || string(c.S) == "null" {
		return nil
	}
	var id string
	if json.Unmarshal(c.S, &id) == nil {
		return w.Styles[id]
	}
	var st Style
	if json.Unmarshal(c.S, &st) == nil {
		return &st
	}
	return nil
}

// Text devuelve el texto de la celda (de V o del texto enriquecido P).
func (c *Cell) Text() string {
	if c == nil {
		return ""
	}
	switch v := c.V.(type) {
	case nil:
	case string:
		return v
	case float64:
		return FormatNumber(v)
	case bool:
		if v {
			return "TRUE"
		}
		return "FALSE"
	case json.Number:
		return v.String()
	default:
		return fmt.Sprint(v)
	}
	if len(c.P) > 0 {
		var p struct {
			Body struct {
				DataStream string `json:"dataStream"`
			} `json:"body"`
		}
		if json.Unmarshal(c.P, &p) == nil {
			return strings.TrimRight(strings.NewReplacer("\r\n", "\n", "\r", "\n").Replace(p.Body.DataStream), "\n")
		}
	}
	return ""
}

// Number devuelve el valor numérico si la celda es número.
func (c *Cell) Number() (float64, bool) {
	if c == nil {
		return 0, false
	}
	switch v := c.V.(type) {
	case float64:
		if c.T == TBoolean {
			return 0, false
		}
		return v, true
	case json.Number:
		f, err := v.Float64()
		return f, err == nil
	case string:
		if c.T == TNumber {
			f, err := strconv.ParseFloat(strings.TrimSpace(v), 64)
			return f, err == nil
		}
	}
	return 0, false
}

// Bool devuelve el valor lógico si la celda es booleana.
func (c *Cell) Bool() (bool, bool) {
	if c == nil {
		return false, false
	}
	if b, ok := c.V.(bool); ok {
		return b, true
	}
	if c.T == TBoolean {
		switch v := c.V.(type) {
		case float64:
			return v != 0, true
		case string:
			return strings.EqualFold(v, "true") || v == "1", true
		}
	}
	return false, false
}

func FormatNumber(f float64) string { return strconv.FormatFloat(f, 'f', -1, 64) }

// Used devuelve el rango ocupado (filas y columnas máximas con contenido, +1).
func (s *Sheet) Used() (rows, cols int) {
	for r, row := range s.CellData {
		for c, cell := range row {
			if cell != nil && (cell.Text() != "" || cell.F != "" || cell.SI != "") {
				rows, cols = max(rows, r+1), max(cols, c+1)
			}
		}
	}
	return
}

// Count devuelve el número de celdas con contenido.
func (w *Workbook) Count() int {
	n := 0
	for _, s := range w.Sheets {
		for _, row := range s.CellData {
			for _, c := range row {
				if c != nil && (c.Text() != "" || c.F != "") {
					n++
				}
			}
		}
	}
	return n
}

// Ordered devuelve las hojas en orden.
func (w *Workbook) Ordered() []*Sheet {
	var out []*Sheet
	seen := map[string]bool{}
	for _, id := range w.SheetOrder {
		if s := w.Sheets[id]; s != nil && !seen[id] {
			out = append(out, s)
			seen[id] = true
		}
	}
	var rest []string
	for id := range w.Sheets {
		if !seen[id] {
			rest = append(rest, id)
		}
	}
	sort.Strings(rest)
	for _, id := range rest {
		out = append(out, w.Sheets[id])
	}
	return out
}

// Parse lee un libro en formato Univer y lo valida.
func Parse(raw []byte) (*Workbook, error) {
	var w Workbook
	d := json.NewDecoder(strings.NewReader(string(raw)))
	if err := d.Decode(&w); err != nil {
		return nil, fmt.Errorf("libro no válido: %w", err)
	}
	if len(w.Sheets) == 0 {
		return nil, fmt.Errorf("el libro no tiene hojas")
	}
	if len(w.Sheets) > MaxSheets {
		return nil, fmt.Errorf("demasiadas hojas (%d)", len(w.Sheets))
	}
	if w.Styles == nil {
		w.Styles = map[string]*Style{}
	}
	n := 0
	for id, s := range w.Sheets {
		if s == nil {
			delete(w.Sheets, id)
			continue
		}
		if s.ID == "" {
			s.ID = id
		}
		if s.CellData == nil {
			s.CellData = map[int]map[int]*Cell{}
		}
		for _, row := range s.CellData {
			n += len(row)
		}
	}
	if n > MaxCells {
		return nil, fmt.Errorf("el libro tiene demasiadas celdas (%d)", n)
	}
	return &w, nil
}

// ColName: 0 → A, 25 → Z, 26 → AA.
func ColName(c int) string {
	s := ""
	for c >= 0 {
		s = string(rune('A'+c%26)) + s
		c = c/26 - 1
	}
	return s
}

// CellRef: (0,0) → A1.
func CellRef(r, c int) string { return ColName(c) + strconv.Itoa(r+1) }

// ParseRef: "B3" → (2,1).
func ParseRef(ref string) (r, c int, ok bool) {
	ref = strings.ReplaceAll(strings.ToUpper(strings.TrimSpace(ref)), "$", "")
	i := 0
	for i < len(ref) && ref[i] >= 'A' && ref[i] <= 'Z' {
		c = c*26 + int(ref[i]-'A'+1)
		i++
	}
	if i == 0 || i == len(ref) {
		return 0, 0, false
	}
	n, err := strconv.Atoi(ref[i:])
	if err != nil || n < 1 {
		return 0, 0, false
	}
	return n - 1, c - 1, true
}
