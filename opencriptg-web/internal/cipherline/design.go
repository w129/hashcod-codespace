package cipherline

// Diseño vectorial → grabado CipherLine. Recibe los trazados de un diseño (hecho en VectorCraft, u otro
// editor, y normalizado en la interfaz con Paper.js a curvas Bézier cúbicas absolutas en el lienzo de
// 600 px de ancho) y aplica el proceso de CipherLine: los contornos pasan a trazos Bézier y los rellenos se
// convierten en tramas de grabado cuya densidad depende del tono y cuyo ángulo se deriva del código
// (reproducible: el mismo diseño con el mismo código da la misma obra).

import (
	"errors"
	"math"
)

// DesignPath es un trazado del diseño: curvas cúbicas [x0,y0,x1,y1,x2,y2,x3,y3] en coordenadas del lienzo.
type DesignPath struct {
	Cubics [][8]float64 `json:"c"`
	Closed bool         `json:"z"`
	Fill   bool         `json:"f"`
	Tone   float64      `json:"t"` // luminancia del relleno: 0 negro … 1 blanco
	Stroke bool         `json:"s"`
	Width  float64      `json:"w"` // grosor del contorno en px del lienzo
}

// Design es el diseño completo.
type Design struct {
	Height float64      `json:"h"`
	Paths  []DesignPath `json:"paths"`
}

const (
	maxDesignPaths  = 4000
	maxDesignCubics = 60000
)

// FromDesign construye la obra a partir del diseño. detail (0,5–2) escala la densidad de las tramas y
// baseAng (radianes) gira todas las tramas.
func (a *Art) FromDesign(d *Design, detail, baseAng float64) error {
	if d == nil || len(d.Paths) == 0 {
		return errors.New("el diseño está vacío: dibuja algo antes de grabar")
	}
	if len(d.Paths) > maxDesignPaths {
		return errors.New("el diseño tiene demasiados trazados (máx. 4000)")
	}
	total := 0
	for _, p := range d.Paths {
		total += len(p.Cubics)
	}
	if total > maxDesignCubics {
		return errors.New("el diseño es demasiado complejo (máx. 60.000 curvas)")
	}
	if detail <= 0 {
		detail = 1
	}
	detail = math.Max(0.5, math.Min(2, detail))
	r := newRng(a.KD, "design")
	ok := func(v float64) bool { return !math.IsNaN(v) && !math.IsInf(v, 0) && v > -2000 && v < 4000 }
	for i, p := range d.Paths {
		if len(p.Cubics) == 0 {
			continue
		}
		valid := true
		for _, c := range p.Cubics {
			for _, v := range c {
				if !ok(v) {
					valid = false
				}
			}
		}
		if !valid {
			continue
		}
		// 1 · rellenos → tramas (el proceso de grabado de CipherLine)
		if p.Fill && p.Closed {
			poly := flattenDesign(p.Cubics, 6)
			tone := math.Max(0, math.Min(1, p.Tone))
			dark := 1 - tone
			if dark > 0.06 && len(poly) >= 3 && polyArea(poly) > 4 {
				// separación: tonos oscuros → líneas más juntas; derivada del código para cada forma
				sp := (2.2 + 9*tone) / detail
				ang := baseAng + (r.f()-0.5)*math.Pi*0.9 + float64(i%7)*0.13
				w := 0.45 + 0.35*dark
				a.hatch(poly, ang, sp, "trama-1", w, 0, r, 0)
				if dark > 0.45 {
					a.hatch(poly, ang+math.Pi/2.4, sp*1.25, "trama-2", w*0.9, 0, r, 0)
				}
				if dark > 0.78 {
					a.hatch(poly, ang-math.Pi/3.3, sp*1.5, "trama-3", w*0.85, 0, r, 0)
				}
			}
		}
		// 2 · contornos → trazos Bézier (rellenos sin trazo también llevan un contorno fino)
		if p.Stroke || p.Fill || !p.Closed {
			w := p.Width
			if !p.Stroke {
				w = 0.6
			}
			w = math.Max(0.35, math.Min(4, w))
			for _, c := range p.Cubics {
				a.Add("contorno", w, [4]Pt{{c[0], c[1]}, {c[2], c[3]}, {c[4], c[5]}, {c[6], c[7]}})
			}
		}
	}
	if len(a.Strokes) == 0 {
		return errors.New("el diseño no tiene trazos visibles")
	}
	return nil
}

func flattenDesign(cs [][8]float64, n int) []Pt {
	var out []Pt
	for _, c := range cs {
		pts := sampleCubic([4]Pt{{c[0], c[1]}, {c[2], c[3]}, {c[4], c[5]}, {c[6], c[7]}}, n)
		if len(out) > 0 {
			pts = pts[1:]
		}
		out = append(out, pts...)
	}
	return out
}

func polyArea(p []Pt) float64 {
	s := 0.0
	for i := range p {
		q := p[(i+1)%len(p)]
		s += p[i].X*q.Y - q.X*p[i].Y
	}
	return math.Abs(s) / 2
}
