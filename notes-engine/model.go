package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strings"
	"unicode/utf8"
)

// Page es una página de Notas. Las páginas forman un árbol (Parent) y su contenido son bloques en lista plana: la sangría
// (Indent) da el anidado, como en el editor.
type Page struct {
	ID       string    `json:"id"`
	Parent   string    `json:"parent,omitempty"`
	Kind     string    `json:"kind"` // "page" o "codes" (la página de Códigos, la escribe el servidor)
	Title    string    `json:"title"`
	Icon     string    `json:"icon,omitempty"`
	Cover    string    `json:"cover,omitempty"`
	Favorite bool      `json:"favorite,omitempty"`
	Trashed  bool      `json:"trashed,omitempty"`
	Full     bool      `json:"fullWidth,omitempty"`
	Font     string    `json:"font,omitempty"`   // "", "serif" o "mono"
	Small    bool      `json:"small,omitempty"`  // texto pequeño
	Locked   bool      `json:"locked,omitempty"` // bloqueada: el editor no deja cambiarla
	Order    float64   `json:"order"`
	Created  int64     `json:"created"`
	Updated  int64     `json:"updated"`
	Blocks   []Block   `json:"blocks"`
	Codes    []CodeRow `json:"codes,omitempty"`
}

// Block es un bloque del editor.
type Block struct {
	ID      string `json:"id"`
	Type    string `json:"type"`
	Rich    []Span `json:"rich,omitempty"` // texto con formato (datos tipados, nunca HTML)
	Text    string `json:"text,omitempty"` // solo código y ecuación: texto plano
	Checked bool   `json:"checked,omitempty"`
	Open    bool   `json:"open,omitempty"` // desplegable abierto
	Indent  int    `json:"indent,omitempty"`
	Color   string `json:"color,omitempty"`
	Lang    string `json:"lang,omitempty"`
	URL     string `json:"url,omitempty"`
	Icon    string `json:"icon,omitempty"`
	Caption string `json:"caption,omitempty"` // texto plano
	Title   string `json:"title,omitempty"`
	Page    string `json:"page,omitempty"` // bloque «página»: id de la subpágina; «link»: id de la página enlazada
	// Tabla simple: celdas de texto plano, fila por fila; todas con el mismo número de columnas.
	Rows   [][]string `json:"rows,omitempty"`
	Header bool       `json:"header,omitempty"` // la primera fila de la tabla es encabezado
}

// CodeRow es un código de Hashcod Send guardado en la página de Códigos.
type CodeRow struct {
	Code    string   `json:"code"`
	Names   []string `json:"names,omitempty"`
	Count   int      `json:"count"`
	Bytes   int64    `json:"bytes"`
	Expires int64    `json:"expires"`
	Created int64    `json:"created"`
}

// State es el espacio de notas de una cuenta en un momento dado.
type State struct {
	Pages map[string]*Page `json:"pages"`
}

func newState() *State { return &State{Pages: map[string]*Page{}} }

func (s *State) clone() *State {
	raw, _ := json.Marshal(s)
	c := newState()
	_ = json.Unmarshal(raw, c)
	if c.Pages == nil {
		c.Pages = map[string]*Page{}
	}
	return c
}

// Op es una operación del registro de cambios (los deltas).
type Op struct {
	Op   string   `json:"op"` // put_page | purge_page | add_code
	Page *Page    `json:"page,omitempty"`
	ID   string   `json:"id,omitempty"`
	Code *CodeRow `json:"code,omitempty"`
	At   int64    `json:"at"`
}

const (
	CodesPageID   = "codes"
	maxPages      = 2000
	maxBlocks     = 3000
	maxTextBytes  = 40000
	maxTitleRunes = 300
	maxCodes      = 5000
	maxPageBytes  = 8 << 20
)

