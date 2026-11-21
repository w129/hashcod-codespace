package cipherline

// Reference to Engraving v2.
//
// Dibujo de líneas (fondo claro, tinta oscura): umbral de Otsu → limpieza de motas → transformada de
// distancia (grosor local) → adelgazamiento Zhang–Suen → grafo del esqueleto (extremos, cruces, lazos) →
// poda de ramitas → Ramer–Douglas–Peucker → Bézier (Catmull-Rom). Cada línea del original se convierte en
// un trazo con su grosor, en lugar de dos contornos.
//
// Foto: desenfoque gaussiano → Sobel → supresión de no máximos → histéresis (Canny) → cadenas de borde; y
// tramas que siguen la forma: el tensor de estructura da la orientación local y las líneas de trama son
// líneas de flujo espaciadas según el tono (menos separación cuanto más oscuro), con hasta tres capas.

import (
	"bytes"
	"errors"
	"image"
	"math"
	"sort"
)

// Grid es una imagen de luminancia en [0,1] a resolución de trabajo (S píxeles por unidad de la obra).
type Grid struct {
	W, H int
	S    float64
	V    []float64
}

func (g *Grid) at(x, y int) float64 {
	if x < 0 || y < 0 || x >= g.W || y >= g.H {
		return 1
	}
	return g.V[y*g.W+x]
}

func (g *Grid) bilinear(x, y float64) float64 {
	x0, y0 := int(math.Floor(x)), int(math.Floor(y))
	fx, fy := x-float64(x0), y-float64(y0)
	return g.at(x0, y0)*(1-fx)*(1-fy) + g.at(x0+1, y0)*fx*(1-fy) + g.at(x0, y0+1)*(1-fx)*fy + g.at(x0+1, y0+1)*fx*fy
}

// LoadGrid decodifica la imagen a una rejilla de luminancia de anchura W·scale.
func LoadGrid(data []byte, W, maxH, scale float64) (*Grid, float64, error) {
	img, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, 0, errors.New("imagen no válida (usa PNG, JPEG o GIF)")
	}
	b := img.Bounds()
	if b.Dx() < 16 || b.Dy() < 16 || b.Dx()*b.Dy() > 40_000_000 {
		return nil, 0, errors.New("tamaño de imagen no admitido")
	}
	H := math.Round(W * float64(b.Dy()) / float64(b.Dx()))
	if H > maxH {
		W = math.Round(W * maxH / H)
		H = maxH
	}
	gw, gh := int(W*scale), int(H*scale)
	g := &Grid{W: gw, H: gh, S: float64(gw) / W, V: make([]float64, gw*gh)}
	sx, sy := float64(b.Dx())/float64(gw), float64(b.Dy())/float64(gh)
	lumAt := func(x, y int) float64 {
		x = min(max(x, b.Min.X), b.Max.X-1)
		y = min(max(y, b.Min.Y), b.Max.Y-1)
		r, gg, bb, aa := img.At(x, y).RGBA()
		al := float64(aa) / 65535
		return (0.2126*float64(r)+0.7152*float64(gg)+0.0722*float64(bb))/65535*al + (1 - al)
	}
	for y := 0; y < gh; y++ {
		for x := 0; x < gw; x++ {
			if sx < 1 || sy < 1 { // ampliación: interpolación bilineal (no por bloques)
				fx, fy := (float64(x)+0.5)*sx-0.5+float64(b.Min.X), (float64(y)+0.5)*sy-0.5+float64(b.Min.Y)
				x0, y0 := int(math.Floor(fx)), int(math.Floor(fy))
				tx, ty := fx-float64(x0), fy-float64(y0)
				g.V[y*gw+x] = lumAt(x0, y0)*(1-tx)*(1-ty) + lumAt(x0+1, y0)*tx*(1-ty) + lumAt(x0, y0+1)*(1-tx)*ty + lumAt(x0+1, y0+1)*tx*ty
				continue
			}
			x0, y0 := b.Min.X+int(float64(x)*sx), b.Min.Y+int(float64(y)*sy)
			x1, y1 := max(x0+1, b.Min.X+int(float64(x+1)*sx)), max(y0+1, b.Min.Y+int(float64(y+1)*sy))
			sum, n := 0.0, 0.0
			for yy := y0; yy < y1; yy += max(1, (y1-y0)/3) {
				for xx := x0; xx < x1; xx += max(1, (x1-x0)/3) {
					sum += lumAt(xx, yy)
					n++
				}
			}
			g.V[y*gw+x] = sum / n
		}
	}
	return g, H, nil
}

