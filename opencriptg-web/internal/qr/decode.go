package qr

// Decodificador QR propio (sin dependencias): binarización, patrones localizadores 1:1:3:1:1,
// patrón de alineación, homografía de 4 puntos, muestreo, información de formato con distancia
// de Hamming, lectura en zigzag, desentrelazado, Reed–Solomon (Berlekamp–Massey + Chien + Forney)
// y segmentos numérico, alfanumérico, byte y ECI. Sigue la estructura de ZXing (Apache-2.0) sin copiar código.

import (
	"errors"
	"image"
	"math"
	"sort"
	"strings"
	"unicode/utf8"
)

// Bits es una imagen binarizada (true = oscuro).
type Bits struct {
	W, H int
	B    []bool
}

func (m *Bits) At(x, y int) bool {
	if x < 0 || y < 0 || x >= m.W || y >= m.H {
		return false
	}
	return m.B[y*m.W+x]
}

// Gray convierte una imagen a luminancia de 8 bits.
func Gray(img image.Image) (w, h int, g []uint8) {
	b := img.Bounds()
	w, h = b.Dx(), b.Dy()
	g = make([]uint8, w*h)
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			r, gg, bb, a := img.At(b.Min.X+x, b.Min.Y+y).RGBA()
			// fondo blanco bajo la transparencia
			l := (299*r + 587*gg + 114*bb) / 1000
			l = (l*a + 0xffff*(0xffff-a)) / 0xffff
			g[y*w+x] = uint8(l >> 8)
		}
	}
	return
}

// Otsu devuelve el umbral global.
func Otsu(g []uint8) int {
	var hist [256]int
	for _, v := range g {
		hist[v]++
	}
	total := len(g)
	var sum float64
	for i, c := range hist {
		sum += float64(i * c)
	}
	var sumB, wB float64
	best, th := -1.0, 128
	for t := 0; t < 256; t++ {
		wB += float64(hist[t])
		if wB == 0 {
			continue
		}
		wF := float64(total) - wB
		if wF == 0 {
			break
		}
		sumB += float64(t * hist[t])
		mB, mF := sumB/wB, (sum-sumB)/wF
		if v := wB * wF * (mB - mF) * (mB - mF); v > best {
			best, th = v, t
		}
	}
	return th
}

// Binarize produce dos versiones: umbral global (Otsu) y umbral local (media en ventana).
func Binarize(w, h int, g []uint8) []*Bits {
	th := Otsu(g)
	gl := &Bits{W: w, H: h, B: make([]bool, w*h)}
	for i, v := range g {
		gl.B[i] = int(v) <= th
	}
	// integral
	in := make([]int64, (w+1)*(h+1))
	for y := 0; y < h; y++ {
		var row int64
		for x := 0; x < w; x++ {
			row += int64(g[y*w+x])
			in[(y+1)*(w+1)+x+1] = in[y*(w+1)+x+1] + row
		}
	}
	r := max(8, min(w, h)/10)
	ad := &Bits{W: w, H: h, B: make([]bool, w*h)}
	for y := 0; y < h; y++ {
		y0, y1 := max(0, y-r), min(h, y+r+1)
		for x := 0; x < w; x++ {
			x0, x1 := max(0, x-r), min(w, x+r+1)
			s := in[y1*(w+1)+x1] - in[y0*(w+1)+x1] - in[y1*(w+1)+x0] + in[y0*(w+1)+x0]
			mean := float64(s) / float64((y1-y0)*(x1-x0))
			ad.B[y*w+x] = float64(g[y*w+x]) < mean*0.88 && int(g[y*w+x]) < 200
		}
	}
	return []*Bits{ad, gl}
}

type fpt struct{ x, y float64 }

type finder struct {
	x, y, ms float64
	n        int
}

func dist(a, b fpt) float64 { return math.Hypot(a.x-b.x, a.y-b.y) }

