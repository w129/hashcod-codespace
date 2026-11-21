// Package cipherline — CipherLine, Cryptographic Vector Engraving Engine.
//
// Cryptographic Stroke Geometry (CSG). Para el trazo i:
//
//	K_D   = HKDF-SHA256(código, sal "OpencriptG/CipherLine/v1", info "KD")      (el código nunca aparece en la obra)
//	d_i   = HMAC-SHA256(K_D, artID ‖ 0x00 ‖ version(BE32) ‖ i(BE64))
//	q_ij  = (1 + d_ij) / 257,   j = 1..3
//	V_i   = (B1·q_i1, B2·q_i2, B3·q_i3),   V̂_i = V_i / ‖V_i‖           (bases por defecto 2 · 4 · 16)
//	P(t)  = (1−t)³P0 + 3(1−t)²t P1 + 3(1−t)t² P2 + t³P3
//	δ_i(t)= ε sin²(πt) Σ_k a_ik sin(2π b_k t + φ_ik),   b = (B1,B2,B3),  a_ik = V̂_ik,
//	        φ_ik = 2π (d_i[3+2k]·256 + d_i[4+2k]) / 65536
//	P*(t) = P(t) + δ_i(t) N̂(t)
//
// |δ| ≤ ε·√3 porque Σ a_ik² = 1. P* se muestrea y se convierte en Bézier cúbicas (Catmull-Rom) para el SVG.
// Hash del trazo: SHA-256(0x00 ‖ forma canónica); raíz Merkle con nodos SHA-256(0x01 ‖ L ‖ R).
package cipherline

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"io"
	"math"
	"strconv"
	"strings"

	"golang.org/x/crypto/hkdf"
)

const (
	Salt    = "OpencriptG/CipherLine/v1"
	Model   = "DVCB / CSG"
	Version = "CLS/1"
)

type Pt struct{ X, Y float64 }

func (a Pt) add(b Pt) Pt         { return Pt{a.X + b.X, a.Y + b.Y} }
func (a Pt) sub(b Pt) Pt         { return Pt{a.X - b.X, a.Y - b.Y} }
func (a Pt) mul(s float64) Pt    { return Pt{a.X * s, a.Y * s} }
func lerp(a, b Pt, t float64) Pt { return a.add(b.sub(a).mul(t)) }
func dist(a, b Pt) float64       { return math.Hypot(a.X-b.X, a.Y-b.Y) }

// Params son los parámetros globales de la obra.
type Params struct {
	ArtID   string     `json:"artId"`
	Version uint32     `json:"version"`
	Bases   [3]float64 `json:"bases"`
	Eps     float64    `json:"eps"` // amplitud ε en px
	W, H    float64
}

// Stroke es un trazo: una Bézier cúbica base, su capa y su construcción criptográfica.
type Stroke struct {
	ID    string     `json:"id"`
	Layer string     `json:"layer"`
	W     float64    `json:"w"`
	CP    [4]Pt      `json:"-"`
	D     [32]byte   `json:"-"`
	V     [3]float64 `json:"v"`
	A     [3]float64 `json:"a"`
	Phi   [3]float64 `json:"phi"`
	Path  string     `json:"path"`
	Hash  string     `json:"hash"`
	Len   float64    `json:"len"`
	Pts   []Pt       `json:"-"`
	z     int
}

// DeriveKD obtiene la clave de dibujo del proyecto a partir del código (no se reutiliza el código como semilla visible).
func DeriveKD(code []byte) []byte {
	k := make([]byte, 32)
	_, _ = io.ReadFull(hkdf.New(sha256.New, code, []byte(Salt), []byte("KD")), k)
	return k
}

// KeyFP es una huella pública de K_D (no permite recuperarla).
func KeyFP(kd []byte) string {
	h := sha256.Sum256(append([]byte("CL-FP|"), kd...))
	return hex.EncodeToString(h[:8])
}

// StrokeHMAC = HMAC-SHA256(K_D, artID ‖ 0x00 ‖ version ‖ i).
func StrokeHMAC(kd []byte, artID string, version uint32, i uint64) [32]byte {
	m := hmac.New(sha256.New, kd)
	m.Write([]byte(artID))
	m.Write([]byte{0})
	var b [12]byte
	binary.BigEndian.PutUint32(b[:4], version)
	binary.BigEndian.PutUint64(b[4:], i)
	m.Write(b[:])
	var out [32]byte
	copy(out[:], m.Sum(nil))
	return out
}