// IsLineArt: mayoría de píxeles claros y pocos tonos intermedios.
func (g *Grid) IsLineArt() bool {
	light, mid := 0, 0
	for _, v := range g.V {
		if v > 0.82 {
			light++
		} else if v > 0.3 && v < 0.7 {
			mid++
		}
	}
	n := float64(len(g.V))
	return float64(light)/n > 0.55 && float64(mid)/n < 0.18
}

func otsu(v []float64) float64 {
	var hist [256]float64
	for _, x := range v {
		hist[int(math.Min(255, math.Max(0, x*255)))]++
	}
	total := float64(len(v))
	sum := 0.0
	for i, c := range hist {
		sum += float64(i) * c
	}
	sumB, wB, best, thr := 0.0, 0.0, -1.0, 128.0
	for i, c := range hist {
		wB += c
		if wB == 0 {
			continue
		}
		wF := total - wB
		if wF == 0 {
			break
		}
		sumB += float64(i) * c
		mB, mF := sumB/wB, (sum-sumB)/wF
		if b := wB * wF * (mB - mF) * (mB - mF); b > best {
			best, thr = b, float64(i)
		}
	}
	return (thr + 0.5) / 255
}

// ── Dibujo de líneas ──

func (a *Art) LineArt(g *Grid) {
	w, h := g.W, g.H
	// Umbral adaptativo: tinta si es más oscura que su entorno (media local) o claramente oscura.
	thr := math.Min(otsu(g.V), 0.62)
	mean := gauss(g, 6*g.S)
	ink := make([]bool, w*h)
	for i, v := range g.V {
		ink[i] = v < thr || (v < 0.86 && v < mean.V[i]-0.07)
	}
	removeSpecks(ink, w, h, max(3, int(2*g.S*g.S)))
	dt := distTransform(ink, w, h)
	sk := zhangSuen(ink, w, h)
	lines := traceSkeleton(sk, w, h)
	minLen := 2 * g.S
	for _, ln := range lines {
		if polyLen(ln) < minLen {
			continue
		}
		thick := 0.0
		for _, p := range ln {
			thick += dt[int(p.Y)*w+int(p.X)]
		}
		thick = thick / float64(len(ln)) * 2 / g.S // grosor medio en unidades de la obra
		width := math.Max(0.28, math.Min(1.6, thick*0.5))
		simp := rdp(ln, 0.45*g.S)
		pts := make([]Pt, len(simp))
		for i, p := range simp {
			pts[i] = Pt{(p.X + 0.5) / g.S, (p.Y + 0.5) / g.S}
		}
		a.Smooth("línea", width, pts)
	}
}

func removeSpecks(ink []bool, w, h, minArea int) {
	seen := make([]bool, len(ink))
	stack := []int{}
	for i := range ink {
		if !ink[i] || seen[i] {
			continue
		}
		comp := []int{}
		stack = append(stack[:0], i)
		seen[i] = true
		for len(stack) > 0 {
			c := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			comp = append(comp, c)
			x, y := c%w, c/w
			for dy := -1; dy <= 1; dy++ {
				for dx := -1; dx <= 1; dx++ {
					xx, yy := x+dx, y+dy
					if xx >= 0 && yy >= 0 && xx < w && yy < h {
						j := yy*w + xx
						if ink[j] && !seen[j] {
							seen[j] = true
							stack = append(stack, j)
						}
					}
				}
			}
		}
		if len(comp) < minArea {
			for _, c := range comp {
				ink[c] = false
			}
		}
	}
}

// distTransform: distancia chaflán 3-4 al fondo más cercano (en píxeles).
func distTransform(ink []bool, w, h int) []float64 {
	const inf = 1 << 30
	d := make([]int, w*h)
	for i := range d {
		if ink[i] {
			d[i] = inf
		}
	}
	get := func(x, y int) int {
		if x < 0 || y < 0 || x >= w || y >= h {
			return 0
		}
		return d[y*w+x]
	}
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			i := y*w + x
			if d[i] == 0 {
				continue
			}
			d[i] = min(d[i], get(x-1, y)+3, get(x, y-1)+3, get(x-1, y-1)+4, get(x+1, y-1)+4)
		}
	}
	for y := h - 1; y >= 0; y-- {
		for x := w - 1; x >= 0; x-- {
			i := y*w + x
			if d[i] == 0 {
				continue
			}
			d[i] = min(d[i], get(x+1, y)+3, get(x, y+1)+3, get(x+1, y+1)+4, get(x-1, y+1)+4)
		}
	}
	out := make([]float64, w*h)
	for i, v := range d {
		out[i] = float64(v) / 3
	}
	return out
}

