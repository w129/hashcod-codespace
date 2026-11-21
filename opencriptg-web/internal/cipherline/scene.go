package cipherline

// Structural Drawing Engine + Engraving & Hatching Engine.
// Las escenas se construyen con primitivas arquitectónicas (pabellón con tejado curvo, puente con baranda,
// pilares de ladrillo, rocas, árboles, montañas y agua con reflejos), de atrás hacia delante: cada objeto
// registra su silueta y oculta los trazos de lo que queda detrás. La composición (posiciones, tamaños,
// número de elementos) se deriva de K_D, así cada código produce una obra distinta y reproducible.

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/binary"
	"math"
	"sort"
)

// rng: flujo determinista HMAC-SHA256(K_D ‖ etiqueta, "layout" ‖ contador).
type rng struct {
	kd  []byte
	ctr uint64
	buf []byte
}

func newRng(kd []byte, label string) *rng { return &rng{kd: append(append([]byte{}, kd...), label...)} }

func (r *rng) f() float64 {
	if len(r.buf) < 8 {
		m := hmac.New(sha256.New, r.kd)
		var c [8]byte
		binary.BigEndian.PutUint64(c[:], r.ctr)
		r.ctr++
		m.Write([]byte("layout"))
		m.Write(c[:])
		r.buf = m.Sum(nil)
	}
	v := binary.BigEndian.Uint64(r.buf[:8])
	r.buf = r.buf[8:]
	return float64(v>>11) / float64(1<<53)
}

func (r *rng) rg(a, b float64) float64 { return a + (b-a)*r.f() }
func (r *rng) n(a, b int) int          { return a + int(r.f()*float64(b-a+1)) }

func rf(r *rng) float64 {
	if r == nil {
		return 0.5
	}
	return r.f()
}

// ── Tramas ──

// hatch rellena el polígono con líneas paralelas de ángulo ang (rad) y separación sp.
func (a *Art) hatch(poly []Pt, ang, sp float64, layer string, w float64, maxLen float64, r *rng, gapProb float64) {
	if len(poly) < 3 || sp <= 0 {
		return
	}
	n := Pt{-math.Sin(ang), math.Cos(ang)}
	d := Pt{math.Cos(ang), math.Sin(ang)}
	lo, hi := math.Inf(1), math.Inf(-1)
	for _, p := range poly {
		c := p.X*n.X + p.Y*n.Y
		lo, hi = math.Min(lo, c), math.Max(hi, c)
	}
	off := sp * 0.5
	if r != nil {
		off = r.f() * sp
	}
	for c := lo + off; c <= hi; c += sp {
		var ts []float64
		for i := range poly {
			p, q := poly[i], poly[(i+1)%len(poly)]
			cp, cq := p.X*n.X+p.Y*n.Y, q.X*n.X+q.Y*n.Y
			if (cp-c)*(cq-c) < 0 || (cp == c && cq != c) {
				x := lerp(p, q, (c-cp)/(cq-cp))
				ts = append(ts, x.X*d.X+x.Y*d.Y)
			}
		}
		sort.Float64s(ts)
		base := n.mul(c)
		for i := 0; i+1 < len(ts); i += 2 {
			s0, s1 := ts[i]+0.5, ts[i+1]-0.5
			for s0 < s1 {
				e := s1
				if maxLen > 0 && e-s0 > maxLen {
					e = s0 + maxLen*(0.6+0.4*rf(r))
				}
				if r == nil || r.f() >= gapProb {
					a.Line(layer, w, base.add(d.mul(s0)), base.add(d.mul(e)))
				}
				s0 = e + 2 + 3*rf(r)
			}
		}
	}
}

func rect(x0, y0, x1, y1 float64) []Pt { return []Pt{{x0, y0}, {x1, y0}, {x1, y1}, {x0, y1}} }