var (
	idRe      = regexp.MustCompile(`^[A-Za-z0-9_-]{1,40}$`)
	codeRe    = regexp.MustCompile(`^[2-9A-HJKMNP-Z]{3}-?[2-9A-HJKMNP-Z]{3}$`)
	colorRe   = regexp.MustCompile(`^(default|gray|brown|orange|yellow|green|blue|purple|pink|red)(_bg)?$`)
	langRe    = regexp.MustCompile(`^[a-z0-9+#.-]{0,24}$`)
	coverRe   = regexp.MustCompile(`^(gradient:[a-z0-9-]{1,32}|color:[a-z]{1,16}|pattern:[a-z0-9-]{1,32})$`)
	blockKind = map[string]bool{
		"text": true, "h1": true, "h2": true, "h3": true, "bullet": true, "number": true, "todo": true, "toggle": true,
		"quote": true, "callout": true, "divider": true, "code": true, "image": true, "bookmark": true, "video": true,
		"page": true, "file": true, "equation": true,
		"th1": true, "th2": true, "th3": true, "table": true, "toc": true, "breadcrumb": true, "link": true, "audio": true,
	}
	errInvalid = errors.New("invalid")
)

func invalid(format string, a ...any) error {
	return fmt.Errorf("%w: %s", errInvalid, fmt.Sprintf(format, a...))
}

func safeHref(v string) bool {
	l := strings.ToLower(strings.TrimSpace(v))
	return (strings.HasPrefix(l, "https://") || strings.HasPrefix(l, "mailto:") || strings.HasPrefix(l, "#")) && !strings.ContainsAny(v, " \t\r\n\x00")
}

func safeURL(v string) bool {
	l := strings.ToLower(v)
	return strings.HasPrefix(l, "https://") && len(v) <= 2048 && !strings.ContainsAny(v, " \t\r\n\x00\"'<>`")
}

// Imágenes subidas desde el dispositivo: el navegador las reduce (máx. 1600 px, WebP) y quedan dentro de la nota, cifradas
// con el resto. Así el CSP de la plataforma no tiene que permitir imágenes de cualquier sitio.
var imageDataRe = regexp.MustCompile(`^data:image/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$`)

const maxImageData = 1_500_000

func safeImageData(v string) bool { return len(v) <= maxImageData && imageDataRe.MatchString(v) }

// Archivos y audio adjuntos: también van dentro de la nota, cifrados. El navegador descarga el archivo como binario (nunca lo
// abre) y reproduce el audio desde un blob:, que es lo que el CSP permite en media-src.
var (
	fileDataRe  = regexp.MustCompile(`^data:[a-z0-9][a-z0-9.+-]{0,40}/[a-z0-9][a-z0-9.+-]{0,80};base64,[A-Za-z0-9+/]+={0,2}$`)
	audioDataRe = regexp.MustCompile(`^data:audio/(mpeg|mp4|ogg|wav|x-wav|webm|aac|x-m4a|flac);base64,[A-Za-z0-9+/]+={0,2}$`)
)

const (
	maxAttachData = 4_000_000 // ~3 MB de archivo; la página entera sigue limitada a maxPageBytes
	maxTableRows  = 100
	maxTableCols  = 20
	maxCellRunes  = 2000
)

func safeBlockData(typ, v string) bool {
	switch typ {
	case "image":
		return safeImageData(v)
	case "file":
		return len(v) <= maxAttachData && fileDataRe.MatchString(v)
	case "audio":
		return len(v) <= maxAttachData && audioDataRe.MatchString(v)
	}
	return false
}

// normalizeTable deja la tabla rectangular, con texto limpio y dentro de los límites.
func normalizeTable(rows [][]string) ([][]string, error) {
	if len(rows) > maxTableRows {
		return nil, invalid("la tabla tiene demasiadas filas (máximo %d)", maxTableRows)
	}
	cols := 1
	for _, r := range rows {
		if len(r) > cols {
			cols = len(r)
		}
	}
	if cols > maxTableCols {
		return nil, invalid("la tabla tiene demasiadas columnas (máximo %d)", maxTableCols)
	}
	if len(rows) == 0 {
		return [][]string{{""}}, nil
	}
	out := make([][]string, len(rows))
	for i, r := range rows {
		row := make([]string, cols)
		for j := range row {
			if j < len(r) {
				row[j] = cleanText(clipRunes(r[j], maxCellRunes))
			}
		}
		out[i] = row
	}
	return out, nil
}