// zhangSuen adelgaza la tinta a un esqueleto de un píxel de ancho.
func zhangSuen(ink []bool, w, h int) []bool {
	s := append([]bool{}, ink...)
	px := func(x, y int) int {
		if x < 0 || y < 0 || x >= w || y >= h || !s[y*w+x] {
			return 0
		}
		return 1
	}
	for changed := true; changed; {
		changed = false
		for step := 0; step < 2; step++ {
			var del []int
			for y := 0; y < h; y++ {
				for x := 0; x < w; x++ {
					if !s[y*w+x] {
						continue
					}
					p2, p3, p4, p5 := px(x, y-1), px(x+1, y-1), px(x+1, y), px(x+1, y+1)
					p6, p7, p8, p9 := px(x, y+1), px(x-1, y+1), px(x-1, y), px(x-1, y-1)
					b := p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9
					if b < 2 || b > 6 {
						continue
					}
					seq := []int{p2, p3, p4, p5, p6, p7, p8, p9, p2}
					a := 0
					for k := 0; k < 8; k++ {
						if seq[k] == 0 && seq[k+1] == 1 {
							a++
						}
					}
					if a != 1 {
						continue
					}
					if step == 0 && p2*p4*p6 == 0 && p4*p6*p8 == 0 || step == 1 && p2*p4*p8 == 0 && p2*p6*p8 == 0 {
						del = append(del, y*w+x)
					}
				}
			}
			for _, i := range del {
				s[i] = false
			}
			if len(del) > 0 {
				changed = true
			}
		}
	}
	return s
}

var n8 = [8][2]int{{1, 0}, {1, 1}, {0, 1}, {-1, 1}, {-1, 0}, {-1, -1}, {0, -1}, {1, -1}}

// traceSkeleton convierte el esqueleto en polilíneas entre extremos y cruces (y lazos cerrados).
func traceSkeleton(sk []bool, w, h int) [][]Pt {
	on := func(x, y int) bool { return x >= 0 && y >= 0 && x < w && y < h && sk[y*w+x] }
	deg := func(x, y int) int {
		n := 0
		for _, d := range n8 {
			if on(x+d[0], y+d[1]) {
				n++
			}
		}
		return n
	}
	type edge struct{ a, b int }
	used := map[edge]bool{}
	key := func(a, b int) edge {
		if a > b {
			a, b = b, a
		}
		return edge{a, b}
	}
	var out [][]Pt
	walk := func(x0, y0, x1, y1 int) []Pt {
		line := []Pt{{float64(x0), float64(y0)}}
		px, py, cx, cy := x0, y0, x1, y1
		used[key(py*w+px, cy*w+cx)] = true
		for {
			line = append(line, Pt{float64(cx), float64(cy)})
			if deg(cx, cy) != 2 {
				break
			}
			nx, ny, found := 0, 0, false
			for _, d := range n8 {
				xx, yy := cx+d[0], cy+d[1]
				if on(xx, yy) && !(xx == px && yy == py) && !used[key(cy*w+cx, yy*w+xx)] {
					nx, ny, found = xx, yy, true
					break
				}
			}
			if !found {
				break
			}
			used[key(cy*w+cx, ny*w+nx)] = true
			px, py, cx, cy = cx, cy, nx, ny
			if cx == x0 && cy == y0 {
				line = append(line, Pt{float64(cx), float64(cy)})
				break
			}
		}
		return line
	}
	// 1) desde extremos y cruces
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			if !on(x, y) || deg(x, y) == 2 {
				continue
			}
			for _, d := range n8 {
				xx, yy := x+d[0], y+d[1]
				if on(xx, yy) && !used[key(y*w+x, yy*w+xx)] {
					out = append(out, walk(x, y, xx, yy))
				}
			}
		}
	}
	// 2) lazos cerrados (todos de grado 2)
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			if !on(x, y) {
				continue
			}
			for _, d := range n8 {
				xx, yy := x+d[0], y+d[1]
				if on(xx, yy) && !used[key(y*w+x, yy*w+xx)] {
					out = append(out, walk(x, y, xx, yy))
				}
			}
		}
	}
	// poda: ramitas cortas que terminan en un extremo libre
	var keep [][]Pt
	for _, l := range out {
		if len(l) < 4 {
			a, b := l[0], l[len(l)-1]
			if deg(int(a.X), int(a.Y)) == 1 || deg(int(b.X), int(b.Y)) == 1 {
				continue
			}
		}
		keep = append(keep, l)
	}
	return keep
}

