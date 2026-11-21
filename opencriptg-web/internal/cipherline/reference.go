package cipherline

// Reference to Engraving: convierte una imagen (PNG, JPEG o GIF) en un grabado vectorial.
//  1. Luminancia promediada por área al tamaño de la obra y suavizada (dos pasadas de caja 3×3).
//  2. Contornos: isolíneas por marching squares a dos niveles de tono, encadenadas, simplificadas
//     (Ramer–Douglas–Peucker) y suavizadas como Bézier cúbicas.
//  3. Tramas por tono: hasta tres capas de rayado (0°, +45° y −45° respecto al ángulo base) que solo se
//     dibujan donde la imagen es más oscura que el umbral de cada capa, como en el grabado a buril.

import (
	"bytes"
	"errors"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"math"
)

type lum struct {
	w, h int
	v    []float64
}

func (l *lum) at(x, y float64) float64 {
	xi, yi := int(x), int(y)
	if xi < 0 || yi < 0 || xi >= l.w || yi >= l.h {
		return 1
	}
	return l.v[yi*l.w+xi]
}

// LoadReference decodifica la imagen y la ajusta a la anchura W (máx. altura maxH).
func LoadReference(data []byte, W, maxH float64) (*lum, float64, error) {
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
	w, h := int(W), int(H)
	l := &lum{w: w, h: h, v: make([]float64, w*h)}
	sx, sy := float64(b.Dx())/W, float64(b.Dy())/H
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			x0, y0 := b.Min.X+int(float64(x)*sx), b.Min.Y+int(float64(y)*sy)
			x1, y1 := max(x0+1, b.Min.X+int(float64(x+1)*sx)), max(y0+1, b.Min.Y+int(float64(y+1)*sy))
			sum, n := 0.0, 0.0
			for yy := y0; yy < y1; yy += max(1, (y1-y0)/4) {
				for xx := x0; xx < x1; xx += max(1, (x1-x0)/4) {
					r, g, bb, aa := img.At(xx, yy).RGBA()
					lv := (0.2126*float64(r) + 0.7152*float64(g) + 0.0722*float64(bb)) / 65535
					al := float64(aa) / 65535
					sum += lv*al + (1 - al)
					n++
				}
			}
			l.v[y*w+x] = sum / n
		}
	}
	for pass := 0; pass < 2; pass++ {
		nv := make([]float64, len(l.v))
		for y := 0; y < h; y++ {
			for x := 0; x < w; x++ {
				s, c := 0.0, 0.0
				for dy := -1; dy <= 1; dy++ {
					for dx := -1; dx <= 1; dx++ {
						if xx, yy := x+dx, y+dy; xx >= 0 && yy >= 0 && xx < w && yy < h {
							s += l.v[yy*w+xx]
							c++
						}
					}
				}
				nv[y*w+x] = s / c
			}
		}
		l.v = nv
	}
	return l, H, nil
}

type seg struct{ a, b Pt }

// isolines: marching squares sobre una rejilla de paso «step» píxeles.
func (l *lum) isolines(level, step float64) [][]Pt {
	var segs []seg
	interp := func(p, q Pt, vp, vq float64) Pt { return lerp(p, q, (level-vp)/(vq-vp)) }
	for y := 0.0; y+step < float64(l.h); y += step {
		for x := 0.0; x+step < float64(l.w); x += step {
			p := [4]Pt{{x, y}, {x + step, y}, {x + step, y + step}, {x, y + step}}
			v := [4]float64{l.at(x, y), l.at(x+step, y), l.at(x+step, y+step), l.at(x, y+step)}
			idx := 0
			for k := 0; k < 4; k++ {
				if v[k] < level {
					idx |= 1 << k
				}
			}
			if idx == 0 || idx == 15 {
				continue
			}
			var e []Pt
			for k := 0; k < 4; k++ {
				k2 := (k + 1) % 4
				if (v[k] < level) != (v[k2] < level) {
					e = append(e, interp(p[k], p[k2], v[k], v[k2]))
				}
			}
			if len(e) == 2 {
				segs = append(segs, seg{e[0], e[1]})
			} else if len(e) == 4 {
				segs = append(segs, seg{e[0], e[1]}, seg{e[2], e[3]})
			}
		}
	}
	return chain(segs)
}