// ratio 1:1:3:1:1
func finderRatio(r [5]int) (float64, bool) {
	t := 0
	for _, v := range r {
		if v == 0 {
			return 0, false
		}
		t += v
	}
	if t < 7 {
		return 0, false
	}
	m := float64(t) / 7
	v := m / 2
	ok := math.Abs(m-float64(r[0])) < v && math.Abs(m-float64(r[1])) < v && math.Abs(3*m-float64(r[2])) < 3*v &&
		math.Abs(m-float64(r[3])) < v && math.Abs(m-float64(r[4])) < v
	return m, ok
}

// crossCheck recorre una línea (dx,dy) desde el centro y devuelve los 5 tramos y el centro refinado.
func crossCheck(b *Bits, cx, cy float64, dx, dy int, maxCount int) (center float64, total int, ok bool) {
	x, y := int(cx), int(cy)
	var r [5]int
	// hacia atrás
	i := 0
	for b.At(x-i*dx, y-i*dy) && i <= maxCount {
		r[2]++
		i++
	}
	if !b.At(x-i*dx, y-i*dy) && r[2] == 0 {
		return 0, 0, false
	}
	for !b.At(x-i*dx, y-i*dy) && inside(b, x-i*dx, y-i*dy) && r[1] <= maxCount {
		r[1]++
		i++
	}
	for b.At(x-i*dx, y-i*dy) && r[0] <= maxCount {
		r[0]++
		i++
	}
	back := i
	i = 1
	for b.At(x+i*dx, y+i*dy) && i <= maxCount {
		r[2]++
		i++
	}
	for !b.At(x+i*dx, y+i*dy) && inside(b, x+i*dx, y+i*dy) && r[3] <= maxCount {
		r[3]++
		i++
	}
	for b.At(x+i*dx, y+i*dy) && r[4] <= maxCount {
		r[4]++
		i++
	}
	if _, good := finderRatio(r); !good {
		return 0, 0, false
	}
	t := r[0] + r[1] + r[2] + r[3] + r[4]
	// centro a lo largo de la línea: desde el borde posterior
	start := -(back - 1)
	c := float64(start+r[0]+r[1]) + float64(r[2])/2
	return c, t, true
}

func inside(b *Bits, x, y int) bool { return x >= 0 && y >= 0 && x < b.W && y < b.H }

func findFinders(b *Bits) []finder {
	var cands []finder
	step := 1
	if b.H > 900 {
		step = 2
	}
	for y := 0; y < b.H; y += step {
		// tramos de la fila
		var runs []int
		var starts []int
		cur := b.At(0, y)
		n := 0
		for x := 0; x <= b.W; x++ {
			v := x < b.W && b.At(x, y)
			if x == b.W || v != cur {
				runs = append(runs, n)
				starts = append(starts, x-n)
				cur, n = v, 0
			}
			n++
		}
		first := b.At(0, y)
		for i := 0; i+4 < len(runs); i++ {
			dark := (i%2 == 0) == first
			if !dark {
				continue
			}
			var r [5]int
			copy(r[:], runs[i:i+5])
			m, ok := finderRatio(r)
			if !ok {
				continue
			}
			cx := float64(starts[i+2]) + float64(runs[i+2])/2
			tot := r[0] + r[1] + r[2] + r[3] + r[4]
			cyOff, vt, ok := crossCheck(b, cx, float64(y), 0, 1, tot*2)
			if !ok || float64(vt) > 1.6*float64(tot) || float64(vt) < float64(tot)/1.6 {
				continue
			}
			cy := float64(y) + cyOff
			cxOff, ht, ok := crossCheck(b, cx, cy, 1, 0, tot*2)
			if !ok {
				continue
			}
			cx = float64(int(cx)) + cxOff
			// diagonal: descarta falsos positivos de texto
			if _, _, ok := crossCheck(b, cx, cy, 1, 1, tot*2); !ok {
				continue
			}
			ms := (float64(ht) + float64(vt)) / 14
			_ = m
			merged := false
			for k := range cands {
				c := &cands[k]
				if math.Abs(c.x-cx) <= c.ms*1.5 && math.Abs(c.y-cy) <= c.ms*1.5 && math.Abs(c.ms-ms) <= math.Max(1, c.ms*0.5) {
					n := float64(c.n)
					c.x, c.y, c.ms = (c.x*n+cx)/(n+1), (c.y*n+cy)/(n+1), (c.ms*n+ms)/(n+1)
					c.n++
					merged = true
					break
				}
			}
			if !merged {
				cands = append(cands, finder{cx, cy, ms, 1})
			}
		}
	}
	return cands
}

