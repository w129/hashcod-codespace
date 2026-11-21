package convert

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"context"
	"encoding/binary"
	"encoding/csv"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/gif"
	"image/jpeg"
	"image/png"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/BurntSushi/toml"
	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/extension"
	"golang.org/x/image/bmp"
	xdraw "golang.org/x/image/draw"
	"golang.org/x/image/tiff"
	_ "golang.org/x/image/webp"
	"gopkg.in/yaml.v3"

	"opencriptg.local/desktop/internal/docmd"
	"opencriptg.local/desktop/internal/sheet"
)

const maxBuiltinInput = 512 << 20

func readIn(in string) ([]byte, error) {
	st, err := os.Stat(in)
	if err != nil {
		return nil, err
	}
	if st.Size() > maxBuiltinInput {
		return nil, errors.New("el archivo es demasiado grande para el motor integrado (máx. 512 MB)")
	}
	return os.ReadFile(in)
}

type builtin struct {
	id, name, formats string
	edges             []Edge
	run               func(from, to, in, out string, o Options) error
}

func (b *builtin) ID() string    { return b.id }
func (b *builtin) Name() string  { return b.name }
func (b *builtin) Edges() []Edge { return b.edges }
func (b *builtin) Status() EngineStatus {
	return EngineStatus{ID: b.id, Name: b.name, Available: true, Builtin: true, Formats: b.formats}
}
func (b *builtin) Run(ctx context.Context, from, to, in, out string, o Options) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	return b.run(from, to, in, out, o)
}

func pairs(from, to []string, cost int) []Edge {
	var e []Edge
	for _, f := range from {
		for _, t := range to {
			if f != t {
				e = append(e, Edge{f, t, cost})
			}
		}
	}
	return e
}

// Builtins devuelve los motores integrados (Go puro, sin conexión).
func Builtins() []Engine {
	rasterIn := []string{"png", "jpg", "gif", "bmp", "tiff", "webp"}
	rasterOut := []string{"png", "jpg", "gif", "bmp", "tiff", "ico"}
	imgEdges := pairs(rasterIn, rasterOut, 10)
	for _, f := range rasterIn {
		imgEdges = append(imgEdges, Edge{f, "pdf", 12})
	}
	dataF := []string{"json", "yaml", "toml"}
	dataEdges := pairs(dataF, dataF, 5)
	dataEdges = append(dataEdges, Edge{"json", "xml", 8}, Edge{"xml", "json", 8}, Edge{"csv", "json", 6}, Edge{"tsv", "json", 6}, Edge{"json", "csv", 6}, Edge{"json", "tsv", 6}, Edge{"csv", "tsv", 3}, Edge{"tsv", "csv", 3})
	sheetEdges := pairs([]string{"xlsx", "ods", "csv", "tsv"}, []string{"xlsx", "csv", "tsv", "md"}, 8)
	sheetEdges = append(sheetEdges, Edge{"xlsx", "json", 8}, Edge{"ods", "json", 8})
	var docEdges []Edge
	for _, f := range []string{"pdf", "docx", "odt", "pptx", "odp", "epub", "rtf"} {
		docEdges = append(docEdges, Edge{f, "md", 10}, Edge{f, "txt", 11})
	}
	textEdges := []Edge{{"md", "html", 4}, {"md", "txt", 4}, {"html", "md", 6}, {"html", "txt", 7}, {"txt", "md", 2}, {"txt", "html", 5}}
	arc := []string{"zip", "tar", "tgz"}
	arcEdges := pairs(arc, arc, 5)
	return []Engine{
		&builtin{id: "img", name: "Imágenes (Go)", formats: "PNG, JPG, GIF, BMP, TIFF, WEBP (lectura), ICO; imágenes a PDF; redimensionar", edges: imgEdges, run: runImage},
		&builtin{id: "data", name: "Datos (Go)", formats: "JSON, YAML, TOML, XML, CSV, TSV", edges: dataEdges, run: runData},
		&builtin{id: "sheet", name: "Hojas de cálculo (Go)", formats: "XLSX, ODS, CSV, TSV → XLSX, CSV, TSV, JSON, Markdown", edges: sheetEdges, run: runSheet},
		&builtin{id: "doc", name: "Documentos (Go)", formats: "PDF, DOCX, ODT, PPTX, ODP, EPUB, RTF → Markdown y texto", edges: docEdges, run: runDoc},
		&builtin{id: "text", name: "Texto y Markdown (Go)", formats: "Markdown ↔ HTML ↔ texto", edges: textEdges, run: runText},
		&builtin{id: "archive", name: "Comprimidos (Go)", formats: "ZIP ↔ TAR ↔ TAR.GZ; cualquier archivo a ZIP o GZ", edges: arcEdges, run: runArchive},
	}
}

