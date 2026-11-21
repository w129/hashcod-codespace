package label

import (
	"bytes"
	"compress/zlib"
	"encoding/base64"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"math"
	"strings"
	"unicode"

	"opencriptg.local/desktop/internal/qr"
)

// Unidades: la etiqueta mide 1000 × 1500 (4 × 6 pulgadas; 1 unidad = 0,1016 mm).
const (
	Wd, Ht   = 1000.0, 1500.0
	unitMM   = 101.6 / 1000
	minModMM = 0.19
)

type font int

const (
	fH font = iota
	fHB
	fC
)

type op struct {
	kind       byte // r rect, l line, t text, c circle, p polygon, i image
	x, y, w, h float64
	sw         float64
	fill       bool
	white      bool
	size       float64
	f          font
	anchor     byte // s, m, e
	s          string
	pts        [][2]float64
}

// Doc es la etiqueta maquetada.
type Doc struct {
	ops  []op
	logo []byte // PNG reducido
	Info Info
}

// Info resume la legibilidad de los códigos impresos.
type Info struct {
	TrackModules int     `json:"trackModules"`
	TrackModMM   float64 `json:"trackModMM"`
	KeyModules   int     `json:"keyModules"`
	KeyModMM     float64 `json:"keyModMM"`
	QRVersion    int     `json:"qrVersion"`
	QRModMM      float64 `json:"qrModMM"`
	QRChars      int     `json:"qrChars"`
	Big4         string  `json:"big4"`
}

// ── métricas (Helvetica / Helvetica-Bold / Courier, AFM estándar; ASCII 32–126) ──

var wH = []int{278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
	1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
	333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584}
var wHB = []int{278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
	975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
	333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584}

var fold = strings.NewReplacer("á", "a", "é", "e", "í", "i", "ó", "o", "ú", "u", "ü", "u", "ñ", "n", "Á", "A", "É", "E", "Í", "I", "Ó", "O", "Ú", "U", "Ü", "U", "Ñ", "N", "à", "a", "è", "e", "ò", "o", "ç", "c")

func textW(s string, f font, size float64) float64 {
	if f == fC {
		return float64(len([]rune(s))) * 0.6 * size
	}
	t := wH
	if f == fHB {
		t = wHB
	}
	n := 0
	for _, r := range fold.Replace(s) {
		if r >= 32 && r <= 126 {
			n += t[r-32]
		} else {
			n += 556
		}
	}
	return float64(n) * size / 1000
}

// fit reduce el tamaño hasta que el texto quepa en maxW.
func fit(s string, f font, size, maxW, minSize float64) float64 {
	for size > minSize && textW(s, f, size) > maxW {
		size -= 1
	}
	return size
}

func wrap(s string, f font, size, maxW float64, maxLines int) []string {
	var lines []string
	for _, para := range strings.Split(s, "\n") {
		cur := ""
		for _, w := range strings.Fields(para) {
			try := strings.TrimSpace(cur + " " + w)
			if textW(try, f, size) <= maxW || cur == "" {
				cur = try
				continue
			}
			lines = append(lines, cur)
			cur = w
		}
		if cur != "" {
			lines = append(lines, cur)
		}
	}
	if len(lines) > maxLines {
		lines = lines[:maxLines]
		last := lines[maxLines-1]
		for textW(last+"…", f, size) > maxW && len(last) > 1 {
			last = string([]rune(last)[:len([]rune(last))-1])
		}
		lines[maxLines-1] = last + "…"
	}
	return lines
}

func (d *Doc) rect(x, y, w, h, sw float64, fill bool) {
	d.ops = append(d.ops, op{kind: 'r', x: x, y: y, w: w, h: h, sw: sw, fill: fill})
}
func (d *Doc) line(x1, y1, x2, y2, sw float64) {
	d.ops = append(d.ops, op{kind: 'l', x: x1, y: y1, w: x2, h: y2, sw: sw})
}
func (d *Doc) text(x, y, size float64, f font, anchor byte, s string) {
	if s == "" {
		return
	}
	d.ops = append(d.ops, op{kind: 't', x: x, y: y, size: size, f: f, anchor: anchor, s: s})
}