// selectThree elige los tres localizadores que forman el triángulo rectángulo del símbolo.
func selectThree(c []finder) [][3]finder {
	sort.Slice(c, func(i, j int) bool { return c[i].n > c[j].n })
	if len(c) > 10 {
		c = c[:10]
	}
	type cand struct {
		f   [3]finder
		err float64
	}
	var out []cand
	for i := 0; i < len(c); i++ {
		for j := i + 1; j < len(c); j++ {
			for k := j + 1; k < len(c); k++ {
				f := [3]finder{c[i], c[j], c[k]}
				mmin, mmax := math.Min(f[0].ms, math.Min(f[1].ms, f[2].ms)), math.Max(f[0].ms, math.Max(f[1].ms, f[2].ms))
				if mmax > 1.6*mmin {
					continue
				}
				p := func(q finder) fpt { return fpt{q.x, q.y} }
				d01, d12, d02 := dist(p(f[0]), p(f[1])), dist(p(f[1]), p(f[2])), dist(p(f[0]), p(f[2]))
				// la esquina (arriba-izquierda) es la opuesta a la hipotenusa
				var tl, a, bb finder
				var hyp, l1, l2 float64
				switch {
				case d12 >= d01 && d12 >= d02:
					tl, a, bb, hyp, l1, l2 = f[0], f[1], f[2], d12, d01, d02
				case d02 >= d01 && d02 >= d12:
					tl, a, bb, hyp, l1, l2 = f[1], f[0], f[2], d02, d01, d12
				default:
					tl, a, bb, hyp, l1, l2 = f[2], f[0], f[1], d01, d02, d12
				}
				if l1 < 7*mmin || math.Abs(l1-l2)/math.Max(l1, l2) > 0.3 {
					continue
				}
				e := math.Abs(hyp*hyp-(l1*l1+l2*l2)) / (hyp * hyp)
				if e > 0.3 {
					continue
				}
				// orden: TL, TR, BL (producto cruzado positivo con y hacia abajo)
				cross := (a.x-tl.x)*(bb.y-tl.y) - (a.y-tl.y)*(bb.x-tl.x)
				if cross < 0 {
					a, bb = bb, a
				}
				out = append(out, cand{[3]finder{tl, a, bb}, e + math.Abs(l1-l2)/math.Max(l1, l2) - 0.02*float64(tl.n+a.n+bb.n)})
			}
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].err < out[j].err })
	r := make([][3]finder, 0, len(out))
	for _, o := range out {
		r = append(r, o.f)
	}
	if len(r) > 4 {
		r = r[:4]
	}
	return r
}

// runAlong mide el tramo oscuro-claro-oscuro desde el centro de un localizador en una dirección.
func runAlong(b *Bits, from, to fpt) float64 {
	dx, dy := to.x-from.x, to.y-from.y
	l := math.Hypot(dx, dy)
	if l == 0 {
		return 0
	}
	dx, dy = dx/l, dy/l
	measure := func(sx, sy float64) float64 {
		state := 0 // 0 centro oscuro, 1 anillo claro, 2 anillo oscuro
		for t := 0.0; t < l; t += 0.5 {
			v := b.At(int(from.x+sx*t), int(from.y+sy*t))
			switch {
			case state == 0 && !v:
				state = 1
			case state == 1 && v:
				state = 2
			case state == 2 && !v:
				return t
			}
		}
		return 0
	}
	a, c := measure(dx, dy), measure(-dx, -dy)
	if a == 0 || c == 0 {
		return 0
	}
	return (a + c) / 7
}