func key(p Pt) [2]int64 { return [2]int64{int64(math.Round(p.X * 100)), int64(math.Round(p.Y * 100))} }

func chain(segs []seg) [][]Pt {
	adj := map[[2]int64][]int{}
	for i, s := range segs {
		adj[key(s.a)] = append(adj[key(s.a)], i)
		adj[key(s.b)] = append(adj[key(s.b)], i)
	}
	used := make([]bool, len(segs))
	var out [][]Pt
	for i := range segs {
		if used[i] {
			continue
		}
		used[i] = true
		line := []Pt{segs[i].a, segs[i].b}
		for dir := 0; dir < 2; dir++ {
			for {
				end := line[len(line)-1]
				found := false
				for _, j := range adj[key(end)] {
					if used[j] {
						continue
					}
					used[j] = true
					nx := segs[j].b
					if key(segs[j].b) == key(end) {
						nx = segs[j].a
					}
					line = append(line, nx)
					found = true
					break
				}
				if !found {
					break
				}
			}
			for a, b := 0, len(line)-1; a < b; a, b = a+1, b-1 { // invertir y seguir por el otro extremo
				line[a], line[b] = line[b], line[a]
			}
		}
		out = append(out, line)
	}
	return out
}

func rdp(p []Pt, eps float64) []Pt {
	if len(p) < 3 {
		return p
	}
	a, b := p[0], p[len(p)-1]
	idx, dmax := 0, 0.0
	for i := 1; i < len(p)-1; i++ {
		d := segDist(p[i], a, b)
		if d > dmax {
			idx, dmax = i, d
		}
	}
	if dmax <= eps {
		return []Pt{a, b}
	}
	l := rdp(p[:idx+1], eps)
	r := rdp(p[idx:], eps)
	return append(l[:len(l)-1], r...)
}

func segDist(p, a, b Pt) float64 {
	ab := b.sub(a)
	l2 := ab.X*ab.X + ab.Y*ab.Y
	if l2 == 0 {
		return dist(p, a)
	}
	t := math.Max(0, math.Min(1, ((p.X-a.X)*ab.X+(p.Y-a.Y)*ab.Y)/l2))
	return dist(p, lerp(a, b, t))
}

func polyLen(p []Pt) float64 {
	s := 0.0
	for i := 1; i < len(p); i++ {
		s += dist(p[i-1], p[i])
	}
	return s
}

// Engrave genera el grabado a partir de la luminancia. detail ∈ [0.5, 2] escala la densidad.
func (a *Art) Engrave(l *lum, detail float64, baseAng float64) {
	if detail <= 0 {
		detail = 1
	}
	// contornos
	for _, lv := range []float64{0.32, 0.6} {
		for _, line := range l.isolines(lv, 2) {
			if polyLen(line) < 10/detail {
				continue
			}
			a.Smooth("contorno", 0.75, rdp(line, 0.9))
		}
	}
	// tramas por tono
	layers := []struct {
		ang, thr, sp, w float64
		name            string
	}{
		{baseAng, 0.78, 4.2 / detail, 0.45, "trama-1"},
		{baseAng + math.Pi/4, 0.55, 5 / detail, 0.4, "trama-2"},
		{baseAng - math.Pi/4, 0.32, 5.5 / detail, 0.4, "trama-3"},
	}
	W, H := float64(l.w), float64(l.h)
	for _, ly := range layers {
		d := Pt{math.Cos(ly.ang), math.Sin(ly.ang)}
		n := Pt{-d.Y, d.X}
		diag := math.Hypot(W, H)
		c0 := Pt{W / 2, H / 2}
		for c := -diag / 2; c <= diag/2; c += ly.sp {
			base := c0.add(n.mul(c))
			var run []Pt
			flush := func() {
				if len(run) > 1 && dist(run[0], run[len(run)-1]) > 3 {
					for s := 0; s+1 < len(run); s += 40 {
						e := min(s+40, len(run)-1)
						a.Line(ly.name, ly.w, run[s], run[e])
					}
				}
				run = run[:0]
			}
			for s := -diag / 2; s <= diag/2; s += 1.5 {
				p := base.add(d.mul(s))
				if p.X < 0 || p.Y < 0 || p.X >= W || p.Y >= H || l.at(p.X, p.Y) >= ly.thr {
					flush()
					continue
				}
				run = append(run, p)
			}
			flush()
		}
	}
}