func (a *Art) outline(layer string, w float64, poly []Pt) {
	for i := range poly {
		a.Line(layer, w, poly[i], poly[(i+1)%len(poly)])
	}
}

func (a *Art) closedSmooth(layer string, w float64, p []Pt) {
	n := len(p)
	for i := 0; i < n; i++ {
		p0, p1, p2, p3 := p[(i-1+n)%n], p[i], p[(i+1)%n], p[(i+2)%n]
		a.Add(layer, w, [4]Pt{p1, p1.add(p2.sub(p0).mul(1.0 / 6)), p2.sub(p3.sub(p1).mul(1.0 / 6)), p2})
	}
}

func sampleCubic(cp [4]Pt, n int) []Pt {
	out := make([]Pt, n+1)
	for k := 0; k <= n; k++ {
		out[k] = bez(cp, float64(k)/float64(n))
	}
	return out
}

func reverse(p []Pt) []Pt {
	q := make([]Pt, len(p))
	for i := range p {
		q[len(p)-1-i] = p[i]
	}
	return q
}

// ── Primitivas arquitectónicas ──

// roof: tejado con aleros levantados, cumbrera, tejas, sombra bajo el alero y remate. Devuelve la silueta.
func (a *Art) roof(cx, yEave, half, rise float64) []Pt {
	L := Pt{cx - half, yEave - rise*0.24}
	R := Pt{cx + half, yEave - rise*0.24}
	eave := [4]Pt{L, {cx - half*0.55, yEave + 6}, {cx + half*0.55, yEave + 6}, R}
	eave2 := [4]Pt{L.add(Pt{4, 5}), {cx - half*0.55, yEave + 12}, {cx + half*0.55, yEave + 12}, R.add(Pt{-4, 5})}
	rl, rr := Pt{cx - half*0.2, yEave - rise}, Pt{cx + half*0.2, yEave - rise}
	lt := [4]Pt{rl, {cx - half*0.45, yEave - rise*0.55}, {cx - half*0.78, yEave - rise*0.22}, L}
	rt := [4]Pt{rr, {cx + half*0.45, yEave - rise*0.55}, {cx + half*0.78, yEave - rise*0.22}, R}
	sil := append(append(append([]Pt{}, sampleCubic(lt, 10)...), reverse(sampleCubic(eave2, 14))[1:]...), reverse(sampleCubic(rt, 10))...)
	a.Add("arquitectura", 1.1, eave)
	a.Add("arquitectura", 0.8, eave2)
	a.Line("arquitectura", 1.2, rl, rr)
	a.Line("arquitectura", 0.8, rl.add(Pt{-2, -3}), rr.add(Pt{2, -3}))
	a.Add("arquitectura", 1.1, lt)
	a.Add("arquitectura", 1.1, rt)
	// sombra densa bajo el alero
	under := append(sampleCubic(eave, 14), reverse(sampleCubic(eave2, 14))...)
	a.hatch(under, -0.12, 1.25, "sombra", 0.4, 0, nil, 0)
	// tejas
	nt := int(half / 3.6)
	for k := 1; k < 2*nt; k++ {
		t := float64(k) / float64(2*nt)
		bot := bez(eave, t)
		var top Pt
		switch {
		case bot.X < rl.X:
			top = bez(lt, 1-(bot.X-L.X)/(rl.X-L.X))
		case bot.X > rr.X:
			top = bez(rt, (bot.X-rr.X)/(R.X-rr.X))
		default:
			top = Pt{bot.X, rl.Y}
		}
		a.Line("tejas", 0.42, top.add(Pt{0, 1.5}), bot.add(Pt{0, -1.2}))
	}
	a.Line("arquitectura", 0.9, Pt{cx, yEave - rise - 3}, Pt{cx, yEave - rise - 15})
	a.closedSmooth("arquitectura", 0.8, []Pt{{cx - 3.5, yEave - rise - 15}, {cx, yEave - rise - 21}, {cx + 3.5, yEave - rise - 15}, {cx, yEave - rise - 12}})
	return sil
}