func findAlignment(b *Bits, est fpt, ms float64) (fpt, bool) {
	for _, k := range []float64{4, 8, 14} {
		rad := int(ms * k)
		best, bd := fpt{}, math.MaxFloat64
		for y := int(est.y) - rad; y <= int(est.y)+rad; y++ {
			if y < 0 || y >= b.H {
				continue
			}
			x0, x1 := max(0, int(est.x)-rad), min(b.W-1, int(est.x)+rad)
			// tramos claro-oscuro-claro de ~1 módulo
			var runs, starts []int
			var cols []bool
			cur := b.At(x0, y)
			n := 0
			for x := x0; x <= x1+1; x++ {
				v := x <= x1 && b.At(x, y)
				if x == x1+1 || v != cur {
					runs, starts, cols = append(runs, n), append(starts, x-n), append(cols, cur)
					cur, n = v, 0
				}
				n++
			}
			for i := 1; i+1 < len(runs); i++ {
				if !cols[i] || cols[i-1] || cols[i+1] {
					continue
				}
				ok := true
				for _, r := range runs[i-1 : i+2] {
					if math.Abs(float64(r)-ms) > ms*0.6 {
						ok = false
					}
				}
				if !ok {
					continue
				}
				cx := float64(starts[i]) + float64(runs[i])/2
				// comprobación vertical: oscuro ~1 módulo con claro arriba y abajo
				up, dn := 0, 0
				for b.At(int(cx), y-up-1) && up <= int(ms*2) {
					up++
				}
				for b.At(int(cx), y+dn+1) && dn <= int(ms*2) {
					dn++
				}
				vr := up + dn + 1
				if math.Abs(float64(vr)-ms) > ms*0.6 {
					continue
				}
				lu, ld := 0, 0
				for !b.At(int(cx), y-up-1-lu) && lu <= int(ms*2) && y-up-1-lu > 0 {
					lu++
				}
				for !b.At(int(cx), y+dn+1+ld) && ld <= int(ms*2) && y+dn+1+ld < b.H-1 {
					ld++
				}
				if math.Abs(float64(lu)-ms) > ms*0.6 || math.Abs(float64(ld)-ms) > ms*0.6 {
					continue
				}
				p := fpt{cx, float64(y-up) + float64(vr)/2}
				if d := dist(p, est); d < bd {
					best, bd = p, d
				}
			}
		}
		if bd < math.MaxFloat64 {
			return best, true
		}
	}
	return fpt{}, false
}

// homography: (u,v) de la cuadrícula → (x,y) de la imagen, a partir de 4 correspondencias.
type homography [8]float64

func solveHomography(src, dst [4]fpt) (homography, bool) {
	var A [8][9]float64
	for i := 0; i < 4; i++ {
		u, v, x, y := src[i].x, src[i].y, dst[i].x, dst[i].y
		A[2*i] = [9]float64{u, v, 1, 0, 0, 0, -u * x, -v * x, x}
		A[2*i+1] = [9]float64{0, 0, 0, u, v, 1, -u * y, -v * y, y}
	}
	for c := 0; c < 8; c++ {
		p := c
		for r := c + 1; r < 8; r++ {
			if math.Abs(A[r][c]) > math.Abs(A[p][c]) {
				p = r
			}
		}
		if math.Abs(A[p][c]) < 1e-12 {
			return homography{}, false
		}
		A[c], A[p] = A[p], A[c]
		for r := 0; r < 8; r++ {
			if r == c {
				continue
			}
			f := A[r][c] / A[c][c]
			for k := c; k < 9; k++ {
				A[r][k] -= f * A[c][k]
			}
		}
	}
	var h homography
	for i := 0; i < 8; i++ {
		h[i] = A[i][8] / A[i][i]
	}
	return h, true
}