// Iconos de página y de destacado, en tres formatos como en Notion:
//   - un emoji (texto corto, hasta 16 runas, sin caracteres de marcado);
//   - un icono del set de Lucide con su color: "icon:<nombre>:<color>";
//   - una imagen subida, reducida en el navegador: data URL de imagen de hasta maxIconData caracteres.
var iconRe = regexp.MustCompile(`^icon:[a-z0-9]+(-[a-z0-9]+)*:(default|gray|brown|orange|yellow|green|blue|purple|pink|red)$`)

const maxIconData = 16000

func cleanIcon(v string) string {
	switch {
	case strings.HasPrefix(v, "data:"):
		if len(v) <= maxIconData && imageDataRe.MatchString(v) {
			return v
		}
		return ""
	case strings.HasPrefix(v, "icon:"):
		if len(v) <= 64 && iconRe.MatchString(v) {
			return v
		}
		return ""
	}
	v = clipRunes(v, 16)
	if strings.ContainsAny(v, "<>\"'&") {
		return ""
	}
	return v
}

func clipRunes(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	r := []rune(s)
	return string(r[:n])
}

// normalizePage valida una página que manda el navegador y la deja limpia. Nunca le deja tocar los códigos: esos solo los
// agrega el servidor; el navegador solo puede quitar filas (se queda la intersección).
func normalizePage(p *Page, prev *Page, now int64) error {
	if p == nil || !idRe.MatchString(p.ID) {
		return invalid("id de página")
	}
	if p.Parent != "" && (!idRe.MatchString(p.Parent) || p.Parent == p.ID) {
		return invalid("página madre")
	}
	p.Kind = "page"
	if p.ID == CodesPageID {
		p.Kind = "codes"
		p.Parent = ""
	}
	p.Title = clipRunes(strings.TrimSpace(strings.ReplaceAll(p.Title, "\n", " ")), maxTitleRunes)
	p.Icon = cleanIcon(p.Icon)
	if p.Cover != "" && !coverRe.MatchString(p.Cover) {
		p.Cover = ""
	}
	if p.Font != "serif" && p.Font != "mono" {
		p.Font = ""
	}
	if p.Blocks == nil {
		p.Blocks = []Block{} // siempre una lista en JSON, nunca null
	}
	if len(p.Blocks) > maxBlocks {
		return invalid("demasiados bloques (máximo %d)", maxBlocks)
	}
	seen := map[string]bool{}
	for i := range p.Blocks {
		bl := &p.Blocks[i]
		if !idRe.MatchString(bl.ID) || seen[bl.ID] {
			return invalid("id de bloque")
		}
		seen[bl.ID] = true
		if !blockKind[bl.Type] {
			return invalid("tipo de bloque %q", bl.Type)
		}
		if len(bl.Text) > maxTextBytes {
			return invalid("bloque demasiado largo")
		}
		switch {
		case bl.Type == "code" || bl.Type == "equation":
			bl.Text, bl.Rich = cleanText(bl.Text), nil // texto plano: el navegador lo pinta como texto
		case richTypes[bl.Type]:
			rich, err := normalizeRich(bl.Rich)
			if err != nil {
				return err
			}
			bl.Rich, bl.Text = rich, ""
		default:
			bl.Rich, bl.Text = nil, ""
		}
		if bl.Indent < 0 {
			bl.Indent = 0
		}
		if bl.Indent > 8 {
			bl.Indent = 8
		}
		if bl.Color != "" && !colorRe.MatchString(bl.Color) {
			bl.Color = ""
		}
		if !langRe.MatchString(bl.Lang) {
			bl.Lang = ""
		}
		if bl.URL != "" && !(safeURL(bl.URL) && bl.Type != "audio" || safeBlockData(bl.Type, bl.URL)) {
			bl.URL = ""
		}
		if bl.Type == "table" {
			rows, err := normalizeTable(bl.Rows)
			if err != nil {
				return err
			}
			bl.Rows = rows
		} else {
			bl.Rows, bl.Header = nil, false
		}
		bl.Icon = cleanIcon(bl.Icon)
		bl.Caption = cleanText(clipRunes(bl.Caption, 500))
		bl.Title = cleanText(clipRunes(bl.Title, 300))
		if bl.Page != "" && !idRe.MatchString(bl.Page) {
			bl.Page = ""
		}
	}
	if raw, _ := json.Marshal(p.Blocks); len(raw) > maxPageBytes {
		return invalid("la página es demasiado grande (máximo %d MB con sus imágenes)", maxPageBytes>>20)
	}
	// Códigos: solo los que ya tenía el servidor.
	if prev != nil && len(prev.Codes) > 0 {
		keep := map[string]bool{}
		for _, c := range p.Codes {
			keep[c.Code] = true
		}
		var codes []CodeRow
		for _, c := range prev.Codes {
			if keep[c.Code] {
				codes = append(codes, c)
			}
		}
		p.Codes = codes
	} else {
		p.Codes = nil
	}
	if prev != nil {
		p.Created = prev.Created
	} else {
		p.Created = now
	}
	p.Updated = now
	return nil
}