// ── imágenes ──

func decodeImage(data []byte) (image.Image, error) {
	img, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, fmt.Errorf("no se pudo leer la imagen: %w", err)
	}
	return img, nil
}

func resize(img image.Image, maxSide int) image.Image {
	b := img.Bounds()
	w, h := b.Dx(), b.Dy()
	if maxSide <= 0 || (w <= maxSide && h <= maxSide) {
		return img
	}
	s := float64(maxSide) / float64(max(w, h))
	nw, nh := max(1, int(float64(w)*s+0.5)), max(1, int(float64(h)*s+0.5))
	dst := image.NewRGBA(image.Rect(0, 0, nw, nh))
	xdraw.CatmullRom.Scale(dst, dst.Bounds(), img, b, draw.Over, nil)
	return dst
}

func onWhite(img image.Image) *image.RGBA {
	b := img.Bounds()
	dst := image.NewRGBA(image.Rect(0, 0, b.Dx(), b.Dy()))
	draw.Draw(dst, dst.Bounds(), &image.Uniform{color.White}, image.Point{}, draw.Src)
	draw.Draw(dst, dst.Bounds(), img, b.Min, draw.Over)
	return dst
}

func quality(o Options, def int) int {
	if o.Quality <= 0 || o.Quality > 100 {
		return def
	}
	return o.Quality
}

func runImage(from, to, in, out string, o Options) error {
	data, err := readIn(in)
	if err != nil {
		return err
	}
	img, err := decodeImage(data)
	if err != nil {
		return err
	}
	img = resize(img, o.MaxSide)
	var buf bytes.Buffer
	switch to {
	case "png":
		err = png.Encode(&buf, img)
	case "jpg":
		err = jpeg.Encode(&buf, onWhite(img), &jpeg.Options{Quality: quality(o, 90)})
	case "gif":
		err = gif.Encode(&buf, img, &gif.Options{NumColors: 256})
	case "bmp":
		err = bmp.Encode(&buf, img)
	case "tiff":
		err = tiff.Encode(&buf, img, &tiff.Options{Compression: tiff.Deflate})
	case "ico":
		err = encodeICO(&buf, img)
	case "pdf":
		err = imagesToPDF(&buf, []image.Image{img}, quality(o, 92))
	default:
		return fmt.Errorf("formato de imagen no admitido: %s", to)
	}
	if err != nil {
		return err
	}
	return os.WriteFile(out, buf.Bytes(), 0o600)
}

// encodeICO escribe un .ico con una imagen PNG (Windows Vista+); el lado máximo es 256 px.
func encodeICO(w io.Writer, img image.Image) error {
	img = resize(img, 256)
	var p bytes.Buffer
	if err := png.Encode(&p, img); err != nil {
		return err
	}
	b := img.Bounds()
	dim := func(n int) byte {
		if n >= 256 {
			return 0
		}
		return byte(n)
	}
	hdr := []byte{0, 0, 1, 0, 1, 0, dim(b.Dx()), dim(b.Dy()), 0, 0, 1, 0, 32, 0}
	hdr = binary.LittleEndian.AppendUint32(hdr, uint32(p.Len()))
	hdr = binary.LittleEndian.AppendUint32(hdr, 22)
	if _, err := w.Write(hdr); err != nil {
		return err
	}
	_, err := w.Write(p.Bytes())
	return err
}