func (h homography) apply(u, v float64) (float64, float64) {
	d := h[6]*u + h[7]*v + 1
	return (h[0]*u + h[1]*v + h[2]) / d, (h[3]*u + h[4]*v + h[5]) / d
}

func sample(b *Bits, h homography, dim int) ([][]bool, bool) {
	m := grid(dim)
	for y := 0; y < dim; y++ {
		for x := 0; x < dim; x++ {
			px, py := h.apply(float64(x)+0.5, float64(y)+0.5)
			ix, iy := int(math.Floor(px)), int(math.Floor(py))
			if ix < -1 || iy < -1 || ix > b.W || iy > b.H {
				return nil, false
			}
			ix, iy = min(max(ix, 0), b.W-1), min(max(iy, 0), b.H-1)
			m[y][x] = b.At(ix, iy)
		}
	}
	return m, true
}

// Result es un QR leído.
type Result struct {
	Text    string
	Version int
	Level   string
	Errors  int // bytes corregidos por Reed–Solomon
	Corners [4][2]float64
}

// Decode busca y lee un QR en la imagen.
func Decode(img image.Image) (*Result, error) {
	w, h, g := Gray(img)
	return DecodeGray(w, h, g)
}

// DecodeGray es Decode sobre una imagen en escala de grises.
func DecodeGray(w, h int, g []uint8) (*Result, error) {
	if w < 21 || h < 21 {
		return nil, errors.New("imagen demasiado pequeña")
	}
	var lastErr error = errors.New("no se encontró ningún QR")
	for _, b := range Binarize(w, h, g) {
		for _, f := range selectThree(findFinders(b)) {
			r, err := decodeAt(b, f)
			if err == nil {
				return r, nil
			}
			lastErr = err
		}
	}
	return nil, lastErr
}

func decodeAt(b *Bits, f [3]finder) (*Result, error) {
	tl, tr, bl := fpt{f[0].x, f[0].y}, fpt{f[1].x, f[1].y}, fpt{f[2].x, f[2].y}
	ms := 0.0
	cnt := 0.0
	for _, p := range [][2]fpt{{tl, tr}, {tr, tl}, {tl, bl}, {bl, tl}} {
		if v := runAlong(b, p[0], p[1]); v > 0 {
			ms += v
			cnt++
		}
	}
	if cnt == 0 {
		ms = (f[0].ms + f[1].ms + f[2].ms) / 3
	} else {
		ms /= cnt
	}
	est := int(math.Round((dist(tl, tr)/ms+dist(tl, bl)/ms)/2)) + 7
	base := est
	switch est % 4 {
	case 0:
		base = est + 1
	case 2:
		base = est - 1
	case 3:
		base = est - 2
	}
	dims := []int{base}
	if est%4 == 3 {
		dims = append(dims, est+2)
	}
	dims = append(dims, base+4, base-4)
	var lastErr error = errors.New("QR ilegible")
	for _, dim := range dims {
		ver := (dim - 17) / 4
		if ver < 1 || ver > 40 {
			continue
		}
		src := [4]fpt{{3.5, 3.5}, {float64(dim) - 3.5, 3.5}, {3.5, float64(dim) - 3.5}, {}}
		dst := [4]fpt{tl, tr, bl, {}}
		brx, bry := tr.x-tl.x+bl.x, tr.y-tl.y+bl.y
		var tries [][2]fpt
		if ver >= 2 {
			mb := float64(dim - 7)
			corr := 1 - 3/mb
			e := fpt{tl.x + corr*(brx-tl.x), tl.y + corr*(bry-tl.y)}
			if ap, ok := findAlignment(b, e, ms); ok {
				tries = append(tries, [2]fpt{{float64(dim) - 6.5, float64(dim) - 6.5}, ap})
			}
			tries = append(tries, [2]fpt{{float64(dim) - 6.5, float64(dim) - 6.5}, e})
		}
		tries = append(tries, [2]fpt{{float64(dim) - 3.5, float64(dim) - 3.5}, {brx, bry}})
		for _, t := range tries {
			src[3], dst[3] = t[0], t[1]
			hm, ok := solveHomography(src, dst)
			if !ok {
				continue
			}
			m, ok := sample(b, hm, dim)
			if !ok {
				continue
			}
			r, err := DecodeMatrix(m)
			if err != nil {
				// símbolo reflejado
				mt := grid(dim)
				for y := range m {
					for x := range m[y] {
						mt[x][y] = m[y][x]
					}
				}
				if r2, err2 := DecodeMatrix(mt); err2 == nil {
					r, err = r2, nil
				}
			}
			if err == nil {
				for i, p := range [4][2]float64{{0, 0}, {float64(dim), 0}, {float64(dim), float64(dim)}, {0, float64(dim)}} {
					x, y := hm.apply(p[0], p[1])
					r.Corners[i] = [2]float64{x, y}
				}
				return r, nil
			}
			lastErr = err
		}
	}
	return nil, lastErr
}