// VHat devuelve V̂ a partir de los tres primeros bytes y las bases.
func VHat(d [32]byte, bases [3]float64) [3]float64 {
	var v [3]float64
	n := 0.0
	for j := 0; j < 3; j++ {
		v[j] = bases[j] * (1 + float64(d[j])) / 257
		n += v[j] * v[j]
	}
	n = math.Sqrt(n)
	for j := range v {
		v[j] /= n
	}
	return v
}

func phases(d [32]byte) [3]float64 {
	var p [3]float64
	for k := 0; k < 3; k++ {
		p[k] = 2 * math.Pi * float64(int(d[3+2*k])*256+int(d[4+2*k])) / 65536
	}
	return p
}

func bez(cp [4]Pt, t float64) Pt {
	u := 1 - t
	return cp[0].mul(u * u * u).add(cp[1].mul(3 * u * u * t)).add(cp[2].mul(3 * u * t * t)).add(cp[3].mul(t * t * t))
}

func bezD(cp [4]Pt, t float64) Pt {
	u := 1 - t
	return cp[1].sub(cp[0]).mul(3 * u * u).add(cp[2].sub(cp[1]).mul(6 * u * t)).add(cp[3].sub(cp[2]).mul(3 * t * t))
}

// Delta δ(t) para un trazo.
func Delta(t, eps float64, a, phi [3]float64, b [3]float64) float64 {
	s := math.Sin(math.Pi * t)
	sum := 0.0
	for k := 0; k < 3; k++ {
		sum += a[k] * math.Sin(2*math.Pi*b[k]*t+phi[k])
	}
	return eps * s * s * sum
}

func approxLen(cp [4]Pt) float64 {
	l, prev := 0.0, cp[0]
	for k := 1; k <= 16; k++ {
		p := bez(cp, float64(k)/16)
		l += dist(prev, p)
		prev = p
	}
	return l
}

// Samples devuelve los puntos de P*(t).
func Samples(cp [4]Pt, eps float64, a, phi, b [3]float64) ([]Pt, float64) {
	L := approxLen(cp)
	n := int(math.Ceil(L / 3))
	if n < 8 {
		n = 8
	}
	if n > 64 {
		n = 64
	}
	pts := make([]Pt, n+1)
	for k := 0; k <= n; k++ {
		t := float64(k) / float64(n)
		p := bez(cp, t)
		d := bezD(cp, t)
		l := math.Hypot(d.X, d.Y)
		nrm := Pt{0, 1}
		if l > 1e-9 {
			nrm = Pt{-d.Y / l, d.X / l}
		}
		pts[k] = p.add(nrm.mul(Delta(t, eps, a, phi, b)))
	}
	return pts, L
}

func f2(x float64) string {
	s := strconv.FormatFloat(x, 'f', 2, 64)
	if s == "-0.00" {
		return "0.00"
	}
	return s
}

// PathFromPoints convierte una polilínea en Bézier cúbicas por Catmull-Rom (uniforme, τ = 1/6).
func PathFromPoints(p []Pt) string {
	var b strings.Builder
	b.WriteString("M" + f2(p[0].X) + " " + f2(p[0].Y))
	for i := 0; i+1 < len(p); i++ {
		p0 := p[max(i-1, 0)]
		p1, p2 := p[i], p[i+1]
		p3 := p[min(i+2, len(p)-1)]
		c1 := p1.add(p2.sub(p0).mul(1.0 / 6))
		c2 := p2.sub(p3.sub(p1).mul(1.0 / 6))
		b.WriteString("C" + f2(c1.X) + " " + f2(c1.Y) + " " + f2(c2.X) + " " + f2(c2.Y) + " " + f2(p2.X) + " " + f2(p2.Y))
	}
	return b.String()
}

func q3(x float64) float64 { v, _ := strconv.ParseFloat(f3(x), 64); return v }

func f3(x float64) string {
	s := strconv.FormatFloat(x, 'f', 3, 64)
	if s == "-0.000" {
		return "0.000"
	}
	return s
}

// Canonical es la forma canónica sobre la que se calcula el hash del trazo.
func (s *Stroke) Canonical() string {
	cp := make([]string, 4)
	for k, p := range s.CP {
		cp[k] = f3(p.X) + "," + f3(p.Y)
	}
	return strings.Join([]string{Version, s.ID, s.Layer, f3(s.W), strings.Join(cp, " "), hex.EncodeToString(s.D[:]), s.Path}, "|")
}

func LeafHash(canonical string) [32]byte { return sha256.Sum256(append([]byte{0}, canonical...)) }