// pavilion: columnas, viga, celosía y tejado (1 o 2 pisos), con siluetas que ocultan lo de detrás.
func (a *Art) pavilion(cx, base, w, h float64, tiers int) {
	a.Group()
	by := base - h
	for _, c := range []float64{-0.42, -0.14, 0.14, 0.42} {
		x := cx + c*w
		col := rect(x-3, by, x+3, base)
		a.Line("arquitectura", 1.0, Pt{x - 3, base}, Pt{x - 3, by})
		a.Line("arquitectura", 1.0, Pt{x + 3, base}, Pt{x + 3, by})
		a.hatch(rect(x+0.5, by, x+3, base), math.Pi/2, 1.3, "sombra", 0.35, 0, nil, 0)
		a.Occlude(col)
	}
	beam := rect(cx-0.5*w, by-12, cx+0.5*w, by)
	a.outline("arquitectura", 1.0, beam)
	a.Line("arquitectura", 0.6, Pt{cx - 0.5*w, by - 6}, Pt{cx + 0.5*w, by - 6})
	a.hatch(rect(cx-0.5*w, by-6, cx+0.5*w, by), 0, 1.6, "sombra", 0.35, 0, nil, 0)
	a.Occlude(beam)
	for _, c := range [][2]float64{{-0.42, -0.14}, {0.14, 0.42}} {
		x0, x1 := cx+c[0]*w+3, cx+c[1]*w-3
		fr := rect(x0, by, x1, by+11)
		a.outline("arquitectura", 0.55, fr)
		for x := x0 + 5; x < x1-2; x += 5 {
			a.Line("detalle", 0.35, Pt{x, by}, Pt{x, by + 11})
		}
		a.Occlude(fr)
	}
	a.Occlude(a.roof(cx, by-12, w*0.7, w*0.36))
	if tiers > 1 {
		top := by - 12 - w*0.36
		wall := rect(cx-0.22*w, top-h*0.36, cx+0.22*w, top+4)
		a.Group()
		a.outline("arquitectura", 0.9, wall)
		a.hatch(wall, math.Pi/2, 2.2, "sombra", 0.35, 0, nil, 0)
		for x := cx - 0.16*w; x < cx+0.16*w; x += 0.08 * w {
			a.outline("detalle", 0.4, rect(x, top-h*0.28, x+0.05*w, top-h*0.08))
		}
		a.Occlude(wall)
		a.Occlude(a.roof(cx, top-h*0.36, w*0.42, w*0.24))
	}
}

// hall: edificio de fondo con ventanas y tejado.
func (a *Art) hall(x0, x1, base, h float64) {
	a.Group()
	wall := rect(x0, base-h, x1, base)
	a.outline("arquitectura", 0.9, wall)
	cols := int((x1 - x0) / 36)
	for k := 0; k < cols; k++ {
		xa := x0 + (x1-x0)*float64(k)/float64(cols)
		xb := x0 + (x1-x0)*float64(k+1)/float64(cols)
		if k > 0 {
			a.Line("arquitectura", 0.7, Pt{xa, base - h}, Pt{xa, base})
		}
		win := rect(xa+7, base-h*0.78, xb-7, base-h*0.38)
		a.outline("arquitectura", 0.55, win)
		for g := 1; g < 3; g++ {
			x := xa + 7 + (xb-xa-14)*float64(g)/3
			a.Line("detalle", 0.35, Pt{x, base - h*0.78}, Pt{x, base - h*0.38})
		}
		a.Line("detalle", 0.35, Pt{xa + 7, base - h*0.58}, Pt{xb - 7, base - h*0.58})
		a.hatch(rect(xa+7, base-h*0.78, xb-7, base-h*0.7), 0, 1.5, "sombra", 0.3, 0, nil, 0)
	}
	a.hatch(rect(x0, base-h, x1, base-h*0.86), 0, 1.8, "sombra", 0.35, 0, nil, 0)
	a.Occlude(wall)
	a.Occlude(a.roof((x0+x1)/2, base-h, (x1-x0)*0.6, (x1-x0)*0.22))
}