func formatBits(l Level, mask int) int {
	data := levelFormatBits[l]<<3 | mask
	rem := data
	for i := 0; i < 10; i++ {
		rem = (rem << 1) ^ ((rem >> 9) * 0x537)
	}
	return (data<<10 | rem) ^ 0x5412
}

func hamming(a, b int) int {
	n := 0
	for x := a ^ b; x != 0; x &= x - 1 {
		n++
	}
	return n
}

// DecodeMatrix lee un símbolo ya muestreado ([y][x], true = oscuro).
func DecodeMatrix(m [][]bool) (*Result, error) {
	dim := len(m)
	ver := (dim - 17) / 4
	if dim < 21 || (dim-17)%4 != 0 || ver > 40 {
		return nil, errors.New("tamaño de QR no válido")
	}
	bit := func(x, y int) int {
		if m[y][x] {
			return 1
		}
		return 0
	}
	f1, f2 := 0, 0
	for i := 0; i <= 5; i++ {
		f1 |= bit(8, i) << i
	}
	f1 |= bit(8, 7)<<6 | bit(8, 8)<<7 | bit(7, 8)<<8
	for i := 9; i < 15; i++ {
		f1 |= bit(14-i, 8) << i
	}
	for i := 0; i < 8; i++ {
		f2 |= bit(dim-1-i, 8) << i
	}
	for i := 8; i < 15; i++ {
		f2 |= bit(8, dim-15+i) << i
	}
	bestD, lvl, mask := 99, L, 0
	for l := L; l <= H; l++ {
		for mk := 0; mk < 8; mk++ {
			fb := formatBits(l, mk)
			for _, f := range []int{f1, f2} {
				if d := hamming(f, fb); d < bestD {
					bestD, lvl, mask = d, l, mk
				}
			}
		}
	}
	if bestD > 3 {
		return nil, errors.New("información de formato ilegible")
	}
	c := &Code{Version: ver, Level: lvl, Size: dim}
	c.Modules = grid(dim)
	c.isFn = grid(dim)
	c.drawFunctionPatterns()
	raw := make([]byte, rawDataModules(ver)/8)
	i := 0
	for right := dim - 1; right >= 1; right -= 2 {
		if right == 6 {
			right = 5
		}
		for vert := 0; vert < dim; vert++ {
			for j := 0; j < 2; j++ {
				x := right - j
				y := vert
				if (right+1)&2 == 0 {
					y = dim - 1 - vert
				}
				if !c.isFn[y][x] && i < len(raw)*8 {
					if m[y][x] != maskBit(mask, x, y) {
						raw[i>>3] |= 1 << (7 - uint(i&7))
					}
					i++
				}
			}
		}
	}
	nb, eccLen := numBlocks[lvl][ver], eccPerBlock[lvl][ver]
	short := nb - len(raw)%nb
	shortLen := len(raw) / nb
	blocks := make([][]byte, nb)
	for j := range blocks {
		blocks[j] = make([]byte, shortLen+1)
	}
	k := 0
	for i := 0; i <= shortLen; i++ {
		for j := 0; j < nb; j++ {
			if i != shortLen-eccLen || j >= short {
				blocks[j][i] = raw[k]
				k++
			}
		}
	}
	var data []byte
	fixed := 0
	for j, bl := range blocks {
		if j < short {
			bl = append(bl[:shortLen-eccLen:shortLen-eccLen], bl[shortLen-eccLen+1:]...)
		}
		n, err := rsCorrect(bl, eccLen)
		if err != nil {
			return nil, err
		}
		fixed += n
		data = append(data, bl[:len(bl)-eccLen]...)
	}
	text, err := parseSegments(data, ver)
	if err != nil {
		return nil, err
	}
	return &Result{Text: text, Version: ver, Level: lvl.String(), Errors: fixed}, nil
}

