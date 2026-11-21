package label

// Rasterizador mínimo de PDF vectorial para escanear etiquetas: lee la primera página
// (MediaBox), descomprime los flujos de contenido (FlateDecode) e interpreta q/Q/cm, g/rg/k,
// re, m/l/c/h y f/f*/B/b. Rellena los trazados a la resolución pedida; el texto y las imágenes
// se ignoran porque no hacen falta para leer códigos de barras ni QR.

import (
	"bytes"
	"compress/zlib"
	"errors"
	"image"
	"io"
	"math"
	"regexp"
	"strconv"
)

var (
	reMediaBox = regexp.MustCompile(`/MediaBox\s*\[\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s*\]`)
	reStream   = regexp.MustCompile(`<<([^<>]*)>>\s*stream\r?\n`)
)

type mat [6]float64

func (a mat) mul(b mat) mat { // a·b (a se aplica primero)
	return mat{a[0]*b[0] + a[1]*b[2], a[0]*b[1] + a[1]*b[3], a[2]*b[0] + a[3]*b[2], a[2]*b[1] + a[3]*b[3], a[4]*b[0] + a[5]*b[2] + b[4], a[4]*b[1] + a[5]*b[3] + b[5]}
}
func (a mat) apply(x, y float64) (float64, float64) {
	return a[0]*x + a[2]*y + a[4], a[1]*x + a[3]*y + a[5]
}

// RasterizePDF dibuja la primera página a dpi puntos por pulgada (escala de grises).
func RasterizePDF(pdf []byte, dpi float64) (*image.Gray, error) {
	if !bytes.HasPrefix(pdf, []byte("%PDF-")) {
		return nil, errors.New("no es un PDF")
	}
	mb := reMediaBox.FindSubmatch(pdf)
	if mb == nil {
		return nil, errors.New("PDF sin MediaBox")
	}
	var box [4]float64
	for i := range box {
		box[i], _ = strconv.ParseFloat(string(mb[i+1]), 64)
	}
	pw, ph := box[2]-box[0], box[3]-box[1]
	if pw <= 0 || ph <= 0 || pw > 3000 || ph > 3000 {
		return nil, errors.New("tamaño de página no admitido")
	}
	s := dpi / 72
	W, H := int(math.Ceil(pw*s)), int(math.Ceil(ph*s))
	if W*H > 30_000_000 {
		return nil, errors.New("página demasiado grande")
	}
	img := image.NewGray(image.Rect(0, 0, W, H))
	for i := range img.Pix {
		img.Pix[i] = 255
	}
	// PDF (origen abajo-izquierda, puntos) → píxeles
	dev := mat{s, 0, 0, -s, -box[0] * s, box[3] * s}
	fills := 0
	for _, loc := range reStream.FindAllSubmatchIndex(pdf, -1) {
		dict := pdf[loc[2]:loc[3]]
		if bytes.Contains(dict, []byte("/Image")) || bytes.Contains(dict, []byte("/Font")) || bytes.Contains(dict, []byte("/XRef")) {
			continue
		}
		start := loc[1]
		end := bytes.Index(pdf[start:], []byte("endstream"))
		if end < 0 {
			continue
		}
		data := pdf[start : start+end]
		if bytes.Contains(dict, []byte("/FlateDecode")) {
			r, err := zlib.NewReader(bytes.NewReader(data))
			if err != nil {
				continue
			}
			data, err = io.ReadAll(io.LimitReader(r, 64<<20))
			if err != nil && len(data) == 0 {
				continue
			}
		}
		fills += runContent(data, dev, img)
	}
	if fills == 0 {
		return nil, errors.New("el PDF no contiene dibujo vectorial legible (¿lo generó OpencriptG?)")
	}
	return img, nil
}

type pt struct{ x, y float64 }