// imagesToPDF escribe un PDF con una página por imagen (JPEG con DCTDecode), a 72 ppp, A4 como máximo.
func imagesToPDF(w io.Writer, imgs []image.Image, q int) error {
	var out bytes.Buffer
	var offs []int
	obj := func(s string) { offs = append(offs, out.Len()); out.WriteString(s) }
	out.WriteString("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
	n := len(imgs)
	// 1 catálogo, 2 páginas, luego por imagen: página, contenido, imagen
	kids := make([]string, n)
	for i := range imgs {
		kids[i] = fmt.Sprintf("%d 0 R", 3+i*3)
	}
	obj("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n")
	obj(fmt.Sprintf("2 0 obj\n<< /Type /Pages /Kids [%s] /Count %d >>\nendobj\n", strings.Join(kids, " "), n))
	for i, img := range imgs {
		var j bytes.Buffer
		if err := jpeg.Encode(&j, onWhite(img), &jpeg.Options{Quality: q}); err != nil {
			return err
		}
		b := img.Bounds()
		pw, ph := float64(b.Dx()), float64(b.Dy())
		if s := min(595/pw, 842/ph); s < 1 {
			pw, ph = pw*s, ph*s
		}
		p, c, im := 3+i*3, 4+i*3, 5+i*3
		obj(fmt.Sprintf("%d 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 %.2f %.2f] /Resources << /XObject << /Im0 %d 0 R >> >> /Contents %d 0 R >>\nendobj\n", p, pw, ph, im, c))
		cs := fmt.Sprintf("q %.2f 0 0 %.2f 0 0 cm /Im0 Do Q", pw, ph)
		obj(fmt.Sprintf("%d 0 obj\n<< /Length %d >>\nstream\n%s\nendstream\nendobj\n", c, len(cs), cs))
		offs = append(offs, out.Len())
		fmt.Fprintf(&out, "%d 0 obj\n<< /Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length %d >>\nstream\n", im, b.Dx(), b.Dy(), j.Len())
		out.Write(j.Bytes())
		out.WriteString("\nendstream\nendobj\n")
	}
	xref := out.Len()
	fmt.Fprintf(&out, "xref\n0 %d\n0000000000 65535 f \n", len(offs)+1)
	for _, o := range offs {
		fmt.Fprintf(&out, "%010d 00000 n \n", o)
	}
	fmt.Fprintf(&out, "trailer\n<< /Size %d /Root 1 0 R /Producer (OpencriptG Desktop) >>\nstartxref\n%d\n%%%%EOF\n", len(offs)+1, xref)
	_, err := w.Write(out.Bytes())
	return err
}

// ── datos ──

func loadData(from string, data []byte) (any, error) {
	var v any
	switch from {
	case "json":
		d := json.NewDecoder(bytes.NewReader(data))
		d.UseNumber()
		if err := d.Decode(&v); err != nil {
			return nil, fmt.Errorf("JSON no válido: %w", err)
		}
	case "yaml":
		if err := yaml.Unmarshal(data, &v); err != nil {
			return nil, fmt.Errorf("YAML no válido: %w", err)
		}
	case "toml":
		m := map[string]any{}
		if _, err := toml.Decode(string(data), &m); err != nil {
			return nil, fmt.Errorf("TOML no válido: %w", err)
		}
		v = m
	case "xml":
		x, err := xmlToAny(data)
		if err != nil {
			return nil, err
		}
		v = x
	case "csv", "tsv":
		r := csv.NewReader(bytes.NewReader(bytes.TrimPrefix(data, []byte("\xEF\xBB\xBF"))))
		if from == "tsv" {
			r.Comma = '\t'
		}
		r.FieldsPerRecord, r.LazyQuotes = -1, true
		rows, err := r.ReadAll()
		if err != nil {
			return nil, fmt.Errorf("CSV no válido: %w", err)
		}
		if len(rows) == 0 {
			return []any{}, nil
		}
		head := rows[0]
		arr := make([]any, 0, len(rows)-1)
		for _, row := range rows[1:] {
			m := map[string]any{}
			for i, h := range head {
				if i < len(row) {
					m[h] = row[i]
				}
			}
			arr = append(arr, m)
		}
		v = map[string]any{"__cols": head, "__rows": arr}
	}
	return v, nil
}

// normalizeData convierte los tipos de cada lector a tipos JSON (map[string]any, []any, números…).
func normalizeData(v any) any {
	switch t := v.(type) {
	case map[string]any:
		if rows, ok := t["__rows"]; ok && len(t) == 2 {
			return normalizeData(rows)
		}
		out := make(map[string]any, len(t))
		for k, x := range t {
			out[k] = normalizeData(x)
		}
		return out
	case map[any]any:
		out := map[string]any{}
		for k, x := range t {
			out[fmt.Sprint(k)] = normalizeData(x)
		}
		return out
	case []map[string]any:
		out := make([]any, len(t))
		for i, x := range t {
			out[i] = normalizeData(x)
		}
		return out
	case []any:
		out := make([]any, len(t))
		for i, x := range t {
			out[i] = normalizeData(x)
		}
		return out
	case json.Number:
		if i, err := t.Int64(); err == nil {
			return i
		}
		f, _ := t.Float64()
		return f
	case time.Time:
		return t.Format(time.RFC3339)
	}
	return v
}

func runData(from, to, in, out string, o Options) error {
	data, err := readIn(in)
	if err != nil {
		return err
	}
	if (from == "csv" && to == "tsv") || (from == "tsv" && to == "csv") {
		r := csv.NewReader(bytes.NewReader(bytes.TrimPrefix(data, []byte("\xEF\xBB\xBF"))))
		if from == "tsv" {
			r.Comma = '\t'
		}
		r.FieldsPerRecord, r.LazyQuotes = -1, true
		rows, err := r.ReadAll()
		if err != nil {
			return fmt.Errorf("CSV no válido: %w", err)
		}
		var b bytes.Buffer
		w := csv.NewWriter(&b)
		if to == "tsv" {
			w.Comma = '\t'
		}
		_ = w.WriteAll(rows)
		return os.WriteFile(out, b.Bytes(), 0o600)
	}
	raw, err := loadData(from, data)
	if err != nil {
		return err
	}
	var cols []string
	if m, ok := raw.(map[string]any); ok {
		if c, ok := m["__cols"].([]string); ok {
			cols = c
		}
	}
	v := normalizeData(raw)
	var b []byte
	switch to {
	case "json":
		b, err = json.MarshalIndent(v, "", "  ")
	case "yaml":
		b, err = yaml.Marshal(v)
	case "toml":
		m, ok := v.(map[string]any)
		if !ok {
			m = map[string]any{"items": v}
		}
		var buf bytes.Buffer
		err = toml.NewEncoder(&buf).Encode(m)
		b = buf.Bytes()
	case "xml":
		b, err = anyToXML(v)
	case "csv", "tsv":
		b, err = anyToCSV(v, cols, to == "tsv")
	default:
		return fmt.Errorf("formato de datos no admitido: %s", to)
	}
	if err != nil {
		return err
	}
	return os.WriteFile(out, b, 0o600)
}

func anyToCSV(v any, cols []string, tab bool) ([]byte, error) {
	arr, ok := v.([]any)
	if !ok {
		if m, ok2 := v.(map[string]any); ok2 { // un objeto con una sola lista dentro
			for _, x := range m {
				if a, ok3 := x.([]any); ok3 {
					arr, ok = a, true
					break
				}
			}
			if !ok {
				arr, ok = []any{m}, true
			}
		}
	}
	if !ok {
		return nil, errors.New("para CSV los datos deben ser una lista de objetos")
	}
	seen := map[string]bool{}
	for _, c := range cols {
		seen[c] = true
	}
	for _, it := range arr {
		if m, ok := it.(map[string]any); ok {
			keys := make([]string, 0, len(m))
			for k := range m {
				if !seen[k] {
					keys = append(keys, k)
				}
			}
			sort.Strings(keys)
			for _, k := range keys {
				seen[k] = true
				cols = append(cols, k)
			}
		}
	}
	var b bytes.Buffer
	if !tab {
		b.WriteString("\xEF\xBB\xBF")
	}
	w := csv.NewWriter(&b)
	if tab {
		w.Comma = '\t'
	}
	if len(cols) == 0 {
		cols = []string{"valor"}
	}
	_ = w.Write(cols)
	for _, it := range arr {
		rec := make([]string, len(cols))
		if m, ok := it.(map[string]any); ok {
			for i, c := range cols {
				rec[i] = cell(m[c])
			}
		} else {
			rec[0] = cell(it)
		}
		_ = w.Write(rec)
	}
	w.Flush()
	return b.Bytes(), w.Error()
}

func cell(v any) string {
	switch t := v.(type) {
	case nil:
		return ""
	case string:
		return t
	case map[string]any, []any:
		b, _ := json.Marshal(t)
		return string(b)
	}
	return fmt.Sprint(v)
}

func xmlName(s string) string {
	var b strings.Builder
	for i, r := range s {
		ok := r == '_' || r == '-' || r == '.' || (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || r > 127 || (i > 0 && r >= '0' && r <= '9')
		if ok {
			b.WriteRune(r)
		} else {
			b.WriteRune('_')
		}
	}
	if b.Len() == 0 {
		return "item"
	}
	return b.String()
}

func anyToXML(v any) ([]byte, error) {
	var b bytes.Buffer
	b.WriteString(xml.Header)
	var walk func(name string, v any, depth int)
	ind := func(d int) { b.WriteString(strings.Repeat("  ", d)) }
	walk = func(name string, v any, depth int) {
		switch t := v.(type) {
		case map[string]any:
			ind(depth)
			b.WriteString("<" + name + ">\n")
			keys := make([]string, 0, len(t))
			for k := range t {
				keys = append(keys, k)
			}
			sort.Strings(keys)
			for _, k := range keys {
				walk(xmlName(k), t[k], depth+1)
			}
			ind(depth)
			b.WriteString("</" + name + ">\n")
		case []any:
			for _, x := range t {
				walk(name, x, depth)
			}
		default:
			ind(depth)
			b.WriteString("<" + name + ">")
			_ = xml.EscapeText(&b, []byte(cell(t)))
			b.WriteString("</" + name + ">\n")
		}
	}
	if a, ok := v.([]any); ok {
		v = map[string]any{"item": a}
	}
	walk("root", v, 0)
	return b.Bytes(), nil
}

func xmlToAny(data []byte) (any, error) {
	d := xml.NewDecoder(bytes.NewReader(data))
	d.Strict = false
	type frame struct {
		name string
		m    map[string]any
		text strings.Builder
	}
	var stack []*frame
	var root any
	add := func(m map[string]any, k string, v any) {
		if old, ok := m[k]; ok {
			if arr, ok := old.([]any); ok {
				m[k] = append(arr, v)
			} else {
				m[k] = []any{old, v}
			}
		} else {
			m[k] = v
		}
	}
	for {
		tok, err := d.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, fmt.Errorf("XML no válido: %w", err)
		}
		switch t := tok.(type) {
		case xml.StartElement:
			f := &frame{name: t.Name.Local, m: map[string]any{}}
			for _, a := range t.Attr {
				f.m["@"+a.Name.Local] = a.Value
			}
			stack = append(stack, f)
		case xml.CharData:
			if len(stack) > 0 {
				stack[len(stack)-1].text.Write(t)
			}
		case xml.EndElement:
			if len(stack) == 0 {
				continue
			}
			f := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			txt := strings.TrimSpace(f.text.String())
			var val any = f.m
			if len(f.m) == 0 {
				val = txt
			} else if txt != "" {
				f.m["#text"] = txt
			}
			if len(stack) == 0 {
				root = map[string]any{f.name: val}
			} else {
				add(stack[len(stack)-1].m, f.name, val)
			}
		}
	}
	if root == nil {
		return nil, errors.New("XML vacío")
	}
	return root, nil
}

// ── hojas de cálculo ──

func runSheet(from, to, in, out string, o Options) error {
	data, err := readIn(in)
	if err != nil {
		return err
	}
	wb, err := sheet.Read("in."+from, data)
	if err != nil {
		return err
	}
	ss := wb.Ordered()
	if len(ss) == 0 {
		return errors.New("el libro no tiene hojas")
	}
	var b []byte
	switch to {
	case "xlsx":
		b, err = sheet.WriteXLSX(wb)
	case "csv":
		b = sheet.WriteCSV(ss[0], ',')
	case "tsv":
		b = bytes.TrimPrefix(sheet.WriteCSV(ss[0], '\t'), []byte("\xEF\xBB\xBF"))
	case "md":
		b = []byte(sheet.Markdown(wb, 100000))
	case "json":
		rows, cols := ss[0].Used()
		var arr []map[string]any
		var head []string
		for c := 0; c < cols; c++ {
			h := strings.TrimSpace(ss[0].CellData[0][c].Text())
			if h == "" {
				h = sheet.ColName(c)
			}
			head = append(head, h)
		}
		for r := 1; r < rows; r++ {
			m := map[string]any{}
			for c := 0; c < cols; c++ {
				cl := ss[0].CellData[r][c]
				if f, ok := cl.Number(); ok {
					m[head[c]] = f
				} else if bv, ok := cl.Bool(); ok {
					m[head[c]] = bv
				} else {
					m[head[c]] = cl.Text()
				}
			}
			arr = append(arr, m)
		}
		b, err = json.MarshalIndent(arr, "", "  ")
	default:
		return fmt.Errorf("formato no admitido: %s", to)
	}
	if err != nil {
		return err
	}
	return os.WriteFile(out, b, 0o600)
}

// ── documentos y texto ──

func runDoc(from, to, in, out string, o Options) error {
	data, err := readIn(in)
	if err != nil {
		return err
	}
	res, err := docmd.Convert("in."+from, data)
	if err != nil {
		return err
	}
	if to == "txt" {
		return os.WriteFile(out, []byte(mdToText(res.Markdown)), 0o600)
	}
	return os.WriteFile(out, []byte(res.Markdown), 0o600)
}

var md = goldmark.New(goldmark.WithExtensions(extension.GFM, extension.Typographer))

const htmlHead = `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>%s</title>
<style>body{max-width:760px;margin:40px auto;padding:0 20px;font:16px/1.6 system-ui,sans-serif;color:#1d1d1f}pre,code{font-family:ui-monospace,Consolas,monospace;background:#f4f4f5;border-radius:6px}pre{padding:12px;overflow:auto}code{padding:1px 4px}table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:6px 10px}img{max-width:100%%}blockquote{border-left:3px solid #ddd;margin:0;padding-left:14px;color:#555}</style>
</head><body>
`

func mdToHTML(src, title string) ([]byte, error) {
	var b bytes.Buffer
	fmt.Fprintf(&b, htmlHead, xmlEscape(title))
	if err := md.Convert([]byte(src), &b); err != nil {
		return nil, err
	}
	b.WriteString("</body></html>\n")
	return b.Bytes(), nil
}

func xmlEscape(s string) string {
	var b bytes.Buffer
	_ = xml.EscapeText(&b, []byte(s))
	return b.String()
}

func mdToText(src string) string {
	var out []string
	for _, l := range strings.Split(src, "\n") {
		t := strings.TrimRight(l, " ")
		tt := strings.TrimSpace(t)
		if strings.HasPrefix(tt, "|") && strings.Contains(tt, "---") {
			continue
		}
		if strings.HasPrefix(tt, "|") {
			t = strings.Join(strings.Fields(strings.ReplaceAll(strings.Trim(tt, "|"), "|", "\t")), " ")
		}
		t = strings.TrimLeft(t, "#> ")
		t = strings.NewReplacer("**", "", "__", "", "`", "", `\*`, "*", `\_`, "_", `\|`, "|").Replace(t)
		out = append(out, t)
	}
	return strings.TrimSpace(strings.Join(out, "\n")) + "\n"
}

func runText(from, to, in, out string, o Options) error {
	data, err := readIn(in)
	if err != nil {
		return err
	}
	src := string(bytes.TrimPrefix(data, []byte("\xEF\xBB\xBF")))
	title := strings.TrimSuffix(filepath.Base(out), filepath.Ext(out))
	var b []byte
	switch from + ">" + to {
	case "md>html":
		b, err = mdToHTML(src, title)
	case "md>txt":
		b = []byte(mdToText(src))
	case "html>md":
		m, _ := docmd.HTMLToMD(src)
		b = []byte(m)
	case "html>txt":
		m, _ := docmd.HTMLToMD(src)
		b = []byte(mdToText(m))
	case "txt>md":
		b = []byte(src)
	case "txt>html":
		var e bytes.Buffer
		fmt.Fprintf(&e, htmlHead, xmlEscape(title))
		e.WriteString("<pre style=\"white-space:pre-wrap;background:none\">")
		_ = xml.EscapeText(&e, []byte(src))
		e.WriteString("</pre></body></html>\n")
		b = e.Bytes()
	default:
		return fmt.Errorf("conversión no admitida: %s → %s", from, to)
	}
	if err != nil {
		return err
	}
	return os.WriteFile(out, b, 0o600)
}

// ── comprimidos ──

type arcEntry struct {
	name string
	data []byte
	mode os.FileMode
	mod  time.Time
}

const maxArchiveTotal = 2 << 30

func readArchive(from, in string) ([]arcEntry, error) {
	f, err := os.Open(in)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	var out []arcEntry
	total := int64(0)
	keep := func(name string, r io.Reader, mode os.FileMode, mod time.Time) error {
		name = filepath.ToSlash(filepath.Clean("/" + name))[1:] // sin rutas absolutas ni «..»
		if name == "" || name == "." {
			return nil
		}
		b, err := io.ReadAll(io.LimitReader(r, maxArchiveTotal-total+1))
		if err != nil {
			return err
		}
		total += int64(len(b))
		if total > maxArchiveTotal {
			return errors.New("el contenido descomprimido supera 2 GB")
		}
		out = append(out, arcEntry{name, b, mode, mod})
		return nil
	}
	switch from {
	case "zip":
		st, _ := f.Stat()
		zr, err := zip.NewReader(f, st.Size())
		if err != nil {
			return nil, errors.New("ZIP dañado")
		}
		for _, zf := range zr.File {
			if zf.FileInfo().IsDir() {
				continue
			}
			rc, err := zf.Open()
			if err != nil {
				return nil, err
			}
			err = keep(zf.Name, rc, zf.Mode(), zf.Modified)
			rc.Close()
			if err != nil {
				return nil, err
			}
		}
	case "tar", "tgz":
		var r io.Reader = f
		if from == "tgz" {
			gz, err := gzip.NewReader(f)
			if err != nil {
				return nil, errors.New("TAR.GZ dañado")
			}
			defer gz.Close()
			r = gz
		}
		tr := tar.NewReader(r)
		for {
			h, err := tr.Next()
			if err == io.EOF {
				break
			}
			if err != nil {
				return nil, errors.New("TAR dañado")
			}
			if h.Typeflag != tar.TypeReg {
				continue
			}
			if err := keep(h.Name, tr, os.FileMode(h.Mode), h.ModTime); err != nil {
				return nil, err
			}
		}
	default:
		return nil, fmt.Errorf("comprimido no admitido: %s", from)
	}
	return out, nil
}

func writeArchive(to, out string, es []arcEntry) error {
	f, err := os.OpenFile(out, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	defer f.Close()
	switch to {
	case "zip":
		zw := zip.NewWriter(f)
		for _, e := range es {
			h := &zip.FileHeader{Name: e.name, Method: zip.Deflate, Modified: e.mod}
			h.SetMode(e.mode | 0o600)
			w, err := zw.CreateHeader(h)
			if err != nil {
				return err
			}
			if _, err := w.Write(e.data); err != nil {
				return err
			}
		}
		return zw.Close()
	case "tar", "tgz":
		var w io.Writer = f
		var gz *gzip.Writer
		if to == "tgz" {
			gz = gzip.NewWriter(f)
			w = gz
		}
		tw := tar.NewWriter(w)
		for _, e := range es {
			if err := tw.WriteHeader(&tar.Header{Name: e.name, Mode: int64(e.mode.Perm() | 0o600), Size: int64(len(e.data)), ModTime: e.mod, Typeflag: tar.TypeReg}); err != nil {
				return err
			}
			if _, err := tw.Write(e.data); err != nil {
				return err
			}
		}
		if err := tw.Close(); err != nil {
			return err
		}
		if gz != nil {
			return gz.Close()
		}
		return nil
	}
	return fmt.Errorf("comprimido no admitido: %s", to)
}

func runArchive(from, to, in, out string, o Options) error {
	es, err := readArchive(from, in)
	if err != nil {
		return err
	}
	return writeArchive(to, out, es)
}

// Wrap comprime un archivo cualquiera en ZIP, GZ o TAR.GZ (con su nombre original).
func Wrap(to, in, origName, out string) error {
	data, err := readIn(in)
	if err != nil {
		return err
	}
	st, _ := os.Stat(in)
	mod := time.Now()
	if st != nil {
		mod = st.ModTime()
	}
	if to == "gz" {
		f, err := os.OpenFile(out, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
		if err != nil {
			return err
		}
		defer f.Close()
		gz := gzip.NewWriter(f)
		gz.Name, gz.ModTime = origName, mod
		if _, err := gz.Write(data); err != nil {
			return err
		}
		return gz.Close()
	}
	return writeArchive(to, out, []arcEntry{{name: origName, data: data, mode: 0o644, mod: mod}})
}

var _ = strconv.Itoa