var gfExp [512]byte
var gfLog [256]int

func init() {
	x := 1
	for i := 0; i < 255; i++ {
		gfExp[i] = byte(x)
		gfLog[x] = i
		x <<= 1
		if x&0x100 != 0 {
			x ^= 0x11D
		}
	}
	for i := 255; i < 512; i++ {
		gfExp[i] = gfExp[i-255]
	}
}

func gmul(a, b byte) byte {
	if a == 0 || b == 0 {
		return 0
	}
	return gfExp[gfLog[a]+gfLog[b]]
}

func ginv(a byte) byte { return gfExp[255-gfLog[a]] }

// polyEval evalúa p (coeficientes de grado bajo a alto) en x.
func polyEval(p []byte, x byte) byte {
	var r byte
	for i := len(p) - 1; i >= 0; i-- {
		r = gmul(r, x) ^ p[i]
	}
	return r
}

// rsCorrect corrige en sitio un bloque (datos ‖ ECC, el primer byte es el de mayor grado).
func rsCorrect(cw []byte, e int) (int, error) {
	n := len(cw)
	syn := make([]byte, e)
	any := false
	for j := 0; j < e; j++ {
		var s byte
		a := gfExp[j]
		for _, c := range cw {
			s = gmul(s, a) ^ c
		}
		syn[j] = s
		if s != 0 {
			any = true
		}
	}
	if !any {
		return 0, nil
	}
	// Berlekamp–Massey
	C := []byte{1}
	B := []byte{1}
	L, m := 0, 1
	bb := byte(1)
	for k := 0; k < e; k++ {
		d := syn[k]
		for i := 1; i <= L && i < len(C); i++ {
			d ^= gmul(C[i], syn[k-i])
		}
		if d == 0 {
			m++
			continue
		}
		coef := gmul(d, ginv(bb))
		T := append([]byte{}, C...)
		if need := len(B) + m; len(C) < need {
			C = append(C, make([]byte, need-len(C))...)
		}
		for i, v := range B {
			C[i+m] ^= gmul(coef, v)
		}
		if 2*L <= k {
			L, B, bb, m = k+1-L, T, d, 1
		} else {
			m++
		}
	}
	if L*2 > e {
		return 0, errors.New("demasiados errores en el QR")
	}
	// Chien: posiciones p (grado) con Λ(α^-p) = 0
	var pos []int
	for p := 0; p < n; p++ {
		if polyEval(C, gfExp[(255-p%255)%255]) == 0 {
			pos = append(pos, p)
		}
	}
	if len(pos) != L {
		return 0, errors.New("errores no localizables en el QR")
	}
	// Ω = S·Λ mod x^e
	om := make([]byte, e)
	for i := 0; i < e; i++ {
		for j := 0; j <= i && j < len(C); j++ {
			om[i] ^= gmul(C[j], syn[i-j])
		}
	}
	// Λ'
	der := make([]byte, len(C))
	for i := 1; i < len(C); i += 2 {
		der[i-1] = C[i]
	}
	for _, p := range pos {
		X := gfExp[p%255]
		xi := ginv(X)
		den := polyEval(der, xi)
		if den == 0 {
			return 0, errors.New("Forney: división por cero")
		}
		mag := gmul(X, gmul(polyEval(om, xi), ginv(den)))
		cw[n-1-p] ^= mag
	}
	for j := 0; j < e; j++ {
		var s byte
		a := gfExp[j]
		for _, c := range cw {
			s = gmul(s, a) ^ c
		}
		if s != 0 {
			return 0, errors.New("corrección Reed–Solomon fallida")
		}
	}
	return L, nil
}