func MerkleRoot(leaves [][32]byte) [32]byte {
	if len(leaves) == 0 {
		return sha256.Sum256(nil)
	}
	lv := append([][32]byte{}, leaves...)
	for len(lv) > 1 {
		var nx [][32]byte
		for i := 0; i < len(lv); i += 2 {
			if i+1 == len(lv) {
				nx = append(nx, lv[i])
				continue
			}
			nx = append(nx, sha256.Sum256(append(append([]byte{1}, lv[i][:]...), lv[i+1][:]...)))
		}
		lv = nx
	}
	return lv[0]
}

// Art es una obra completa.
type Art struct {
	P        Params
	KD       []byte
	Strokes  []*Stroke
	Root     [32]byte
	z        int
	occ      []occluder
	prepared bool
}

type occluder struct {
	poly           []Pt
	z              int
	x0, y0, x1, y1 float64
}

// Group inicia un objeto nuevo, delante de todos los anteriores.
func (a *Art) Group() { a.z++ }

// Occlude registra la silueta del objeto actual: oculta los trazos de objetos anteriores.
func (a *Art) Occlude(poly []Pt) {
	o := occluder{poly: poly, z: a.z, x0: math.Inf(1), y0: math.Inf(1), x1: math.Inf(-1), y1: math.Inf(-1)}
	for _, p := range poly {
		o.x0, o.y0, o.x1, o.y1 = math.Min(o.x0, p.X), math.Min(o.y0, p.Y), math.Max(o.x1, p.X), math.Max(o.y1, p.Y)
	}
	a.occ = append(a.occ, o)
}

func inPoly(p Pt, poly []Pt) bool {
	in := false
	for i, j := 0, len(poly)-1; i < len(poly); j, i = i, i+1 {
		if (poly[i].Y > p.Y) != (poly[j].Y > p.Y) && p.X < (poly[j].X-poly[i].X)*(p.Y-poly[i].Y)/(poly[j].Y-poly[i].Y)+poly[i].X {
			in = !in
		}
	}
	return in
}

// subCubic devuelve el tramo [t0, t1] de una cúbica (de Casteljau): sigue siendo una cúbica exacta.
func subCubic(cp [4]Pt, t0, t1 float64) [4]Pt {
	split := func(c [4]Pt, t float64) ([4]Pt, [4]Pt) {
		p01, p12, p23 := lerp(c[0], c[1], t), lerp(c[1], c[2], t), lerp(c[2], c[3], t)
		p012, p123 := lerp(p01, p12, t), lerp(p12, p23, t)
		m := lerp(p012, p123, t)
		return [4]Pt{c[0], p01, p012, m}, [4]Pt{m, p123, p23, c[3]}
	}
	_, right := split(cp, t0)
	if t0 >= 1 {
		return [4]Pt{cp[3], cp[3], cp[3], cp[3]}
	}
	left, _ := split(right, (t1-t0)/(1-t0))
	return left
}

// occlusion recorta cada trazo con las siluetas de los objetos que están delante (eliminación de líneas ocultas).
func (a *Art) occlusion() {
	var out []*Stroke
	for _, s := range a.Strokes {
		bx0, by0 := math.Min(math.Min(s.CP[0].X, s.CP[1].X), math.Min(s.CP[2].X, s.CP[3].X)), math.Min(math.Min(s.CP[0].Y, s.CP[1].Y), math.Min(s.CP[2].Y, s.CP[3].Y))
		bx1, by1 := math.Max(math.Max(s.CP[0].X, s.CP[1].X), math.Max(s.CP[2].X, s.CP[3].X)), math.Max(math.Max(s.CP[0].Y, s.CP[1].Y), math.Max(s.CP[2].Y, s.CP[3].Y))
		var cand []*occluder
		for i := range a.occ {
			o := &a.occ[i]
			if o.z > s.z && o.x1 >= bx0 && o.x0 <= bx1 && o.y1 >= by0 && o.y0 <= by1 {
				cand = append(cand, o)
			}
		}
		if len(cand) == 0 {
			out = append(out, s)
			continue
		}
		hidden := func(t float64) bool {
			p := bez(s.CP, t)
			for _, o := range cand {
				if p.X >= o.x0 && p.X <= o.x1 && p.Y >= o.y0 && p.Y <= o.y1 && inPoly(p, o.poly) {
					return true
				}
			}
			return false
		}
		const n = 32
		vis := make([]bool, n+1)
		any, all := false, true
		for k := 0; k <= n; k++ {
			vis[k] = !hidden(float64(k) / n)
			any = any || vis[k]
			all = all && vis[k]
		}
		if all {
			out = append(out, s)
			continue
		}
		if !any {
			continue
		}
		edge := func(ta, tb float64) float64 { // bisección del borde entre visible (ta) y oculto (tb)
			va := !hidden(ta)
			for it := 0; it < 12; it++ {
				m := (ta + tb) / 2
				if !hidden(m) == va {
					ta = m
				} else {
					tb = m
				}
			}
			return (ta + tb) / 2
		}
		for k := 0; k <= n; {
			if !vis[k] {
				k++
				continue
			}
			j := k
			for j < n && vis[j+1] {
				j++
			}
			t0, t1 := float64(k)/n, float64(j)/n
			if k > 0 {
				t0 = edge(t0, float64(k-1)/n)
			}
			if j < n {
				t1 = edge(t1, float64(j+1)/n)
			}
			if t1-t0 > 0.02 {
				c := subCubic(s.CP, t0, t1)
				if dist(c[0], c[3]) > 0.8 {
					out = append(out, &Stroke{Layer: s.Layer, W: s.W, CP: c, z: s.z})
				}
			}
			k = j + 1
		}
	}
	a.Strokes = out
}