// barcode dibuja un Code 128 centrado en [x0,x1] con zonas de silencio de 10 módulos.
func (d *Doc) barcode(text string, x0, x1, y0, y1 float64) (int, float64, error) {
	_, w, err := Encode128(text)
	if err != nil {
		return 0, 0, err
	}
	n := Modules(w)
	mw := math.Min((x1-x0)/float64(n+20), 0.5/unitMM)
	if mw*unitMM < minModMM {
		return n, mw * unitMM, fmt.Errorf("«%s» es demasiado largo para un código de barras legible (%d módulos de %.2f mm; mínimo %.2f mm): elige un tipo de código más corto", clipRunes(text, 18), n, mw*unitMM, minModMM)
	}
	x := (x0+x1)/2 - float64(n)*mw/2
	for i, v := range w {
		if i%2 == 0 {
			d.rect(x, y0, float64(v)*mw, y1-y0, 0, true)
		}
		x += float64(v) * mw
	}
	return n, mw * unitMM, nil
}

func clipRunes(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n]) + "…"
}

// Big4 son los 4 primeros caracteres de la private key.
func Big4(key string) string {
	r := []rune(key)
	if len(r) > 4 {
		r = r[:4]
	}
	return string(r)
}

// Build maqueta la etiqueta firmada.
func Build(s *Signed, logoPNG []byte) (*Doc, error) {
	l := &s.Label
	d := &Doc{}
	if lg, err := shrinkPNG(logoPNG, 220); err == nil {
		d.logo = lg
	}
	d.rect(0, 0, Wd, Ht, 0, false) // fondo (se pinta blanco en la salida)
	// fila 1: referencia y fecha
	d.text(36, 62, fit("Ref No: "+l.Ref, fH, 30, 560, 18), fH, 's', "Ref No: "+l.Ref)
	d.text(964, 62, 30, fH, 'e', "Ship Date: "+l.Date)
	d.line(20, 80, 980, 80, 4)
	// fila 2: logo + código de seguimiento
	if d.logo != nil {
		d.ops = append(d.ops, op{kind: 'i', x: 34, y: 100, w: 100, h: 97.6})
	}
	d.text(142, 160, 36, fHB, 's', "OpencriptG")
	d.text(340, 206, 26, fH, 'e', "by Hashcod")
	d.line(360, 96, 360, 254, 4)
	tm, tmm, err := d.barcode(l.Tracking, 372, 978, 100, 214)
	if err != nil {
		return nil, fmt.Errorf("código de seguimiento: %w", err)
	}
	d.text(675, 252, fit(l.Tracking, fC, 30, 590, 14), fC, 'm', l.Tracking)
	d.line(20, 270, 980, 270, 4)
	// fila 3: numeraje + private key
	d.text(40, 338, fit(l.Number, fHB, 58, 920, 24), fHB, 's', l.Number)
	d.text(40, 396, fit(l.PrivateKey, fC, 30, 920, 14), fC, 's', l.PrivateKey)
	d.line(20, 420, 980, 420, 4)
	// fila 4: bloque (cubo isométrico vectorial) + DNI y tamaño de archivo centrados + QR
	poly := func(fill, white bool, sw float64, pts ...[2]float64) {
		d.ops = append(d.ops, op{kind: 'p', fill: fill, white: white, sw: sw, pts: pts})
	}
	cx, cy, e := 116.0, 590.0, 62.0 // centro y arista
	hx, hy := e*0.866, e*0.5
	top, lp, rp, c := [2]float64{cx, cy - e}, [2]float64{cx - hx, cy - e + hy}, [2]float64{cx + hx, cy - e + hy}, [2]float64{cx, cy - e + 2*hy}
	bl, br, bc := [2]float64{lp[0], lp[1] + e}, [2]float64{rp[0], rp[1] + e}, [2]float64{c[0], c[1] + e}
	poly(true, true, 4, top, rp, c, lp) // cara superior
	poly(true, false, 4, lp, c, bc, bl) // cara izquierda (sombra)
	poly(true, true, 4, c, rp, br, bc)  // cara derecha
	for i := 1; i <= 3; i++ {           // trama de la cara derecha
		t := float64(i) / 4
		d.line(c[0]+(rp[0]-c[0])*t, c[1]+(rp[1]-c[1])*t, bc[0]+(br[0]-bc[0])*t, bc[1]+(br[1]-bc[1])*t, 3)
	}
	// ficha del activo: etiqueta pequeña sobre el valor, dos filas separadas por una línea fina
	var extra [][2]string
	if v := l.DNI; v != "" {
		extra = append(extra, [2]string{"DNI", v})
	}
	if v := l.FileSize; v != "" {
		extra = append(extra, [2]string{"FILE SIZE", v})
	}
	const tx, tw = 222.0, 466.0
	if len(extra) > 0 {
		d.line(196, 500, 196, 680, 2)
	}
	rowY := []float64{574}
	if len(extra) == 2 {
		rowY = []float64{526, 628}
		d.line(tx, 600, tx+tw, 600, 2)
	}
	for i, ex := range extra {
		d.text(tx, rowY[i], 25, fHB, 's', ex[0])
		d.text(tx, rowY[i]+46, fit(ex[1], fH, 44, tw, 18), fH, 's', ex[1])
	}
	d.line(712, 432, 712, 748, 4)
	qtext, err := s.QRText()
	if err != nil {
		return nil, err
	}
	code, err := qr.EncodeAlnum(qtext, qr.M, 1)
	if err != nil {
		return nil, err
	}
	// zona útil entre la línea divisoria, el borde y el texto inferior, con 4 módulos de silencio por lado
	const zx0, zx1, zy0, zy1 = 716.0, 976.0, 424.0, 704.0
	qm := math.Min(zx1-zx0, zy1-zy0) / float64(code.Size+8)
	qx, qy := (zx0+zx1)/2-float64(code.Size)*qm/2, (zy0+zy1)/2-float64(code.Size)*qm/2
	for yy, row := range code.Modules {
		for xx := 0; xx < len(row); {
			if !row[xx] {
				xx++
				continue
			}
			st := xx
			for xx < len(row) && row[xx] {
				xx++
			}
			d.rect(qx+float64(st)*qm, qy+float64(yy)*qm, float64(xx-st)*qm, qm, 0, true)
		}
	}
	d.text(850, 732, fit(l.QRCaption, fH, 27, 250, 14), fH, 'm', l.QRCaption)
	d.line(20, 760, 980, 760, 4)
	// fila 5: ruta y ciudad
	d.text(210, 846, fit(l.Route, fHB, 74, 350, 22), fHB, 'm', l.Route)
	d.line(400, 760, 400, 880, 4)
	d.text(690, 842, fit(l.City, fHB, 62, 550, 20), fHB, 'm', l.City)
	d.line(20, 880, 980, 880, 4)
	// fila 6: nota
	d.text(50, 944, fit(l.Note, fH, 34, 900, 16), fH, 's', l.Note)
	d.line(20, 980, 980, 980, 4)
	// fila 7: tabla
	cols := []float64{20, 400, 620, 800, 980}
	heads := []string{"Strength", "Score", "Bits", "GC"}
	vals := []string{l.Category, l.Pcs, l.Qty, l.GW}
	for i := 0; i < 4; i++ {
		d.text(cols[i]+16, 1028, 30, fHB, 's', heads[i])
		d.text((cols[i]+cols[i+1])/2, 1104, fit(vals[i], fH, 36, cols[i+1]-cols[i]-24, 16), fH, 'm', vals[i])
		if i > 0 {
			d.line(cols[i], 980, cols[i], 1130, 4)
		}
	}
	d.line(20, 1050, 980, 1050, 4)
	d.line(20, 1130, 980, 1130, 4)
	// fila 8: private key en barras + ST + 4 primeros caracteres
	km, kmm, err := d.barcode(l.PrivateKey, 28, 706, 1158, 1318)
	if err != nil {
		return nil, fmt.Errorf("private key: %w", err)
	}
	d.text(367, 1362, fit(l.PrivateKey, fC, 30, 660, 14), fC, 'm', l.PrivateKey)
	d.rect(804, 1146, 164, 80, 4, false)
	d.text(886, 1204, fit(l.ST, fHB, 52, 150, 20), fHB, 'm', l.ST)
	b4 := Big4(l.PrivateKey)
	d.text(966, 1388, fit(b4, fHB, 118, 250, 40), fHB, 'e', b4)
	d.text(40, 1452, 31, fH, 's', "Website:"+Website)
	d.text(966, 1452, fit("Call: "+l.Call, fH, 30, 360, 16), fH, 'e', "Call: "+l.Call)
	d.rect(20, 20, 960, 1460, 5, false)
	d.Info = Info{TrackModules: tm, TrackModMM: round2(tmm), KeyModules: km, KeyModMM: round2(kmm), QRVersion: code.Version, QRModMM: round2(qm * unitMM), QRChars: len(qtext), Big4: b4}
	return d, nil
}