// Apply aplica una operación ya validada. Lo usan la lectura (merge-on-read) y la compactación por igual.
func (s *State) Apply(op Op) {
	switch op.Op {
	case "put_page":
		if op.Page != nil {
			cp := *op.Page
			s.Pages[cp.ID] = &cp
		}
	case "purge_page":
		delete(s.Pages, op.ID)
	case "add_code":
		if op.Code == nil {
			return
		}
		p := s.Pages[CodesPageID]
		if p == nil {
			p = codesPage(op.At)
			s.Pages[CodesPageID] = p
		}
		for _, c := range p.Codes {
			if c.Code == op.Code.Code {
				return // idempotente: el mismo código no se guarda dos veces
			}
		}
		p.Codes = append([]CodeRow{*op.Code}, p.Codes...)
		if len(p.Codes) > maxCodes {
			p.Codes = p.Codes[:maxCodes]
		}
		p.Updated = op.At
	}
}

func codesPage(now int64) *Page {
	return &Page{
		ID: CodesPageID, Kind: "codes", Title: "Códigos", Icon: "🔑", Cover: "pattern:diagonal", Order: -1, Created: now, Updated: now,
		Blocks: []Block{{ID: "codes-intro", Type: "callout", Icon: "🔒",
			Rich: plain("Cada código que te da Hashcod Send se guarda aquí solo. Esta página es privada: solo tu cuenta la puede ver.")}},
	}
}

// Touched dice qué páginas cambia una operación (para el historial por página).
func (o Op) Touched() string {
	switch o.Op {
	case "put_page":
		if o.Page != nil {
			return o.Page.ID
		}
	case "purge_page":
		return o.ID
	case "add_code":
		return CodesPageID
	}
	return ""
}

// Summary es lo que pinta la galería y la barra lateral: sin los bloques.
type Summary struct {
	ID       string  `json:"id"`
	Parent   string  `json:"parent,omitempty"`
	Kind     string  `json:"kind"`
	Title    string  `json:"title"`
	Icon     string  `json:"icon,omitempty"`
	Cover    string  `json:"cover,omitempty"`
	Favorite bool    `json:"favorite,omitempty"`
	Trashed  bool    `json:"trashed,omitempty"`
	Order    float64 `json:"order"`
	Created  int64   `json:"created"`
	Updated  int64   `json:"updated"`
	Preview  string  `json:"preview,omitempty"`
	Blocks   int     `json:"blocks"`
	Codes    int     `json:"codes,omitempty"`
}

func (s *State) Summaries() []Summary {
	out := make([]Summary, 0, len(s.Pages))
	for _, p := range s.Pages {
		pv := ""
		for _, b := range p.Blocks {
			if t := strings.TrimSpace(blockPlain(b)); t != "" && b.Type != "code" {
				pv = clipRunes(t, 160)
				break
			}
		}
		out = append(out, Summary{ID: p.ID, Parent: p.Parent, Kind: p.Kind, Title: p.Title, Icon: p.Icon, Cover: p.Cover,
			Favorite: p.Favorite, Trashed: p.Trashed, Order: p.Order, Created: p.Created, Updated: p.Updated, Preview: pv,
			Blocks: len(p.Blocks), Codes: len(p.Codes)})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Order != out[j].Order {
			return out[i].Order < out[j].Order
		}
		return out[i].Created < out[j].Created
	})
	return out
}
