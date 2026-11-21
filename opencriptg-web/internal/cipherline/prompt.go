package cipherline

// Prompt to Engraving: una descripción en español se convierte en un plan de escena (objetos, cantidades,
// posiciones, tamaños y pisos) y el motor estructural la dibuja. Funciona sin conexión: no usa un modelo de
// IA, sino un analizador con vocabulario de arquitectura y paisaje; devuelve qué entendió y qué no.

import (
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

type PlanItem struct {
	Kind  string  `json:"kind"`
	Label string  `json:"label"`
	Count int     `json:"count"`
	Pos   string  `json:"pos"`   // izquierda | centro | derecha | ""
	Depth string  `json:"depth"` // fondo | medio | delante
	Size  float64 `json:"size"`  // 0.75 pequeño · 1 normal · 1.3 grande
	Tiers int     `json:"tiers,omitempty"`
	Arch  bool    `json:"arch,omitempty"`
	Text  string  `json:"text"`
}

type Plan struct {
	Items     []PlanItem `json:"items"`
	Unknown   []string   `json:"unknown"`
	Water     string     `json:"water"` // lago | río | ""
	Night     bool       `json:"night"`
	Mountains bool       `json:"mountains"`
}

var vocab = []struct {
	kind, label string
	words       []string
}{
	{"puente", "Puente", []string{"puente", "puentes", "pasarela", "pasarelas"}},
	{"pagoda", "Pagoda", []string{"pagoda", "pagodas", "torre", "torres"}},
	{"pabellon", "Pabellón", []string{"pabellon", "pabellones", "glorieta", "glorietas", "kiosco", "quiosco", "kioscos", "quioscos", "cenador"}},
	{"templo", "Templo", []string{"templo", "templos", "santuario", "santuarios", "palacio", "palacios"}},
	{"edificio", "Edificio", []string{"edificio", "edificios", "salon", "salones", "casa", "casas", "hall", "casona"}},
	{"pino", "Pino", []string{"pino", "pinos", "abeto", "abetos", "cipres", "cipreses", "conifera", "coniferas"}},
	{"arbol", "Árbol", []string{"arbol", "arboles", "arce", "arces", "sauce", "sauces", "cerezo", "cerezos", "roble", "robles"}},
	{"roca", "Rocas", []string{"roca", "rocas", "piedra", "piedras", "penasco", "penascos", "peñasco"}},
	{"montana", "Montañas", []string{"montana", "montanas", "monte", "montes", "colina", "colinas", "sierra", "cordillera"}},
	{"lago", "Lago", []string{"lago", "lagos", "estanque", "estanques", "agua", "mar", "laguna"}},
	{"rio", "Río", []string{"rio", "rios", "arroyo", "canal"}},
	{"farol", "Farol de piedra", []string{"farol", "faroles", "linterna", "linternas", "lampara", "lamparas"}},
	{"barca", "Barca", []string{"barca", "barcas", "bote", "botes", "barco", "barcos", "sampan", "canoa", "canoas"}},
	{"torii", "Torii", []string{"torii", "portal", "portales", "puerta", "puertas", "arco", "porton"}},
	{"nube", "Nubes", []string{"nube", "nubes"}},
	{"ave", "Aves", []string{"ave", "aves", "pajaro", "pajaros", "grulla", "grullas", "golondrina", "golondrinas", "gaviota", "gaviotas"}},
	{"sol", "Sol", []string{"sol", "amanecer", "atardecer"}},
	{"luna", "Luna", []string{"luna", "noche", "nocturno", "nocturna"}},
	{"escalera", "Escaleras", []string{"escalera", "escaleras", "escalones", "escalinata"}},
}

var numWords = map[string]int{"un": 1, "una": 1, "uno": 1, "dos": 2, "tres": 3, "cuatro": 4, "cinco": 5, "seis": 6, "siete": 7, "ocho": 8, "nueve": 9, "diez": 10, "varios": 3, "varias": 3, "muchos": 6, "muchas": 6, "algunos": 3, "algunas": 3, "pocos": 2, "pocas": 2}

var stopWords = map[string]bool{"el": true, "la": true, "los": true, "las": true, "de": true, "del": true, "al": true, "a": true, "en": true, "con": true, "y": true, "e": true, "un": true, "una": true, "sobre": true, "entre": true, "junto": true, "cerca": true, "lado": true, "su": true, "sus": true, "que": true, "por": true, "para": true, "hay": true, "se": true, "ve": true, "ven": true, "mas": true, "muy": true, "lo": true, "o": true, "pisos": true, "piso": true, "niveles": true, "nivel": true, "plantas": true, "planta": true, "izquierda": true, "derecha": true, "centro": true, "medio": true, "fondo": true, "detras": true, "lejos": true, "delante": true, "frente": true, "primer": true, "plano": true, "grande": true, "grandes": true, "pequeno": true, "pequena": true, "pequenos": true, "pequenas": true, "alto": true, "alta": true, "altos": true, "altas": true, "enorme": true, "chico": true, "chica": true, "arqueado": true, "curvo": true, "dibuja": true, "dibujo": true, "quiero": true, "crea": true, "paisaje": true, "escena": true, "estilo": true, "grabado": true, "japones": true, "japonesa": true, "chino": true, "china": true, "oriental": true, "antiguo": true, "antigua": true, "tranquilo": true, "tranquila": true, "bonito": true, "bonita": true, "hermoso": true, "hermosa": true, "orilla": true, "otro": true, "otra": true, "mismo": true, "misma": true, "este": true, "esta": true, "todo": true, "toda": true}

var accents = strings.NewReplacer("á", "a", "é", "e", "í", "i", "ó", "o", "ú", "u", "ü", "u", "ñ", "n", "Á", "a", "É", "e", "Í", "i", "Ó", "o", "Ú", "u", "Ñ", "n")

func fold(s string) string { return accents.Replace(strings.ToLower(s)) }

var reClause = regexp.MustCompile(`[,;.\n]+|\s+y\s+|\s+con\s+|\s+mientras\s+`)
var reWord = regexp.MustCompile(`[a-z0-9]+`)

// ParsePrompt analiza la descripción.
func ParsePrompt(text string) Plan {
	var p Plan
	t := fold(text)
	t = strings.ReplaceAll(t, "primer plano", "delante")
	for _, cl := range reClause.Split(t, -1) {
		words := reWord.FindAllString(cl, -1)
		if len(words) == 0 {
			continue
		}
		pos, depth, size, tiers, arch := "", "medio", 1.0, 0, false
		for i, w := range words {
			switch w {
			case "izquierda":
				pos = "izquierda"
			case "derecha":
				pos = "derecha"
			case "centro", "medio":
				pos = "centro"
			case "fondo", "detras", "lejos", "lejano", "lejana":
				depth = "fondo"
			case "delante", "frente":
				depth = "delante"
			case "grande", "grandes", "enorme", "alto", "alta", "altos", "altas":
				size = 1.28
			case "pequeno", "pequena", "pequenos", "pequenas", "chico", "chica":
				size = 0.75
			case "arco", "arqueado", "curvo":
				arch = true
			case "pisos", "piso", "niveles", "nivel", "plantas", "planta":
				if i > 0 {
					if n, ok := numWords[words[i-1]]; ok {
						tiers = n
					} else if n, err := strconv.Atoi(words[i-1]); err == nil {
						tiers = n
					}
				}
			}
		}
		found := false
		for i, w := range words {
			for _, v := range vocab {
				hit := false
				for _, vw := range v.words {
					if w == vw || w == fold(vw) {
						hit = true
					}
				}
				if !hit {
					continue
				}
				if v.kind == "torii" && w == "arco" && containsAny(words, "puente", "pasarela") {
					continue // «puente en arco»
				}
				found = true
				count := 1
				if i > 0 {
					if n, ok := numWords[words[i-1]]; ok {
						count = n
					} else if n, err := strconv.Atoi(words[i-1]); err == nil {
						count = n
					} else if strings.HasSuffix(w, "s") && w != "torii" && w != "mas" && w != "lapiz" {
						count = 2
					}
				} else if strings.HasSuffix(w, "s") {
					count = 2
				}
				count = max(1, min(count, 8))
				switch v.kind {
				case "escalera", "montana", "lago", "rio", "sol", "luna":
					count = 1
				}
				it := PlanItem{Kind: v.kind, Label: v.label, Count: count, Pos: pos, Depth: depth, Size: size, Tiers: tiers, Arch: arch, Text: strings.TrimSpace(cl)}
				switch v.kind {
				case "lago", "rio":
					p.Water = map[string]string{"lago": "lago", "rio": "río"}[v.kind]
				case "montana":
					p.Mountains = true
				case "luna":
					p.Night = true
				}
				if v.kind == "pagoda" && it.Tiers == 0 {
					it.Tiers = 3
				}
				p.Items = append(p.Items, it)
			}
		}
		if !found {
			for _, w := range words {
				if !stopWords[w] && numWords[w] == 0 && len(w) > 2 {
					if _, err := strconv.Atoi(w); err != nil {
						p.Unknown = append(p.Unknown, w)
					}
				}
			}
		} else {
			for _, w := range words {
				known := stopWords[w] || numWords[w] > 0
				for _, v := range vocab {
					for _, vw := range v.words {
						if w == vw {
							known = true
						}
					}
				}
				if _, err := strconv.Atoi(w); err == nil {
					known = true
				}
				if !known && len(w) > 2 {
					p.Unknown = append(p.Unknown, w)
				}
			}
		}
	}
	return p
}

func containsAny(ws []string, xs ...string) bool {
	for _, w := range ws {
		for _, x := range xs {
			if w == x {
				return true
			}
		}
	}
	return false
}

// ── Primitivas adicionales ──

func (a *Art) pagoda(cx, base, w float64, tiers int) {
	tiers = max(2, min(tiers, 7))
	a.Group()
	hb := w * 0.55
	a.outline("arquitectura", 1.0, rect(cx-w*0.32, base-hb*0.5, cx+w*0.32, base))
	a.hatch(rect(cx+w*0.08, base-hb*0.5, cx+w*0.32, base), math.Pi/2, 1.6, "sombra", 0.35, 0, nil, 0)
	for x := cx - w*0.24; x < cx+w*0.25; x += w * 0.16 {
		a.outline("detalle", 0.45, rect(x, base-hb*0.42, x+w*0.08, base-hb*0.08))
	}
	a.Occlude(rect(cx-w*0.32, base-hb*0.5, cx+w*0.32, base))
	y := base - hb*0.5
	for k := 0; k < tiers; k++ {
		f := 1 - 0.13*float64(k)
		a.Group()
		sil := a.roof(cx, y, w*0.62*f, w*0.2*f)
		a.Occlude(sil)
		if k < tiers-1 {
			wallH := w * 0.2 * f
			a.Group()
			wall := rect(cx-w*0.24*f, y-w*0.2*f-wallH, cx+w*0.24*f, y-w*0.2*f+4)
			a.outline("arquitectura", 0.8, wall)
			a.hatch(wall, math.Pi/2, 2.4, "sombra", 0.3, 0, nil, 0)
			a.Occlude(wall)
			y = y - w*0.2*f - wallH
		}
	}
}

func (a *Art) torii(cx, base, w, h float64) {
	a.Group()
	for _, s := range []float64{-1, 1} {
		x := cx + s*w*0.36
		col := rect(x-4, base-h, x+4, base)
		a.outline("arquitectura", 1.1, col)
		a.hatch(rect(x, base-h, x+4, base), math.Pi/2, 1.3, "sombra", 0.35, 0, nil, 0)
		a.Occlude(col)
	}
	beam := rect(cx-w*0.44, base-h*0.78, cx+w*0.44, base-h*0.7)
	a.outline("arquitectura", 1.0, beam)
	a.Occlude(beam)
	top := [4]Pt{{cx - w*0.58, base - h - 4}, {cx - w*0.2, base - h + 6}, {cx + w*0.2, base - h + 6}, {cx + w*0.58, base - h - 4}}
	top2 := [4]Pt{top[0].add(Pt{4, 10}), top[1].add(Pt{0, 10}), top[2].add(Pt{0, 10}), top[3].add(Pt{-4, 10})}
	a.Add("arquitectura", 1.3, top)
	a.Add("arquitectura", 1.0, top2)
	poly := append(sampleCubic(top, 12), reverse(sampleCubic(top2, 12))...)
	a.hatch(poly, 0, 1.6, "sombra", 0.4, 0, nil, 0)
	a.Occlude(poly)
}

func (a *Art) lantern(cx, base, s float64) {
	a.Group()
	parts := [][]Pt{
		rect(cx-9*s, base-6*s, cx+9*s, base),
		rect(cx-3*s, base-30*s, cx+3*s, base-6*s),
		rect(cx-8*s, base-34*s, cx+8*s, base-30*s),
		rect(cx-7*s, base-50*s, cx+7*s, base-34*s),
	}
	for _, p := range parts {
		a.outline("arquitectura", 0.9, p)
		a.Occlude(p)
	}
	a.outline("detalle", 0.6, rect(cx-3.5*s, base-46*s, cx+3.5*s, base-38*s))
	a.hatch(rect(cx+1*s, base-30*s, cx+3*s, base-6*s), math.Pi/2, 1.2, "sombra", 0.3, 0, nil, 0)
	cap := []Pt{{cx - 13*s, base - 50*s}, {cx, base - 60*s}, {cx + 13*s, base - 50*s}}
	a.Add("arquitectura", 1.0, [4]Pt{cap[0], {cx - 6*s, base - 54*s}, {cx - 2*s, base - 58*s}, cap[1]})
	a.Add("arquitectura", 1.0, [4]Pt{cap[1], {cx + 2*s, base - 58*s}, {cx + 6*s, base - 54*s}, cap[2]})
	a.Line("arquitectura", 0.9, cap[0], cap[2])
	a.Occlude(cap)
}

func (a *Art) boat(cx, y, s float64) {
	a.Group()
	hull := [4]Pt{{cx - 34*s, y - 8*s}, {cx - 18*s, y + 6*s}, {cx + 18*s, y + 6*s}, {cx + 34*s, y - 8*s}}
	a.Add("arquitectura", 1.1, hull)
	a.Line("arquitectura", 1.0, hull[0], hull[3])
	poly := sampleCubic(hull, 14)
	a.hatch(poly, 0, 1.4, "sombra", 0.4, 0, nil, 0)
	a.Occlude(poly)
	can := rect(cx-12*s, y-20*s, cx+8*s, y-8*s)
	a.outline("arquitectura", 0.8, can)
	a.Add("arquitectura", 0.9, [4]Pt{{cx - 15*s, y - 20*s}, {cx - 5*s, y - 26*s}, {cx + 4*s, y - 26*s}, {cx + 11*s, y - 20*s}})
	a.hatch(can, math.Pi/2, 1.8, "sombra", 0.3, 0, nil, 0)
	a.Occlude(can)
	a.Line("arquitectura", 0.8, Pt{cx + 22*s, y - 4*s}, Pt{cx + 40*s, y - 30*s})
}

func (a *Art) cloud(cx, cy, s float64, r *rng) {
	a.Group()
	n := r.n(3, 5)
	x := cx - float64(n)*9*s
	for k := 0; k < n; k++ {
		rr := s * r.rg(8, 14)
		a.Add("cielo", 0.5, [4]Pt{{x, cy}, {x + rr*0.2, cy - rr*1.3}, {x + rr*1.8, cy - rr*1.3}, {x + rr*2, cy}})
		x += rr * 1.6
	}
	a.Add("cielo", 0.45, [4]Pt{{cx - float64(n)*9*s - 6, cy + 1}, {cx - 10, cy + 3}, {cx + 10, cy + 3}, {x + 6, cy + 1}})
}

func (a *Art) bird(cx, cy, s float64) {
	a.Group()
	a.Add("cielo", 0.6, [4]Pt{{cx - 9*s, cy - 2*s}, {cx - 6*s, cy - 6*s}, {cx - 2*s, cy - 3*s}, {cx, cy}})
	a.Add("cielo", 0.6, [4]Pt{{cx, cy}, {cx + 2*s, cy - 3*s}, {cx + 6*s, cy - 6*s}, {cx + 9*s, cy - 2*s}})
}

func (a *Art) celestial(cx, cy, r float64, moon bool) {
	a.Group()
	var pts []Pt
	for k := 0; k < 16; k++ {
		t := 2 * math.Pi * float64(k) / 16
		pts = append(pts, Pt{cx + math.Cos(t)*r, cy + math.Sin(t)*r})
	}
	a.closedSmooth("cielo", 0.8, pts)
	if moon {
		var inner []Pt
		for k := 0; k < 16; k++ {
			t := 2 * math.Pi * float64(k) / 16
			inner = append(inner, Pt{cx + r*0.45 + math.Cos(t)*r*0.85, cy - r*0.2 + math.Sin(t)*r*0.85})
		}
		a.hatch(pts, 0, 1.5, "cielo", 0.3, 0, nil, 0)
		a.Occlude(inner)
	} else {
		for k := 0; k < 12; k++ {
			t := 2 * math.Pi * float64(k) / 12
			a.Line("cielo", 0.45, Pt{cx + math.Cos(t)*r*1.25, cy + math.Sin(t)*r*1.25}, Pt{cx + math.Cos(t)*r*1.6, cy + math.Sin(t)*r*1.6})
		}
	}
	a.Occlude(pts)
}

func (a *Art) archBridge(x0, x1, deckY, waterY float64) {
	a.Group()
	cx, half := (x0+x1)/2, (x1-x0)/2
	top := [4]Pt{{x0, deckY + 14}, {cx - half*0.5, deckY - 28}, {cx + half*0.5, deckY - 28}, {x1, deckY + 14}}
	rail := [4]Pt{top[0].add(Pt{0, -24}), top[1].add(Pt{0, -24}), top[2].add(Pt{0, -24}), top[3].add(Pt{0, -24})}
	archO := [4]Pt{{x0 + half*0.18, waterY}, {x0 + half*0.25, deckY - 6}, {x1 - half*0.25, deckY - 6}, {x1 - half*0.18, waterY}}
	a.Add("arquitectura", 1.3, top)
	a.Add("arquitectura", 1.0, rail)
	a.Add("arquitectura", 1.3, archO)
	for t := 0.06; t < 0.95; t += 0.07 {
		p, q := bez(top, t), bez(rail, t)
		a.Line("arquitectura", 0.7, p, q)
	}
	for t := 0.05; t < 0.96; t += 0.06 {
		p := bez(archO, t)
		c := Pt{cx, waterY + half*0.2}
		d := p.sub(c)
		l := math.Hypot(d.X, d.Y)
		a.Line("ladrillo", 0.5, p, p.add(d.mul(9/l)))
	}
	body := append(append(sampleCubic(top, 16), Pt{x1, waterY}), reverse(sampleCubic(archO, 16))...)
	body = append(body, Pt{x0, waterY})
	a.hatch(body, math.Pi/2.8, 3, "sombra", 0.3, 0, nil, 0)
	a.Occlude(body)
}

// FromPlan dibuja la escena del plan.
func (a *Art) FromPlan(p Plan) {
	r := newRng(a.KD, "prompt")
	W, H := a.P.W, a.P.H
	has := map[string]bool{}
	for _, it := range p.Items {
		has[it.Kind] = true
	}
	water := p.Water != "" || has["puente"] || has["barca"]
	yw := H + 10
	if water {
		yw = 540
	}
	ground := math.Min(yw, 560)
	slotX := func(pos string, k, n int) float64 {
		lo, hi := 50.0, W-50
		switch pos {
		case "izquierda":
			lo, hi = 50, 230
		case "centro":
			lo, hi = 220, 380
		case "derecha":
			lo, hi = 370, 550
		}
		if n == 1 && pos == "" {
			return r.rg(lo+60, hi-60)
		}
		return lo + (hi-lo)*(float64(k)+0.5)/float64(n) + r.rg(-12, 12)
	}
	type span struct{ a, b float64 }
	used := map[string][]span{}
	// place elige x para un objeto de semiancho hw: respeta la posición pedida y evita solaparse con otros.
	place := func(pos, depth string, k, n int, hw float64) float64 {
		want := slotX(pos, k, n)
		best, bestCost := want, math.Inf(1)
		for c := -6; c <= 6; c++ {
			x := math.Max(hw*0.6, math.Min(W-hw*0.6, want+float64(c)*hw*0.35))
			cost := math.Abs(x-want) * 0.02
			for _, sp := range used[depth] {
				if ov := math.Min(x+hw, sp.b) - math.Max(x-hw, sp.a); ov > 0 {
					cost += ov
				}
			}
			if cost < bestCost {
				best, bestCost = x, cost
			}
		}
		used[depth] = append(used[depth], span{best - hw, best + hw})
		return best
	}
	baseY := func(depth string) (float64, float64) {
		switch depth {
		case "fondo":
			return ground - 95, 0.7
		case "delante":
			return math.Min(H-60, ground+150), 1.18
		}
		return ground - 20, 1
	}
	// cielo
	for _, it := range p.Items {
		switch it.Kind {
		case "sol", "luna":
			a.celestial(slotX(it.Pos, 0, 1), 130, 30*it.Size, it.Kind == "luna")
		case "nube":
			for k := 0; k < it.Count+1; k++ {
				a.cloud(slotX(it.Pos, k, it.Count+1), r.rg(110, 220), it.Size, r)
			}
		case "ave":
			for k := 0; k < it.Count+2; k++ {
				a.bird(slotX(it.Pos, k, it.Count+2), r.rg(140, 260), it.Size*r.rg(0.7, 1.2))
			}
		}
	}
	if p.Mountains || len(p.Items) == 0 {
		a.mountains(ground-110, -20, W*0.55, 150, r)
		a.mountains(ground-100, W*0.42, W+20, 120, r)
	}
	if !water { // suelo: mechones de hierba más densos y grandes hacia el primer plano, y piedrecillas
		a.Group()
		a.Line("suelo", 0.6, Pt{0, ground + 4}, Pt{W, ground + 4})
		for i := 0; i < 260; i++ {
			y := ground + 10 + math.Pow(r.f(), 0.8)*(H-ground-20)
			f := (y - ground) / (H - ground)
			x := r.rg(0, W)
			hgt := 3 + 9*f
			for b := -1; b <= 1; b++ {
				a.Add("suelo", 0.4, [4]Pt{{x + float64(b)*1.5, y}, {x + float64(b)*1.8, y - hgt*0.4}, {x + float64(b)*2.6, y - hgt*0.75}, {x + float64(b)*3.6, y - hgt}})
			}
			if r.f() < 0.25 {
				rr := 1.5 + 3*f
				a.closedSmooth("suelo", 0.4, []Pt{{x + 8, y}, {x + 8 + rr, y - rr*0.6}, {x + 8 + 2*rr, y}, {x + 8 + rr, y + rr*0.4}})
			}
		}
	}
	type obj struct {
		depth string
		order int
		draw  func()
	}
	var objs []obj
	depthRank := map[string]int{"fondo": 0, "medio": 1, "delante": 2}
	var refl [][]Pt
	for _, it := range p.Items {
		it := it
		for k := 0; k < it.Count; k++ {
			k := k
			by, sc := baseY(it.Depth)
			sc *= it.Size
			if it.Kind == "templo" {
				sc = math.Min(sc, 1.1)
			}
			hw := map[string]float64{"pagoda": 70, "pabellon": 95, "templo": 150, "edificio": 105, "pino": 32, "arbol": 95, "farol": 16, "torii": 95, "escalera": 70}[it.Kind] * sc
			if it.Kind == "pabellon" && has["puente"] && it.Pos == "" && it.Depth == "medio" {
				continue // se dibujan sobre el puente
			}
			if it.Kind == "escalera" && has["templo"] {
				continue // se dibujan bajo el templo
			}
			x := 0.0
			if hw > 0 {
				x = place(it.Pos, it.Depth, k, it.Count, hw)
			}
			add := func(f func(), x0, x1, top float64) {
				objs = append(objs, obj{it.Depth, depthRank[it.Depth], f})
				if water && by <= yw+4 && it.Depth != "delante" {
					refl = append(refl, mirror(rect(x0, top, x1, yw), yw, 200))
				}
			}
			switch it.Kind {
			case "pagoda":
				w := 120 * sc
				add(func() { a.pagoda(x, by, w, it.Tiers) }, x-w*0.5, x+w*0.5, by-w*1.4)
			case "pabellon":
				w := 150 * sc
				add(func() { a.pavilion(x, by, w, 80*sc, max(1, min(it.Tiers, 2))) }, x-w*0.6, x+w*0.6, by-150*sc)
			case "templo":
				w := 240 * sc
				stairs := has["escalera"]
				add(func() {
					a.pavilion(x, by, w, 120*sc, 2)
					a.Group()
					plat := rect(x-w*0.62, by, x+w*0.62, by+22)
					a.outline("arquitectura", 1.1, plat)
					a.hatch(rect(x-w*0.62, by+14, x+w*0.62, by+22), 0, 1.5, "sombra", 0.35, 0, nil, 0)
					a.Occlude(plat)
					if stairs {
						for s := 0; s < 6; s++ {
							a.Group()
							hw := (48 + float64(s)*8) * sc
							st := rect(x-hw, by+22+float64(s)*9, x+hw, by+31+float64(s)*9)
							a.outline("arquitectura", 0.8, st)
							a.hatch(rect(x-hw, by+27+float64(s)*9, x+hw, by+31+float64(s)*9), 0, 1.3, "sombra", 0.3, 0, nil, 0)
							a.Occlude(st)
						}
					}
				}, x-w*0.6, x+w*0.6, by-260*sc)
			case "edificio":
				w := 200 * sc
				add(func() { a.hall(x-w/2, x+w/2, by, 140*sc) }, x-w/2, x+w/2, by-200*sc)
			case "pino":
				hgt := r.rg(220, 290) * sc
				add(func() { a.conifer(x, by, hgt, r) }, x-25, x+25, by-hgt)
			case "arbol":
				hgt := 220 * sc
				add(func() { a.broadleaf(x, by, hgt, r) }, x-hgt*0.45, x+hgt*0.45, by-hgt)
			case "farol":
				add(func() { a.lantern(x, by+10, 1.1*sc) }, x-14, x+14, by-60*sc)
			case "torii":
				w := 160 * sc
				add(func() { a.torii(x, by, w, 150*sc) }, x-w*0.6, x+w*0.6, by-160*sc)
			case "escalera":
				add(func() {
					for s := 0; s < 6; s++ {
						a.Group()
						hw := (50 + float64(s)*8) * sc
						st := rect(x-hw, by+float64(s)*9, x+hw, by+float64(s)*9+9)
						a.outline("arquitectura", 0.8, st)
						a.hatch(rect(x-hw, by+float64(s)*9+5, x+hw, by+float64(s)*9+9), 0, 1.3, "sombra", 0.3, 0, nil, 0)
						a.Occlude(st)
					}
				}, 0, 0, 0)
			case "roca":
				n := max(it.Count, 3)
				if k > 0 {
					continue
				}
				for j := 0; j < n; j++ {
					xx := slotX(it.Pos, j, n)
					yy := math.Min(H-30, by+r.rg(10, 40))
					rad := r.rg(16, 30) * sc
					objs = append(objs, obj{it.Depth, depthRank[it.Depth] + 1, func() { a.rock(xx, yy, rad, r) }})
				}
			}
		}
	}
	sort.SliceStable(objs, func(i, j int) bool { return objs[i].order < objs[j].order })
	bridgeDrawn := false
	for i, o := range objs {
		if !bridgeDrawn && has["puente"] && (o.order >= 2 || i == len(objs)-1) {
			a.drawPromptBridge(p, yw, r)
			bridgeDrawn = true
		}
		o.draw()
	}
	if has["puente"] && !bridgeDrawn {
		a.drawPromptBridge(p, yw, r)
	}
	if water {
		a.water(yw, H-14, refl, r)
		for _, q := range refl {
			a.reflect(q, yw, r)
		}
		for _, it := range p.Items {
			if it.Kind == "barca" {
				for k := 0; k < it.Count; k++ {
					a.boat(slotX(it.Pos, k, it.Count), yw+r.rg(60, 180), it.Size*r.rg(0.9, 1.2))
				}
			}
		}
	}
}

func (a *Art) drawPromptBridge(p Plan, yw float64, r *rng) {
	arch := false
	for _, it := range p.Items {
		if it.Kind == "puente" && it.Arch {
			arch = true
		}
	}
	if arch {
		a.archBridge(a.P.W*0.18, a.P.W*0.82, yw-70, yw+2)
		return
	}
	deck := func(x float64) float64 { return yw - 82 - 10*math.Sin(math.Pi*x/a.P.W) }
	a.Group()
	var top, bot []Pt
	for x := 0.0; x <= a.P.W+0.1; x += a.P.W / 16 {
		top = append(top, Pt{x, deck(x)})
		bot = append(bot, Pt{x, deck(x) + 26})
	}
	a.Smooth("arquitectura", 1.3, top)
	a.Smooth("arquitectura", 1.3, bot)
	for x := 20.0; x < a.P.W; x += 24 {
		a.Line("ladrillo", 0.5, Pt{x, deck(x) + 2}, Pt{x, deck(x) + 24})
	}
	var r1, r2 []Pt
	for x := 0.0; x <= a.P.W+0.1; x += a.P.W / 16 {
		r1 = append(r1, Pt{x, deck(x) - 36})
		r2 = append(r2, Pt{x, deck(x) - 22})
	}
	a.Smooth("arquitectura", 1.0, r1)
	a.Smooth("arquitectura", 0.8, r2)
	a.Occlude(append(append([]Pt{}, top...), reverse(bot)...))
	n := 0
	for _, it := range p.Items {
		if it.Kind == "pabellon" && it.Pos == "" && it.Depth == "medio" {
			n += it.Count
		}
	}
	for k := 0; k < n; k++ {
		x := a.P.W * (float64(k) + 0.5) / float64(n)
		w := math.Min(160, a.P.W/float64(n)*0.85)
		a.pavilion(x, deck(x)-1, w, 80, 1)
	}
	a.Group()
	for x := 8.0; x < a.P.W; x += 50 {
		a.Group()
		post := rect(x, deck(x)-42, x+8, deck(x))
		a.outline("arquitectura", 0.9, post)
		a.outline("detalle", 0.45, rect(x+13, deck(x)-19, x+45, deck(x)-4))
		a.Occlude(post)
	}
	p1, p2 := r.rg(70, 100), r.rg(380, 420)
	a.pier(p1, p1+60, deck(p1)+26, yw+6)
	a.pier(p2, p2+60, deck(p2)+26, yw+6)
}
