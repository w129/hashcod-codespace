// Package docmd convierte documentos a Markdown sin conexión y detecta coincidencias entre ellos.
//
// Formatos: PDF (texto), DOCX, XLSX, PPTX, ODT/ODS/ODP, EPUB, HTML, RTF, TXT/MD, CSV/TSV, JSON, XML y
// código fuente. Las imágenes y los PDF escaneados se leen con OCR en la interfaz (Tesseract) y llegan
// aquí como texto.
package docmd

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"regexp"
	"strings"
	"unicode/utf8"
)

// MaxSize es el tamaño máximo de un documento.
const MaxSize = 25 << 20

// Result es un documento convertido.
type Result struct {
	Markdown string   `json:"markdown"`
	Format   string   `json:"format"`
	Title    string   `json:"title"`
	Pages    int      `json:"pages,omitempty"`
	Words    int      `json:"words"`
	Warnings []string `json:"warnings,omitempty"`
}

var codeLang = map[string]string{".go": "go", ".py": "python", ".js": "javascript", ".mjs": "javascript", ".ts": "typescript", ".tsx": "tsx", ".jsx": "jsx",
	".java": "java", ".c": "c", ".h": "c", ".cpp": "cpp", ".hpp": "cpp", ".cs": "csharp", ".rs": "rust", ".php": "php", ".rb": "ruby", ".sh": "bash",
	".bat": "bat", ".ps1": "powershell", ".sql": "sql", ".coffee": "coffeescript", ".yaml": "yaml", ".yml": "yaml", ".toml": "toml", ".ini": "ini",
	".css": "css", ".scss": "scss", ".kt": "kotlin", ".swift": "swift", ".lua": "lua", ".r": "r", ".m": "matlab", ".pl": "perl", ".dart": "dart"}

// Supported devuelve si la extensión se convierte en el servidor.
func Supported(name string) bool {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".pdf", ".docx", ".xlsx", ".pptx", ".odt", ".ods", ".odp", ".epub", ".html", ".htm", ".xhtml", ".rtf", ".txt", ".text", ".log", ".md", ".markdown", ".csv", ".tsv", ".json", ".xml":
		return true
	}
	_, ok := codeLang[strings.ToLower(filepath.Ext(name))]
	return ok
}

// Convert convierte un documento a Markdown según su extensión (y su contenido si la extensión no ayuda).
func Convert(name string, data []byte) (res *Result, err error) {
	if len(data) == 0 {
		return nil, errors.New("el archivo está vacío")
	}
	if len(data) > MaxSize {
		return nil, fmt.Errorf("el archivo supera %d MB", MaxSize>>20)
	}
	defer func() { // los lectores de formatos binarios no deben tumbar el servidor
		if r := recover(); r != nil {
			res, err = nil, fmt.Errorf("no se pudo leer el documento (%v)", r)
		}
	}()
	ext := strings.ToLower(filepath.Ext(name))
	switch {
	case ext == ".pdf" || bytes.HasPrefix(data, []byte("%PDF-")):
		res, err = pdfToMD(data)
	case ext == ".docx":
		res, err = docxToMD(data)
	case ext == ".xlsx":
		res, err = xlsxToMD(data)
	case ext == ".pptx":
		res, err = pptxToMD(data)
	case ext == ".odt" || ext == ".ods" || ext == ".odp":
		res, err = odfToMD(data, ext)
	case ext == ".epub":
		res, err = epubToMD(data)
	case ext == ".html" || ext == ".htm" || ext == ".xhtml":
		md, title := HTMLToMD(string(data))
		res = &Result{Markdown: md, Format: "HTML", Title: title}
	case ext == ".rtf" || bytes.HasPrefix(data, []byte(`{\rtf`)):
		res = &Result{Markdown: rtfToMD(data), Format: "RTF"}
	case ext == ".md" || ext == ".markdown":
		res = &Result{Markdown: text(data), Format: "Markdown"}
	case ext == ".csv" || ext == ".tsv":
		res, err = csvToMD(data, ext == ".tsv")
	case ext == ".json":
		res = jsonToMD(data)
	case ext == ".xml":
		res = &Result{Markdown: "```xml\n" + strings.TrimRight(text(data), "\n") + "\n```", Format: "XML"}
	default:
		if lang, ok := codeLang[ext]; ok {
			res = &Result{Markdown: "```" + lang + "\n" + strings.TrimRight(text(data), "\n") + "\n```", Format: "Código " + strings.TrimPrefix(ext, ".")}
		} else if utf8.Valid(data) && !bytes.ContainsRune(data[:min(len(data), 4096)], 0) {
			res = &Result{Markdown: textToMD(text(data)), Format: "Texto"}
		} else {
			return nil, errors.New("formato no admitido: usa PDF, Word, Excel, PowerPoint, OpenDocument, EPUB, HTML, RTF, texto, CSV, JSON o una imagen")
		}
	}
	if err != nil {
		return nil, err
	}
	res.Markdown = Tidy(res.Markdown)
	res.Words = len(Tokens(res.Markdown))
	if res.Title == "" {
		res.Title = firstHeading(res.Markdown)
	}
	if strings.TrimSpace(res.Markdown) == "" {
		res.Warnings = append(res.Warnings, "No se encontró texto en el documento.")
	}
	return res, nil
}