type bitReader struct {
	d []byte
	p int
}

func (r *bitReader) left() int { return len(r.d)*8 - r.p }
func (r *bitReader) read(n int) (int, bool) {
	if r.left() < n {
		return 0, false
	}
	v := 0
	for i := 0; i < n; i++ {
		v = v<<1 | int(r.d[r.p>>3]>>(7-uint(r.p&7))&1)
		r.p++
	}
	return v, true
}

func parseSegments(data []byte, ver int) (string, error) {
	g := 0
	if ver >= 10 {
		g = 1
	}
	if ver >= 27 {
		g = 2
	}
	r := &bitReader{d: data}
	var sb strings.Builder
	bad := errors.New("datos del QR mal formados")
	for r.left() >= 4 {
		mode, _ := r.read(4)
		switch mode {
		case 0:
			return finishText(sb.String()), nil
		case 1:
			n, ok := r.read([3]int{10, 12, 14}[g])
			if !ok {
				return "", bad
			}
			for n >= 3 {
				v, ok := r.read(10)
				if !ok || v > 999 {
					return "", bad
				}
				sb.WriteString(pad(v, 3))
				n -= 3
			}
			if n == 2 {
				v, ok := r.read(7)
				if !ok || v > 99 {
					return "", bad
				}
				sb.WriteString(pad(v, 2))
			} else if n == 1 {
				v, ok := r.read(4)
				if !ok || v > 9 {
					return "", bad
				}
				sb.WriteString(pad(v, 1))
			}
		case 2:
			n, ok := r.read([3]int{9, 11, 13}[g])
			if !ok {
				return "", bad
			}
			for n >= 2 {
				v, ok := r.read(11)
				if !ok || v >= 45*45 {
					return "", bad
				}
				sb.WriteByte(AlnumChars[v/45])
				sb.WriteByte(AlnumChars[v%45])
				n -= 2
			}
			if n == 1 {
				v, ok := r.read(6)
				if !ok || v >= 45 {
					return "", bad
				}
				sb.WriteByte(AlnumChars[v])
			}
		case 4:
			n, ok := r.read([3]int{8, 16, 16}[g])
			if !ok {
				return "", bad
			}
			for i := 0; i < n; i++ {
				v, ok := r.read(8)
				if !ok {
					return "", bad
				}
				sb.WriteByte(byte(v))
			}
		case 7: // ECI
			v, _ := r.read(8)
			if v&0x80 != 0 {
				if v&0xC0 == 0x80 {
					r.read(8)
				} else {
					r.read(16)
				}
			}
		case 3:
			r.read(16)
		case 5:
		case 9:
			r.read(8)
		default:
			return "", errors.New("modo de QR no admitido (kanji)")
		}
	}
	return finishText(sb.String()), nil
}

func pad(v, n int) string {
	s := []byte("000")
	for i := n - 1; i >= 0; i-- {
		s[i] = byte('0' + v%10)
		v /= 10
	}
	return string(s[:n])
}

// finishText: UTF-8 si es válido; si no, Latin-1.
func finishText(s string) string {
	if utf8.ValidString(s) {
		return s
	}
	rs := make([]rune, len(s))
	for i := 0; i < len(s); i++ {
		rs[i] = rune(s[i])
	}
	return string(rs)
}