// ── Foto ──

func gauss(g *Grid, sigma float64) *Grid {
	r := int(math.Ceil(sigma * 2.5))
	k := make([]float64, 2*r+1)
	s := 0.0
	for i := -r; i <= r; i++ {
		k[i+r] = math.Exp(-float64(i*i) / (2 * sigma * sigma))
		s += k[i+r]
	}
	for i := range k {
		k[i] /= s
	}
	tmp := make([]float64, len(g.V))
	for y := 0; y < g.H; y++ {
		for x := 0; x < g.W; x++ {
			v := 0.0
			for i := -r; i <= r; i++ {
				xx := min(max(x+i, 0), g.W-1)
				v += g.V[y*g.W+xx] * k[i+r]
			}
			tmp[y*g.W+x] = v
		}
	}
	out := &Grid{W: g.W, H: g.H, S: g.S, V: make([]float64, len(g.V))}
	for y := 0; y < g.H; y++ {
		for x := 0; x < g.W; x++ {
			v := 0.0
			for i := -r; i <= r; i++ {
				yy := min(max(y+i, 0), g.H-1)
				v += tmp[yy*g.W+x] * k[i+r]
			}
			out.V[y*g.W+x] = v
		}
	}
	return out
}

func (a *Art) Photo(g *Grid, detail, baseAng float64) {
	w, h := g.W, g.H
	bl := gauss(g, 1.2)
	gx, gy, mag := make([]float64, w*h), make([]float64, w*h), make([]float64, w*h)
	for y := 1; y < h-1; y++ {
		for x := 1; x < w-1; x++ {
			at := func(dx, dy int) float64 { return bl.V[(y+dy)*w+x+dx] }
			sx := (at(1, -1) + 2*at(1, 0) + at(1, 1)) - (at(-1, -1) + 2*at(-1, 0) + at(-1, 1))
			sy := (at(-1, 1) + 2*at(0, 1) + at(1, 1)) - (at(-1, -1) + 2*at(0, -1) + at(1, -1))
			i := y*w + x
			gx[i], gy[i], mag[i] = sx, sy, math.Hypot(sx, sy)
		}
	}
	// supresión de no máximos
	nms := make([]float64, w*h)
	for y := 1; y < h-1; y++ {
		for x := 1; x < w-1; x++ {
			i := y*w + x
			if mag[i] == 0 {
				continue
			}
			ang := math.Atan2(gy[i], gx[i])
			dx, dy := int(math.Round(math.Cos(ang))), int(math.Round(math.Sin(ang)))
			if mag[i] >= mag[(y+dy)*w+x+dx] && mag[i] >= mag[(y-dy)*w+x-dx] {
				nms[i] = mag[i]
			}
		}
	}
	vals := []float64{}
	for _, v := range nms {
		if v > 0 {
			vals = append(vals, v)
		}
	}
	if len(vals) == 0 {
		return
	}
	sort.Float64s(vals)
	hi := vals[int(float64(len(vals))*math.Max(0.5, 0.86-0.08*(detail-1)))]
	lo := hi * 0.42
	edge := make([]bool, w*h)
	stack := []int{}
	for i, v := range nms {
		if v >= hi && !edge[i] {
			edge[i] = true
			stack = append(stack, i)
			for len(stack) > 0 {
				c := stack[len(stack)-1]
				stack = stack[:len(stack)-1]
				cx, cy := c%w, c/w
				for _, d := range n8 {
					xx, yy := cx+d[0], cy+d[1]
					if xx >= 0 && yy >= 0 && xx < w && yy < h {
						j := yy*w + xx
						if !edge[j] && nms[j] >= lo {
							edge[j] = true
							stack = append(stack, j)
						}
					}
				}
			}
		}
	}
	for _, ln := range traceSkeleton(zhangSuen(edge, w, h), w, h) {
		if polyLen(ln) < 6*g.S/detail {
			continue
		}
		s := 0.0
		for _, p := range ln {
			s += mag[int(p.Y)*w+int(p.X)]
		}
		width := 0.45 + 0.6*math.Min(1, s/float64(len(ln))/(hi*2))
		simp := rdp(ln, 0.7*g.S)
		pts := make([]Pt, len(simp))
		for i, p := range simp {
			pts[i] = Pt{(p.X + 0.5) / g.S, (p.Y + 0.5) / g.S}
		}
		a.Smooth("contorno", width, pts)
	}
	a.flowHatch(bl, gx, gy, detail, baseAng)
}