// Add registra un trazo base (Bézier cúbica).
func (a *Art) Add(layer string, w float64, cp [4]Pt) {
	a.Strokes = append(a.Strokes, &Stroke{Layer: layer, W: w, CP: cp, z: a.z})
}

// Line añade un trazo recto como cúbica.
func (a *Art) Line(layer string, w float64, p0, p1 Pt) {
	a.Add(layer, w, [4]Pt{p0, lerp(p0, p1, 1.0/3), lerp(p0, p1, 2.0/3), p1})
}

// Smooth añade una polilínea suavizada (un trazo cúbico por tramo, Catmull-Rom → Bézier).
func (a *Art) Smooth(layer string, w float64, p []Pt) {
	for i := 0; i+1 < len(p); i++ {
		p0 := p[max(i-1, 0)]
		p1, p2 := p[i], p[i+1]
		p3 := p[min(i+2, len(p)-1)]
		a.Add(layer, w, [4]Pt{p1, p1.add(p2.sub(p0).mul(1.0 / 6)), p2.sub(p3.sub(p1).mul(1.0 / 6)), p2})
	}
}

// Finalize aplica CSG a todos los trazos, calcula los hashes y la raíz Merkle.
// Prepare aplica la eliminación de líneas ocultas (una sola vez). Después los IDs de trazo son estables.
func (a *Art) Prepare() {
	if !a.prepared {
		a.occlusion()
		a.prepared = true
	}
}

// ApplyEdits sustituye los puntos de control de los trazos editados (id «CLS-00042» → 4 puntos).
func (a *Art) ApplyEdits(ed map[string][4][2]float64) int {
	a.Prepare()
	n := 0
	for id, cp := range ed {
		var i int
		if _, err := fmt.Sscanf(id, "CLS-%05d", &i); err != nil || i < 1 || i > len(a.Strokes) {
			continue
		}
		ok := true
		for _, p := range cp {
			if math.IsNaN(p[0]) || math.IsNaN(p[1]) || math.Abs(p[0]) > 1e5 || math.Abs(p[1]) > 1e5 {
				ok = false
			}
		}
		if ok {
			a.Strokes[i-1].CP = [4]Pt{{cp[0][0], cp[0][1]}, {cp[1][0], cp[1][1]}, {cp[2][0], cp[2][1]}, {cp[3][0], cp[3][1]}}
			n++
		}
	}
	return n
}

func (a *Art) Finalize() {
	a.Prepare()
	leaves := make([][32]byte, len(a.Strokes))
	for i, s := range a.Strokes {
		s.ID = fmt.Sprintf("CLS-%05d", i+1)
		for k := range s.CP { // los puntos de control canónicos son los que se guardan (3 decimales)
			s.CP[k] = Pt{q3(s.CP[k].X), q3(s.CP[k].Y)}
		}
		s.W = q3(s.W)
		s.D = StrokeHMAC(a.KD, a.P.ArtID, a.P.Version, uint64(i+1))
		s.V = VHat(s.D, a.P.Bases)
		s.A = s.V
		s.Phi = phases(s.D)
		s.Pts, s.Len = Samples(s.CP, a.P.Eps, s.A, s.Phi, a.P.Bases)
		s.Path = PathFromPoints(s.Pts)
		leaves[i] = LeafHash(s.Canonical())
		s.Hash = hex.EncodeToString(leaves[i][:])
	}
	a.Root = MerkleRoot(leaves)
}