// conifer: árbol alto por pisos de follaje con agujas.
func (a *Art) conifer(cx, base, h float64, r *rng) {
	a.Group()
	a.Line("árboles", 0.8, Pt{cx - 2, base}, Pt{cx - 1, base - h*0.3})
	a.Line("árboles", 0.8, Pt{cx + 2, base}, Pt{cx + 1, base - h*0.3})
	tiers := int(h / 15)
	type tier struct {
		y, hw float64
	}
	var ts []tier
	for k := 0; k < tiers; k++ {
		f := float64(k) / float64(tiers)
		ts = append(ts, tier{base - h*0.18 - f*h*0.82, (1 - f*0.92) * h * 0.17 * (0.85 + 0.3*r.f())})
	}
	for k := len(ts) - 1; k >= 0; k-- { // de arriba abajo: los pisos inferiores tapan a los superiores
		t := ts[k]
		top := Pt{cx, t.y - 18}
		lc := [4]Pt{top, {cx - t.hw*0.3, t.y - 9}, {cx - t.hw*0.75, t.y - 2}, {cx - t.hw, t.y + 4}}
		rc := [4]Pt{top, {cx + t.hw*0.3, t.y - 9}, {cx + t.hw*0.75, t.y - 2}, {cx + t.hw, t.y + 4}}
		a.Group()
		a.Add("árboles", 0.65, lc)
		a.Add("árboles", 0.65, rc)
		var bottom []Pt
		for x := cx - t.hw; x <= cx+t.hw; x += 3 {
			yy := t.y + 4 - 3*math.Abs(math.Sin((x-cx)/3)) - 2*(1-math.Abs(x-cx)/t.hw)
			bottom = append(bottom, Pt{x, yy})
			a.Line("árboles", 0.35, Pt{x, yy - 5 - 4*(1-math.Abs(x-cx)/t.hw)}, Pt{x + r.rg(-0.6, 0.6), yy + r.f()*2})
		}
		a.Smooth("árboles", 0.45, bottom)
		a.Occlude(append(append(sampleCubic(lc, 6), reverse(bottom)...), reverse(sampleCubic(rc, 6))...))
	}
}