// FromOCR convierte el texto reconocido de una imagen.
func FromOCR(txt string, confidence float64) *Result {
	r := &Result{Markdown: Tidy(textToMD(txt)), Format: "Imagen (OCR)"}
	r.Words = len(Tokens(r.Markdown))
	r.Title = firstHeading(r.Markdown)
	if confidence > 0 && confidence < 60 {
		r.Warnings = append(r.Warnings, fmt.Sprintf("Confianza del OCR baja (%.0f %%): revisa el texto.", confidence))
	}
	return r
}

func text(b []byte) string {
	b = bytes.TrimPrefix(b, []byte("\xef\xbb\xbf"))
	if utf8.Valid(b) {
		return strings.ReplaceAll(string(b), "\r\n", "\n")
	}
	r := make([]rune, len(b)) // Windows-1252 / Latin-1
	for i, c := range b {
		r[i] = cp1252(c)
	}
	return strings.ReplaceAll(string(r), "\r\n", "\n")
}

var cp1252hi = [32]rune{'€', '\u0081', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u008d', 'Ž', '\u008f', '\u0090', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u009d', 'ž', 'Ÿ'}

func cp1252(c byte) rune {
	if c >= 0x80 && c < 0xA0 {
		return cp1252hi[c-0x80]
	}
	return rune(c)
}

// textToMD conserva los párrafos de un texto plano y escapa lo que Markdown interpretaría.
func textToMD(s string) string {
	s = strings.ReplaceAll(s, "\r\n", "\n")
	var out []string
	for _, para := range regexp.MustCompile(`\n\s*\n`).Split(s, -1) {
		lines := strings.Split(strings.TrimRight(para, " \t\n"), "\n")
		for i, l := range lines {
			lines[i] = strings.TrimRight(l, " \t")
		}
		p := strings.Join(lines, "  \n")
		if strings.TrimSpace(p) != "" {
			out = append(out, p)
		}
	}
	return strings.Join(out, "\n\n")
}

func csvToMD(data []byte, tsv bool) (*Result, error) {
	r := csv.NewReader(strings.NewReader(text(data)))
	r.FieldsPerRecord = -1
	r.LazyQuotes = true
	if tsv {
		r.Comma = '\t'
	} else if sample := string(data[:min(len(data), 2048)]); strings.Count(sample, ";") > strings.Count(sample, ",") {
		r.Comma = ';'
	}
	rows, err := r.ReadAll()
	if err != nil && len(rows) == 0 {
		return nil, fmt.Errorf("CSV no válido: %v", err)
	}
	res := &Result{Format: map[bool]string{true: "TSV", false: "CSV"}[tsv]}
	if len(rows) > 5000 {
		res.Warnings = append(res.Warnings, fmt.Sprintf("Se muestran 5.000 de %d filas.", len(rows)))
		rows = rows[:5000]
	}
	res.Markdown = Table(rows)
	return res, nil
}