// flowHatch: tramas como líneas de flujo a lo largo de la orientación local (tensor de estructura).
func (a *Art) flowHatch(bl *Grid, gx, gy []float64, detail, baseAng float64) {
	w, h := bl.W, bl.H
	// tensor de estructura suavizado
	jxx, jyy, jxy := &Grid{W: w, H: h, S: bl.S, V: make([]float64, w*h)}, &Grid{W: w, H: h, S: bl.S, V: make([]float64, w*h)}, &Grid{W: w, H: h, S: bl.S, V: make([]float64, w*h)}
	for i := range gx {
		jxx.V[i], jyy.V[i], jxy.V[i] = gx[i]*gx[i], gy[i]*gy[i], gx[i]*gy[i]
	}
	jxx, jyy, jxy = gauss(jxx, 4), gauss(jyy, 4), gauss(jxy, 4)
	dir := func(x, y float64, cross bool) (float64, float64) {
		xi, yi := min(max(int(x), 0), w-1), min(max(int(y), 0), h-1)
		i := yi*w + xi
		coh := math.Hypot(jxx.V[i]-jyy.V[i], 2*jxy.V[i])
		var t float64
		if coh < 1e-6 { // zona plana: ángulo base
			t = baseAng
		} else {
			t = 0.5*math.Atan2(2*jxy.V[i], jxx.V[i]-jyy.V[i]) + math.Pi/2 // tangente a los bordes
		}
		if cross {
			t += math.Pi / 2.6
		}
		return math.Cos(t), math.Sin(t)
	}
	layers := []struct {
		thr, sp, wd float64
		cross       bool
		name        string
	}{{0.8, 5.2, 0.42, false, "trama-1"}, {0.55, 5.2, 0.4, true, "trama-2"}, {0.32, 3.6, 0.4, false, "trama-3"}}
	for li, L := range layers {
		sp := L.sp * bl.S / detail
		cell := sp * 0.55
		cw, ch := int(float64(w)/cell)+1, int(float64(h)/cell)+1
		occ := make([]bool, cw*ch)
		free := func(p Pt) bool {
			cx, cy := int(p.X/cell), int(p.Y/cell)
			for dy := -1; dy <= 1; dy++ {
				for dx := -1; dx <= 1; dx++ {
					xx, yy := cx+dx, cy+dy
					if xx >= 0 && yy >= 0 && xx < cw && yy < ch && occ[yy*cw+xx] {
						return false
					}
				}
			}
			return true
		}
		mark := func(p Pt) {
			cx, cy := int(p.X/cell), int(p.Y/cell)
			if cx >= 0 && cy >= 0 && cx < cw && cy < ch {
				occ[cy*cw+cx] = true
			}
		}
		dark := func(p Pt) bool { return bl.bilinear(p.X, p.Y) < L.thr }
		off := float64(li) * sp / 3
		for sy := off; sy < float64(h); sy += sp {
			for sx := off; sx < float64(w); sx += sp {
				seed := Pt{sx, sy}
				if !dark(seed) || !free(seed) {
					continue
				}
				var line []Pt
				for _, sign := range []float64{1, -1} {
					p := seed
					var half []Pt
					var pdx, pdy float64
					for step := 0; step < int(140*bl.S/1.5); step++ {
						dx, dy := dir(p.X, p.Y, L.cross)
						if step > 0 && dx*pdx+dy*pdy < 0 {
							dx, dy = -dx, -dy
						} else if step == 0 {
							dx, dy = dx*sign, dy*sign
						}
						pdx, pdy = dx, dy
						q := Pt{p.X + dx*1.5, p.Y + dy*1.5}
						if q.X < 0 || q.Y < 0 || q.X >= float64(w) || q.Y >= float64(h) || !dark(q) || (step > 2 && !free(q)) {
							break
						}
						half = append(half, q)
						p = q
					}
					if sign > 0 {
						line = append(line, reverse(half)...)
						line = append(line, seed)
					} else {
						line = append(line, half...)
					}
				}
				if len(line) < 4 {
					mark(seed)
					continue
				}
				for _, p := range line {
					mark(p)
				}
				simp := rdp(line, 0.5*bl.S)
				for s := 0; s+1 < len(simp); s += 6 {
					e := min(s+6, len(simp)-1)
					seg := make([]Pt, 0, e-s+1)
					for _, p := range simp[s : e+1] {
						seg = append(seg, Pt{p.X / bl.S, p.Y / bl.S})
					}
					a.Smooth(L.name, L.wd, seg)
				}
			}
		}
	}
}