func round2(x float64) float64 { return math.Round(x*100) / 100 }

func shrinkPNG(b []byte, maxW int) ([]byte, error) {
	src, err := png.Decode(bytes.NewReader(b))
	if err != nil {
		return nil, err
	}
	sb := src.Bounds()
	w := min(maxW, sb.Dx())
	h := sb.Dy() * w / sb.Dx()
	dst := image.NewNRGBA(image.Rect(0, 0, w, h))
	fx, fy := float64(sb.Dx())/float64(w), float64(sb.Dy())/float64(h)
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			var r, g, bl, a, n float64
			for yy := int(float64(y) * fy); yy < int(float64(y+1)*fy); yy++ {
				for xx := int(float64(x) * fx); xx < int(float64(x+1)*fx); xx++ {
					c := color.NRGBAModel.Convert(src.At(sb.Min.X+xx, sb.Min.Y+yy)).(color.NRGBA)
					al := float64(c.A)
					r += float64(c.R) * al
					g += float64(c.G) * al
					bl += float64(c.B) * al
					a += al
					n++
				}
			}
			if a > 0 {
				dst.SetNRGBA(x, y, color.NRGBA{uint8(r / a), uint8(g / a), uint8(bl / a), uint8(a / n)})
			}
		}
	}
	// marca clara (blanca sobre transparente): se invierte para imprimir en negro sobre la etiqueta blanca
	var lum, wsum float64
	for i := 0; i < len(dst.Pix); i += 4 {
		a := float64(dst.Pix[i+3])
		lum += a * (0.299*float64(dst.Pix[i]) + 0.587*float64(dst.Pix[i+1]) + 0.114*float64(dst.Pix[i+2]))
		wsum += a
	}
	if wsum > 0 && lum/wsum > 170 {
		for i := 0; i < len(dst.Pix); i += 4 {
			l := 0.299*float64(dst.Pix[i]) + 0.587*float64(dst.Pix[i+1]) + 0.114*float64(dst.Pix[i+2])
			v := uint8(math.Max(0, math.Min(255, (255-l)*0.9)))
			dst.Pix[i], dst.Pix[i+1], dst.Pix[i+2] = v, v, v
		}
	}
	var out bytes.Buffer
	err = png.Encode(&out, dst)
	return out.Bytes(), err
}