func runContent(c []byte, dev mat, img *image.Gray) int {
	ctm := mat{1, 0, 0, 1, 0, 0}
	var stack []mat
	var gray float64 // color de relleno (0 negro, 1 blanco)
	var gstack []float64
	var nums []float64
	var path [][]pt
	var cur []pt
	var lx, ly float64
	inText := false
	fills := 0
	flush := func() {
		if len(cur) > 0 {
			path = append(path, cur)
			cur = nil
		}
	}
	tr := func(x, y float64) pt { a, b := ctm.mul(dev).apply(x, y); return pt{a, b} }
	n := len(c)
	for i := 0; i < n; {
		ch := c[i]
		switch {
		case ch == ' ' || ch == '\n' || ch == '\r' || ch == '\t':
			i++
		case ch == '%':
			for i < n && c[i] != '\n' {
				i++
			}
		case ch == '(':
			depth := 0
			for i < n {
				if c[i] == '\\' {
					i += 2
					continue
				}
				if c[i] == '(' {
					depth++
				} else if c[i] == ')' {
					depth--
					if depth == 0 {
						i++
						break
					}
				}
				i++
			}
			nums = nums[:0]
		case ch == '[' || ch == ']' || ch == '<' || ch == '>' || ch == '/' || ch == '{' || ch == '}':
			i++
			for i < n && !isDelim(c[i]) {
				i++
			}
			nums = nums[:0]
		case (ch >= '0' && ch <= '9') || ch == '-' || ch == '+' || ch == '.':
			j := i + 1
			for j < n && ((c[j] >= '0' && c[j] <= '9') || c[j] == '.') {
				j++
			}
			v, _ := strconv.ParseFloat(string(c[i:j]), 64)
			nums = append(nums, v)
			i = j
		default:
			j := i
			for j < n && !isDelim(c[j]) {
				j++
			}
			if j == i {
				j++
			}
			op := string(c[i:j])
			i = j
			if inText {
				if op == "ET" {
					inText = false
				}
				nums = nums[:0]
				continue
			}
			arg := func(k int) float64 {
				if len(nums) >= k {
					return nums[len(nums)-k]
				}
				return 0
			}
			switch op {
			case "BT":
				inText = true
			case "q":
				stack = append(stack, ctm)
				gstack = append(gstack, gray)
			case "Q":
				if len(stack) > 0 {
					ctm, stack = stack[len(stack)-1], stack[:len(stack)-1]
					gray, gstack = gstack[len(gstack)-1], gstack[:len(gstack)-1]
				}
			case "cm":
				if len(nums) >= 6 {
					m := mat{arg(6), arg(5), arg(4), arg(3), arg(2), arg(1)}
					ctm = m.mul(ctm)
				}
			case "g":
				gray = arg(1)
			case "rg":
				gray = 0.299*arg(3) + 0.587*arg(2) + 0.114*arg(1)
			case "k":
				gray = (1 - arg(1)) * (1 - math.Min(1, 0.299*arg(4)+0.587*arg(3)+0.114*arg(2)))
			case "re":
				flush()
				x, y, w, h := arg(4), arg(3), arg(2), arg(1)
				path = append(path, []pt{tr(x, y), tr(x+w, y), tr(x+w, y+h), tr(x, y+h)})
			case "m":
				flush()
				lx, ly = arg(2), arg(1)
				cur = []pt{tr(lx, ly)}
			case "l":
				lx, ly = arg(2), arg(1)
				cur = append(cur, tr(lx, ly))
			case "c":
				x1, y1, x2, y2, x3, y3 := arg(6), arg(5), arg(4), arg(3), arg(2), arg(1)
				for k := 1; k <= 12; k++ {
					t := float64(k) / 12
					u := 1 - t
					x := u*u*u*lx + 3*u*u*t*x1 + 3*u*t*t*x2 + t*t*t*x3
					y := u*u*u*ly + 3*u*u*t*y1 + 3*u*t*t*y2 + t*t*t*y3
					cur = append(cur, tr(x, y))
				}
				lx, ly = x3, y3
			case "h":
				flush()
			case "f", "F", "f*", "B", "B*", "b", "b*":
				flush()
				fillPath(img, path, uint8(math.Round(math.Max(0, math.Min(1, gray))*255)))
				fills += len(path)
				path = nil
			case "S", "s", "n":
				cur, path = nil, nil
			}
			nums = nums[:0]
		}
	}
	return fills
}

func isDelim(b byte) bool {
	switch b {
	case ' ', '\n', '\r', '\t', '(', ')', '[', ']', '<', '>', '/', '{', '}', '%':
		return true
	}
	return false
}

// fillPath rellena los subtrazados con la regla par-impar, muestreando el centro de cada píxel.
func fillPath(img *image.Gray, path [][]pt, v uint8) {
	if len(path) == 0 {
		return
	}
	minY, maxY := math.Inf(1), math.Inf(-1)
	for _, p := range path {
		for _, q := range p {
			minY, maxY = math.Min(minY, q.y), math.Max(maxY, q.y)
		}
	}
	b := img.Bounds()
	y0, y1 := max(0, int(math.Floor(minY))), min(b.Dy()-1, int(math.Ceil(maxY)))
	var xs []float64
	for y := y0; y <= y1; y++ {
		cy := float64(y) + 0.5
		xs = xs[:0]
		for _, p := range path {
			for i := range p {
				a, c := p[i], p[(i+1)%len(p)]
				if (a.y <= cy) != (c.y <= cy) {
					xs = append(xs, a.x+(cy-a.y)*(c.x-a.x)/(c.y-a.y))
				}
			}
		}
		if len(xs) < 2 {
			continue
		}
		sortFloats(xs)
		for k := 0; k+1 < len(xs); k += 2 {
			xa, xb := max(0, int(math.Round(xs[k]))), min(b.Dx(), int(math.Round(xs[k+1])))
			row := img.Pix[y*img.Stride:]
			for x := xa; x < xb; x++ {
				row[x] = v
			}
		}
	}
}

func sortFloats(a []float64) {
	for i := 1; i < len(a); i++ {
		for j := i; j > 0 && a[j] < a[j-1]; j-- {
			a[j], a[j-1] = a[j-1], a[j]
		}
	}
}