func jsonToMD(data []byte) *Result {
	var v any
	if json.Unmarshal(data, &v) == nil {
		b, _ := json.MarshalIndent(v, "", "  ")
		return &Result{Markdown: "```json\n" + string(b) + "\n```", Format: "JSON"}
	}
	return &Result{Markdown: "```json\n" + strings.TrimRight(text(data), "\n") + "\n```", Format: "JSON", Warnings: []string{"El JSON no es válido; se conserva tal cual."}}
}

// Table escribe filas como tabla Markdown (la primera fila es la cabecera).
func Table(rows [][]string) string {
	w := 0
	for _, r := range rows {
		w = max(w, len(r))
	}
	if w == 0 || len(rows) == 0 {
		return ""
	}
	cell := func(s string) string {
		s = strings.ReplaceAll(strings.ReplaceAll(strings.TrimSpace(s), "\n", "<br>"), "|", `\|`)
		return s
	}
	var b strings.Builder
	for i, r := range rows {
		b.WriteString("|")
		for j := 0; j < w; j++ {
			v := ""
			if j < len(r) {
				v = cell(r[j])
			}
			if v == "" && i == 0 {
				v = fmt.Sprintf("Col %d", j+1)
			}
			b.WriteString(" " + v + " |")
		}
		b.WriteString("\n")
		if i == 0 {
			b.WriteString("|" + strings.Repeat(" --- |", w) + "\n")
		}
	}
	return b.String()
}

var reBlank = regexp.MustCompile(`\n{3,}`)

// Tidy normaliza saltos de línea y espacios sobrantes.
func Tidy(s string) string {
	s = strings.ReplaceAll(s, "\r\n", "\n")
	s = strings.ReplaceAll(s, " ", " ")
	lines := strings.Split(s, "\n")
	inCode := false
	for i, l := range lines {
		if strings.HasPrefix(strings.TrimSpace(l), "```") {
			inCode = !inCode
		}
		if !inCode && !strings.HasSuffix(l, "  ") {
			lines[i] = strings.TrimRight(l, " \t")
		}
	}
	// línea en blanco antes de cada encabezado y de cada tabla (fuera de bloques de código)
	var out []string
	inCode = false
	for i, l := range lines {
		t := strings.TrimSpace(l)
		if strings.HasPrefix(t, "```") {
			inCode = !inCode
		}
		if !inCode && i > 0 && strings.TrimSpace(lines[i-1]) != "" {
			prevTable := strings.HasPrefix(strings.TrimSpace(lines[i-1]), "|")
			if strings.HasPrefix(t, "#") || (strings.HasPrefix(t, "|") && !prevTable) {
				out = append(out, "")
			}
		}
		out = append(out, l)
	}
	return strings.TrimSpace(reBlank.ReplaceAllString(strings.Join(out, "\n"), "\n\n")) + "\n"
}

func firstHeading(md string) string {
	for _, l := range strings.Split(md, "\n") {
		t := strings.TrimSpace(l)
		if strings.HasPrefix(t, "#") {
			return strings.TrimSpace(strings.TrimLeft(t, "#"))
		}
	}
	for _, l := range strings.Split(md, "\n") {
		t := strings.TrimSpace(l)
		if t != "" && !strings.HasPrefix(t, "|") && !strings.HasPrefix(t, "```") {
			r := []rune(t)
			if len(r) > 80 {
				return string(r[:80]) + "…"
			}
			return t
		}
	}
	return ""
}