// ── SVG ──

func esc(s string) string {
	return strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;").Replace(s)
}

func n2(v float64) string {
	s := fmt.Sprintf("%.2f", v)
	s = strings.TrimRight(strings.TrimRight(s, "0"), ".")
	if s == "-0" {
		return "0"
	}
	return s
}

// SVG devuelve la etiqueta en SVG (4 × 6 in).
func (d *Doc) SVG() string {
	var b strings.Builder
	b.WriteString(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1500" width="4in" height="6in" shape-rendering="crispEdges">`)
	b.WriteString(`<rect width="1000" height="1500" fill="#fff"/>`)
	fam := map[font]string{fH: `font-family="Helvetica, Arial, sans-serif"`, fHB: `font-family="Helvetica, Arial, sans-serif" font-weight="700"`, fC: `font-family="'Courier New', Courier, monospace" font-weight="700"`}
	for i, o := range d.ops {
		if i == 0 {
			continue
		}
		switch o.kind {
		case 'r':
			if o.fill {
				fmt.Fprintf(&b, `<rect x="%s" y="%s" width="%s" height="%s" fill="#000"/>`, n2(o.x), n2(o.y), n2(o.w), n2(o.h))
			} else {
				fmt.Fprintf(&b, `<rect x="%s" y="%s" width="%s" height="%s" fill="none" stroke="#000" stroke-width="%s"/>`, n2(o.x), n2(o.y), n2(o.w), n2(o.h), n2(o.sw))
			}
		case 'l':
			fmt.Fprintf(&b, `<line x1="%s" y1="%s" x2="%s" y2="%s" stroke="#000" stroke-width="%s"/>`, n2(o.x), n2(o.y), n2(o.w), n2(o.h), n2(o.sw))
		case 'c':
			fmt.Fprintf(&b, `<circle cx="%s" cy="%s" r="%s" fill="#000"/>`, n2(o.x), n2(o.y), n2(o.w))
		case 'p':
			var pts []string
			for _, p := range o.pts {
				pts = append(pts, n2(p[0])+","+n2(p[1]))
			}
			fill := "#000"
			if o.white {
				fill = "#fff"
			}
			if !o.fill {
				fill = "none"
			}
			st := ""
			if o.sw > 0 {
				st = fmt.Sprintf(` stroke="#000" stroke-width="%s" stroke-linejoin="round"`, n2(o.sw))
			}
			fmt.Fprintf(&b, `<polygon points="%s" fill="%s"%s/>`, strings.Join(pts, " "), fill, st)
		case 'i':
			fmt.Fprintf(&b, `<image x="%s" y="%s" width="%s" height="%s" href="data:image/png;base64,%s"/>`, n2(o.x), n2(o.y), n2(o.w), n2(o.h), base64.StdEncoding.EncodeToString(d.logo))
		case 't':
			anc := map[byte]string{'s': "start", 'm': "middle", 'e': "end"}[o.anchor]
			fill := "#000"
			if o.white {
				fill = "#fff"
			}
			fmt.Fprintf(&b, `<text x="%s" y="%s" font-size="%s" %s text-anchor="%s" fill="%s" shape-rendering="auto" xml:space="preserve">%s</text>`, n2(o.x), n2(o.y), n2(o.size), fam[o.f], anc, fill, esc(o.s))
		}
	}
	b.WriteString(`</svg>`)
	return b.String()
}

// ── PDF ──

func winAnsi(s string) string {
	special := map[rune]byte{'€': 0x80, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97}
	var b []byte
	for _, r := range s {
		switch {
		case r < 128 && unicode.IsPrint(r):
			b = append(b, byte(r))
		case r >= 160 && r <= 255:
			b = append(b, byte(r))
		case special[r] != 0:
			b = append(b, special[r])
		default:
			b = append(b, '?')
		}
	}
	var o strings.Builder
	for _, c := range b {
		switch c {
		case '(', ')', '\\':
			o.WriteByte('\\')
			o.WriteByte(c)
		default:
			if c >= 128 {
				fmt.Fprintf(&o, "\\%03o", c)
			} else {
				o.WriteByte(c)
			}
		}
	}
	return o.String()
}

// PDF devuelve la etiqueta como PDF vectorial de 4 × 6 in (fuentes estándar, sin incrustar).
func (d *Doc) PDF() []byte {
	var c strings.Builder
	c.WriteString("q 0.288 0 0 -0.288 0 432 cm 1 g 0 0 1000 1500 re f 0 g 0 G\n")
	fname := map[font]string{fH: "/F1", fHB: "/F2", fC: "/F3"}
	for i, o := range d.ops {
		if i == 0 {
			continue
		}
		switch o.kind {
		case 'r':
			if o.fill {
				fmt.Fprintf(&c, "%s %s %s %s re f\n", n2(o.x), n2(o.y), n2(o.w), n2(o.h))
			} else {
				fmt.Fprintf(&c, "%s w %s %s %s %s re S\n", n2(o.sw), n2(o.x), n2(o.y), n2(o.w), n2(o.h))
			}
		case 'l':
			fmt.Fprintf(&c, "%s w %s %s m %s %s l S\n", n2(o.sw), n2(o.x), n2(o.y), n2(o.w), n2(o.h))
		case 'c':
			k := 0.5523 * o.w
			x, y, r := o.x, o.y, o.w
			fmt.Fprintf(&c, "%s %s m %s %s %s %s %s %s c %s %s %s %s %s %s c %s %s %s %s %s %s c %s %s %s %s %s %s c f\n",
				n2(x+r), n2(y), n2(x+r), n2(y+k), n2(x+k), n2(y+r), n2(x), n2(y+r), n2(x-k), n2(y+r), n2(x-r), n2(y+k), n2(x-r), n2(y),
				n2(x-r), n2(y-k), n2(x-k), n2(y-r), n2(x), n2(y-r), n2(x+k), n2(y-r), n2(x+r), n2(y-k), n2(x+r), n2(y))
		case 'p':
			if o.white {
				c.WriteString("1 g ")
			}
			if o.sw > 0 {
				fmt.Fprintf(&c, "%s w 1 j ", n2(o.sw))
			}
			for j, p := range o.pts {
				fmt.Fprintf(&c, "%s %s %s ", n2(p[0]), n2(p[1]), map[bool]string{true: "m", false: "l"}[j == 0])
			}
			opr := "f"
			switch {
			case o.fill && o.sw > 0:
				opr = "B"
			case !o.fill:
				opr = "S"
			}
			g := "0 g"
			if o.white {
				g = "1 g"
			}
			c.WriteString("h " + opr + " 0 g\n")
			_ = g
		case 'i':
			fmt.Fprintf(&c, "q %s 0 0 %s %s %s cm /Im1 Do Q\n", n2(o.w), n2(-o.h), n2(o.x), n2(o.y+o.h))
		case 't':
			x := o.x
			tw := textW(o.s, o.f, o.size)
			if o.anchor == 'm' {
				x -= tw / 2
			} else if o.anchor == 'e' {
				x -= tw
			}
			g := "0 g"
			if o.white {
				g = "1 g"
			}
			fmt.Fprintf(&c, "%s BT %s %s Tf 1 0 0 -1 %s %s Tm (%s) Tj ET 0 g\n", g, fname[o.f], n2(o.size), n2(x), n2(o.y), winAnsi(o.s))
		}
	}
	c.WriteString("Q\n")
	content := zl([]byte(c.String()))
	var objs []string
	objs = append(objs, "<< /Type /Catalog /Pages 2 0 R >>")
	objs = append(objs, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>")
	res := "/Font << /F1 5 0 R /F2 6 0 R /F3 7 0 R >>"
	var imgObjs []string
	if d.logo != nil {
		if rgb, alpha, w, h, ok := pngRGBA(d.logo); ok {
			res += " /XObject << /Im1 8 0 R >>"
			imgObjs = append(imgObjs, fmt.Sprintf("<< /Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /SMask 9 0 R /Length %d >>\nstream\n%s\nendstream", w, h, len(zl(rgb)), zl(rgb)))
			imgObjs = append(imgObjs, fmt.Sprintf("<< /Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length %d >>\nstream\n%s\nendstream", w, h, len(zl(alpha)), zl(alpha)))
		}
	}
	objs = append(objs, fmt.Sprintf("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 288 432] /Resources << %s >> /Contents 4 0 R >>", res))
	objs = append(objs, fmt.Sprintf("<< /Length %d /Filter /FlateDecode >>\nstream\n%s\nendstream", len(content), content))
	for _, f := range []string{"Helvetica", "Helvetica-Bold", "Courier-Bold"} {
		objs = append(objs, "<< /Type /Font /Subtype /Type1 /BaseFont /"+f+" /Encoding /WinAnsiEncoding >>")
	}
	objs = append(objs, imgObjs...)
	var b bytes.Buffer
	b.WriteString("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
	off := make([]int, len(objs))
	for i, o := range objs {
		off[i] = b.Len()
		fmt.Fprintf(&b, "%d 0 obj\n%s\nendobj\n", i+1, o)
	}
	x := b.Len()
	fmt.Fprintf(&b, "xref\n0 %d\n0000000000 65535 f \n", len(objs)+1)
	for _, o := range off {
		fmt.Fprintf(&b, "%010d 00000 n \n", o)
	}
	fmt.Fprintf(&b, "trailer\n<< /Size %d /Root 1 0 R /Info << /Producer (OpencriptG Desktop) /Title (Etiqueta) >> >>\nstartxref\n%d\n%%%%EOF\n", len(objs)+1, x)
	return b.Bytes()
}

func zl(b []byte) string {
	var z bytes.Buffer
	w, _ := zlib.NewWriterLevel(&z, zlib.BestCompression)
	_, _ = w.Write(b)
	_ = w.Close()
	return z.String()
}

func pngRGBA(b []byte) (rgb, alpha []byte, w, h int, ok bool) {
	img, err := png.Decode(bytes.NewReader(b))
	if err != nil {
		return nil, nil, 0, 0, false
	}
	bd := img.Bounds()
	w, h = bd.Dx(), bd.Dy()
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			c := color.NRGBAModel.Convert(img.At(bd.Min.X+x, bd.Min.Y+y)).(color.NRGBA)
			rgb = append(rgb, c.R, c.G, c.B)
			alpha = append(alpha, c.A)
		}
	}
	return rgb, alpha, w, h, true
}