// broadleaf: árbol de copa con nubes festoneadas y textura de hojas.
func (a *Art) broadleaf(cx, base, h float64, r *rng) {
	a.Group()
	trunk := []Pt{{cx - 7, base}, {cx + 7, base}, {cx + 5, base - h*0.45}, {cx - 5, base - h*0.45}}
	a.Add("árboles", 1.1, [4]Pt{{cx - 7, base}, {cx - 5, base - h*0.2}, {cx - 9, base - h*0.35}, {cx - 18, base - h*0.52}})
	a.Add("árboles", 1.1, [4]Pt{{cx + 7, base}, {cx + 5, base - h*0.2}, {cx + 11, base - h*0.35}, {cx + 22, base - h*0.5}})
	a.hatch(trunk, math.Pi/2.4, 1.8, "sombra", 0.35, 0, nil, 0)
	a.Occlude(trunk)
	clusters := r.n(5, 7)
	type cl struct{ x, y, r float64 }
	var cs []cl
	for c := 0; c < clusters; c++ {
		ang := math.Pi * (0.08 + 0.84*float64(c)/float64(clusters-1))
		cs = append(cs, cl{cx - math.Cos(ang)*h*0.3, base - h*0.66 - math.Sin(ang)*h*0.18 + r.rg(-8, 8), h * r.rg(0.13, 0.19)})
	}
	sort.Slice(cs, func(i, j int) bool { return cs[i].y < cs[j].y })
	for _, c := range cs {
		a.Group()
		var pts []Pt
		n := 12
		for k := 0; k < n; k++ {
			t := 2 * math.Pi * float64(k) / float64(n)
			rr := c.r * (0.88 + 0.2*r.f())
			pts = append(pts, Pt{c.x + math.Cos(t)*rr, c.y + math.Sin(t)*rr*0.72})
		}
		for k := 0; k < n; k++ { // festón: pequeños arcos entre puntos
			p, q := pts[k], pts[(k+1)%n]
			m := lerp(p, q, 0.5)
			out := m.sub(Pt{c.x, c.y})
			l := math.Hypot(out.X, out.Y)
			bulge := out.mul(3.5 / l)
			a.Add("árboles", 0.7, [4]Pt{p, lerp(p, q, 0.25).add(bulge), lerp(p, q, 0.75).add(bulge), q})
		}
		for k := 0; k < int(c.r*1.4); k++ {
			t := r.f() * 2 * math.Pi
			rr := c.r * math.Sqrt(r.f()) * 0.82
			p := Pt{c.x + math.Cos(t)*rr, c.y + math.Sin(t)*rr*0.7}
			s := 3 + 2*r.f()
			a.Add("árboles", 0.4, [4]Pt{p, p.add(Pt{s * 0.4, -s * 0.5}), p.add(Pt{s * 0.8, -s * 0.3}), p.add(Pt{s, s * 0.3})})
		}
		var sh []Pt // sombra inferior derecha de la nube
		for k := 0; k <= 8; k++ {
			t := -0.2 + math.Pi*0.9*float64(k)/8
			sh = append(sh, Pt{c.x + math.Cos(t)*c.r*0.8, c.y + math.Sin(t)*c.r*0.55})
		}
		a.hatch(sh, -math.Pi/4, 2.2, "sombra", 0.3, 0, r, 0.15)
		a.Occlude(pts)
	}
}

func (a *Art) mountains(y0, x0, x1, peak float64, r *rng) {
	a.Group()
	var pts []Pt
	n := 8
	for k := 0; k <= n; k++ {
		x := x0 + (x1-x0)*float64(k)/float64(n)
		f := math.Sin(math.Pi * float64(k) / float64(n))
		pts = append(pts, Pt{x, y0 - peak*f*(0.75+0.35*r.f())})
	}
	a.Smooth("fondo", 0.5, pts)
	poly := append(append([]Pt{}, pts...), Pt{x1, y0}, Pt{x0, y0})
	a.hatch(poly, math.Pi/2, 4.2, "fondo", 0.25, 16, r, 0.35)
	a.Occlude(poly)
}

func (a *Art) rock(cx, cy, rad float64, r *rng) {
	a.Group()
	var pts []Pt
	for k := 0; k < 9; k++ {
		t := 2*math.Pi*float64(k)/9 + r.rg(-0.18, 0.18)
		rr := rad * r.rg(0.82, 1.1)
		pts = append(pts, Pt{cx + math.Cos(t)*rr, cy + math.Sin(t)*rr*0.66})
	}
	a.closedSmooth("rocas", 1.0, pts)
	var sh []Pt
	for k := 0; k <= 10; k++ {
		t := -0.35 + math.Pi*1.05*float64(k)/10
		sh = append(sh, Pt{cx + math.Cos(t)*rad*0.86, cy + math.Sin(t)*rad*0.56})
	}
	a.hatch(sh, -math.Pi/5, 1.8, "sombra", 0.35, 0, nil, 0)
	a.Add("rocas", 0.5, [4]Pt{{cx - rad*0.55, cy - rad*0.12}, {cx - rad*0.2, cy - rad*0.34}, {cx + rad*0.15, cy - rad*0.3}, {cx + rad*0.45, cy - rad*0.1}})
	a.Occlude(pts)
}

func (a *Art) pier(x0, x1, y0, y1 float64) {
	a.Group()
	a.outline("arquitectura", 1.2, rect(x0, y0, x1, y1))
	row := 0
	for y := y0 + 8; y < y1; y += 8 {
		a.Line("ladrillo", 0.5, Pt{x0, y}, Pt{x1, y})
		off := 0.0
		if row%2 == 1 {
			off = 9
		}
		for x := x0 + off + 18; x < x1-2; x += 18 {
			a.Line("ladrillo", 0.45, Pt{x, y - 8}, Pt{x, y})
		}
		row++
	}
	a.hatch(rect(x0, y0, x0+(x1-x0)*0.28, y1), math.Pi/4, 2, "sombra", 0.35, 0, nil, 0)
	a.Occlude(rect(x0, y0, x1, y1))
}

// water: líneas horizontales rotas; donde hay reflejos (siluetas reflejadas), trazos cortos y densos.
func (a *Art) water(yTop, yBot float64, refl [][]Pt, r *rng) {
	a.Group()
	inRefl := func(p Pt) bool {
		for _, poly := range refl {
			if inPoly(p, poly) {
				return true
			}
		}
		return false
	}
	sp := 4.2
	for y := yTop + 3; y < yBot; y += sp {
		x := r.rg(-20, 10)
		for x < a.P.W {
			yy := y + r.rg(-0.8, 0.8)
			l := r.rg(14, 90) * (1 + (y-yTop)/(yBot-yTop))
			gap := r.rg(5, 26)
			x1 := math.Min(x+l, a.P.W)
			if !inRefl(Pt{(x + x1) / 2, yy}) && r.f() > 0.18 {
				a.Add("agua", 0.45, [4]Pt{{x, yy}, {x + (x1-x)/3, yy - r.rg(0, 1)}, {x + 2*(x1-x)/3, yy + r.rg(0, 1)}, {x1, yy + r.rg(-0.5, 0.5)}})
			}
			x = x1 + gap
		}
		sp = math.Min(11, sp*1.03)
	}
}

// reflect dibuja el reflejo de una silueta: trazos horizontales cortos y densos que se aclaran con la profundidad.
func (a *Art) reflect(poly []Pt, yTop float64, r *rng) {
	y0, y1 := math.Inf(1), math.Inf(-1)
	x0, x1 := math.Inf(1), math.Inf(-1)
	for _, p := range poly {
		y0, y1, x0, x1 = math.Min(y0, p.Y), math.Max(y1, p.Y), math.Min(x0, p.X), math.Max(x1, p.X)
	}
	for y := y0 + 1; y < y1; y += 2.6 {
		fade := (y - yTop) / math.Max(1, y1-yTop)
		for x := x0 + r.rg(0, 4); x < x1; {
			l := r.rg(4, 15) * (1 - 0.4*fade)
			gap := r.rg(1.2, 3.5) + 9*fade*fade*r.f()
			p := Pt{x + l/2, y}
			if inPoly(p, poly) && r.f() > fade*0.55 {
				yy := y + r.rg(-0.5, 0.5)
				a.Add("reflejo", 0.55, [4]Pt{{x, yy}, {x + l/3, yy - 0.6}, {x + 2*l/3, yy + 0.6}, {x + l, yy}})
			}
			x += l + gap
		}
	}
}

// mirror refleja un polígono respecto a la línea del agua y lo recorta en altura.
func mirror(poly []Pt, yw, maxDepth float64) []Pt {
	out := make([]Pt, len(poly))
	for i, p := range poly {
		out[i] = Pt{p.X, math.Min(yw+(yw-p.Y)*0.85, yw+maxDepth)}
	}
	return out
}

// Scene construye la composición elegida.
func (a *Art) Scene(kind string) {
	r := newRng(a.KD, "scene:"+kind)
	W, H := a.P.W, a.P.H
	switch kind {
	case "templo":
		a.mountains(470, -20, W*0.55, 170, r)
		a.mountains(480, W*0.4, W+20, 130, r)
		a.conifer(r.rg(50, 80), 540, r.rg(260, 300), r)
		a.conifer(r.rg(520, 560), 540, r.rg(230, 270), r)
		cx := W/2 + r.rg(-20, 20)
		a.pavilion(cx, 520, 270, 130, 2)
		a.broadleaf(r.rg(100, 130), 600, 210, r)
		a.Group()
		plat := rect(cx-180, 520, cx+180, 548)
		a.outline("arquitectura", 1.2, plat)
		a.hatch(rect(cx-180, 538, cx+180, 548), 0, 1.6, "sombra", 0.35, 0, nil, 0)
		for x := cx - 180 + 20; x < cx+180; x += 20 {
			a.Line("ladrillo", 0.45, Pt{x, 520}, Pt{x, 538})
		}
		a.Occlude(plat)
		for k := 0; k < 7; k++ {
			y := 548 + float64(k)*10
			hw := 64 + float64(k)*9
			st := rect(cx-hw, y, cx+hw, y+10)
			a.Group()
			a.outline("arquitectura", 0.9, st)
			a.hatch(rect(cx-hw, y+6, cx+hw, y+10), 0, 1.3, "sombra", 0.3, 0, nil, 0)
			a.Occlude(st)
		}
		a.Group()
		vp := Pt{cx, 470} // punto de fuga del patio
		for k := -9; k <= 9; k++ {
			bx := cx + float64(k)*70
			p0 := lerp(vp, Pt{bx, H}, (618-vp.Y)/(H-vp.Y))
			a.Line("suelo", 0.5, p0, Pt{bx, H})
		}
		for y, step := 618.0, 9.0; y < H; y, step = y+step, step*1.18 {
			a.Line("suelo", 0.5, Pt{0, y}, Pt{W, y})
		}
		a.hatch([]Pt{{0, 618}, {W, 618}, {W, 640}, {0, 640}}, 0, 2.6, "sombra", 0.3, 0, r, 0.2)
		for i := 0; i < 6; i++ {
			a.rock(r.rg(30, W-30), r.rg(660, 760), r.rg(16, 30), r)
		}
	case "lago":
		a.mountains(440, -30, W*0.62, 230, r)
		a.mountains(450, W*0.35, W+30, 170, r)
		a.conifer(r.rg(420, 450), 470, r.rg(220, 260), r)
		a.conifer(r.rg(490, 520), 475, r.rg(170, 210), r)
		a.broadleaf(r.rg(550, 580), 485, 190, r)
		px := r.rg(150, 210)
		a.pavilion(px, 455, 170, 95, 2)
		var refl [][]Pt
		refl = append(refl, mirror([]Pt{{px - 120, 470}, {px - 95, 300}, {px, 230}, {px + 95, 300}, {px + 120, 470}}, 500, 240),
			mirror([]Pt{{395, 480}, {430, 260}, {470, 300}, {505, 290}, {600, 300}, {600, 480}}, 500, 220))
		for i := 0; i < 9; i++ {
			a.rock(px+r.rg(-110, 110), 485+r.rg(-6, 22), r.rg(18, 34), r)
		}
		a.water(500, H-16, refl, r)
		for _, p := range refl {
			a.reflect(p, 500, r)
		}
	default: // puente
		yw := 548.0
		a.mountains(400, -20, W*0.55, 140, r)
		a.mountains(405, W*0.42, W+20, 110, r)
		a.conifer(r.rg(55, 80), 450, r.rg(290, 330), r)
		a.conifer(r.rg(165, 195), 450, r.rg(230, 260), r)
		hx := r.rg(330, 350)
		a.hall(hx, W-12, 440, r.rg(140, 160))
		a.pavilion(r.rg(258, 282), 432, 96, 76, 2)
		a.broadleaf(r.rg(505, 535), 452, 250, r)
		deck := func(x float64) float64 { return 458 - 12*math.Sin(math.Pi*x/W) }
		p1, p2 := r.rg(62, 82), r.rg(268, 292)
		pav1, pav2 := r.rg(112, 138), r.rg(338, 362)
		a.pavilion(pav1, deck(pav1)-1, 160, 84, 1)
		a.pavilion(pav2, deck(pav2)-1, 140, 78, 1)
		// baranda y tablero
		a.Group()
		var top, bot, rail1, rail2, under []Pt
		for x := 0.0; x <= W+0.1; x += W / 16 {
			top = append(top, Pt{x, deck(x)})
			bot = append(bot, Pt{x, deck(x) + 28})
			rail1 = append(rail1, Pt{x, deck(x) - 38})
			rail2 = append(rail2, Pt{x, deck(x) - 24})
		}
		a.Smooth("arquitectura", 1.3, top)
		a.Smooth("arquitectura", 1.3, bot)
		a.Smooth("arquitectura", 1.0, rail1)
		a.Smooth("arquitectura", 0.8, rail2)
		for x := 20.0; x < W; x += 24 {
			a.Line("ladrillo", 0.5, Pt{x, deck(x) + 2}, Pt{x, deck(x) + 26})
		}
		a.Smooth("ladrillo", 0.45, func() []Pt {
			var p []Pt
			for _, q := range top {
				p = append(p, q.add(Pt{0, 14}))
			}
			return p
		}())
		a.Occlude(append(append([]Pt{}, top...), reverse(bot)...))
		for x := 8.0; x < W; x += 50 {
			a.Group()
			post := rect(x, deck(x)-44, x+8, deck(x))
			a.outline("arquitectura", 0.9, post)
			a.hatch(rect(x+4, deck(x)-44, x+8, deck(x)), math.Pi/2, 1.4, "sombra", 0.3, 0, nil, 0)
			a.closedSmooth("arquitectura", 0.7, []Pt{{x - 1, deck(x) - 44}, {x + 4, deck(x) - 50}, {x + 9, deck(x) - 44}, {x + 4, deck(x) - 42}})
			panel := rect(x+13, deck(x)-21, x+45, deck(x)-4)
			a.outline("detalle", 0.5, panel)
			a.Add("detalle", 0.4, [4]Pt{{x + 17, deck(x) - 6}, {x + 22, deck(x) - 19}, {x + 36, deck(x) - 19}, {x + 41, deck(x) - 6}})
			a.Occlude(post)
		}
		a.Group()
		for x := 0.0; x <= W+0.1; x += W / 16 {
			under = append(under, Pt{x, deck(x) + 28})
		}
		under = append(under, Pt{W, deck(W) + 38}, Pt{0, deck(0) + 38})
		a.hatch(under, 0.03, 1.2, "sombra", 0.45, 0, nil, 0)
		a.pier(p1, p1+60, deck(p1)+38, yw+6)
		a.pier(p2, p2+64, deck(p2)+38, yw+6)
		a.Group()
		a.hatch([]Pt{{0, 480}, {48, 488}, {30, 560}, {0, 560}}, -math.Pi/3, 2, "suelo", 0.4, 0, nil, 0)
		for i := 0; i < r.n(8, 10); i++ {
			a.rock(r.rg(372, 520), r.rg(512, 572), r.rg(18, 34), r)
		}
		refl := [][]Pt{mirror(rect(p1, 480, p1+60, yw), yw, 200), mirror(rect(p2, 480, p2+64, yw), yw, 200),
			mirror(rect(pav1-90, 340, pav1+90, 480), yw, 160), mirror(rect(pav2-80, 345, pav2+80, 480), yw, 150), mirror(rect(380, 470, 530, yw), yw, 110)}
		a.water(yw, H-14, refl, r)
		for _, p := range refl {
			a.reflect(p, yw, r)
		}
	}
}
