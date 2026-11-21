package cev

// Subsistemas de análisis de CEV (referencia en Go; Rust y Python deben coincidir con tolerancia,
// porque sin/cos/exp no están correctamente redondeadas en todas las bibliotecas).
//
//	η_j = 16·n_j/255
//	r_j(u,v,w) = (2u, 4v, 16w + η_j·u·v)
//	û_j = (2,0,η_j v)/√(4+η_j²v²)   v̂_j = (0,4,η_j u)/√(16+η_j²u²)   ŵ_j = (0,0,1)
//	J_j = [[2,0,0],[0,4,0],[η_j v, η_j u, 16]]   det J_j = 128   g_j = J_jᵀ J_j   ds² = dqᵀ g_j dq
//	κ₂(J_j) = σ_max/σ_min = √(λ_max(g_j)/λ_min(g_j))
//	Δ_g f = (1/√det g) Σ_ab ∂_a(√det g · g^{ab} ∂_b f)        (Laplace-Beltrami, diferencias centrales)
//	z_j = e^{2πi n_j/256}   Z_k = Σ_j z_j e^{−2πi jk/N}   P_k = |Z_k|²/N
//	H = −Σ p_b log₂ p_b     R(ℓ) = 1/(N−ℓ) Σ (n_j − n̄)(n_{j+ℓ} − n̄)

import (
	"errors"
	"math"
)

func Eta(n byte) float64 { return 16 * float64(n) / 255 }

type Vectors struct {
	Eta []float64    `json:"eta"`
	U   [][3]float64 `json:"u"`
	V   [][3]float64 `json:"v"`
}

func BuildVectors(b []byte, u, v float64) Vectors {
	out := Vectors{}
	for _, n := range b {
		e := Eta(n)
		ru := math.Sqrt(float64(4) + float64(e*e*v*v))
		rv := math.Sqrt(float64(16) + float64(e*e*u*u))
		out.Eta = append(out.Eta, e)
		out.U = append(out.U, [3]float64{2 / ru, 0, e * v / ru})
		out.V = append(out.V, [3]float64{0, 4 / rv, e * u / rv})
	}
	return out
}

type M3 [3][3]float64

func jac(e, u, v float64) M3 { return M3{{2, 0, 0}, {0, 4, 0}, {e * v, e * u, 16}} }

func (a M3) T() M3 {
	var t M3
	for i := 0; i < 3; i++ {
		for j := 0; j < 3; j++ {
			t[i][j] = a[j][i]
		}
	}
	return t
}

func (a M3) Mul(b M3) M3 {
	var c M3
	for i := 0; i < 3; i++ {
		for j := 0; j < 3; j++ {
			for k := 0; k < 3; k++ {
				c[i][j] += a[i][k] * b[k][j]
			}
		}
	}
	return c
}

func (a M3) Det() float64 {
	return a[0][0]*(a[1][1]*a[2][2]-a[1][2]*a[2][1]) - a[0][1]*(a[1][0]*a[2][2]-a[1][2]*a[2][0]) + a[0][2]*(a[1][0]*a[2][1]-a[1][1]*a[2][0])
}

func (a M3) Inv() (M3, error) {
	d := a.Det()
	if d == 0 || math.IsNaN(d) {
		return M3{}, errors.New("matriz singular")
	}
	var r M3
	for i := 0; i < 3; i++ {
		for j := 0; j < 3; j++ {
			i1, i2, j1, j2 := (j+1)%3, (j+2)%3, (i+1)%3, (i+2)%3
			r[i][j] = (a[i1][j1]*a[i2][j2] - a[i1][j2]*a[i2][j1]) / d
		}
	}
	return r, nil
}

// SymEig: autovalores de una matriz simétrica 3×3 por rotaciones de Jacobi (orden ascendente).
func SymEig(a M3) [3]float64 {
	for sweep := 0; sweep < 60; sweep++ {
		off := a[0][1]*a[0][1] + a[0][2]*a[0][2] + a[1][2]*a[1][2]
		if off < 1e-30*(a[0][0]*a[0][0]+a[1][1]*a[1][1]+a[2][2]*a[2][2]+1e-300) {
			break
		}
		for p := 0; p < 2; p++ {
			for q := p + 1; q < 3; q++ {
				if a[p][q] == 0 {
					continue
				}
				theta := (a[q][q] - a[p][p]) / (2 * a[p][q])
				t := 1 / (math.Abs(theta) + math.Sqrt(theta*theta+1))
				if theta < 0 {
					t = -t
				}
				c := 1 / math.Sqrt(t*t+1)
				s := t * c
				for k := 0; k < 3; k++ { // A ← A·R
					akp, akq := a[k][p], a[k][q]
					a[k][p], a[k][q] = c*akp-s*akq, s*akp+c*akq
				}
				for k := 0; k < 3; k++ { // A ← Rᵀ·A
					apk, aqk := a[p][k], a[q][k]
					a[p][k], a[q][k] = c*apk-s*aqk, s*apk+c*aqk
				}
			}
		}
	}
	ev := [3]float64{a[0][0], a[1][1], a[2][2]}
	for i := 0; i < 2; i++ {
		for j := i + 1; j < 3; j++ {
			if ev[j] < ev[i] {
				ev[i], ev[j] = ev[j], ev[i]
			}
		}
	}
	return ev
}

type Geometry struct {
	Eta     float64            `json:"eta"`
	J       M3                 `json:"J"`
	G       M3                 `json:"g"`
	DetJ    float64            `json:"detJ"`
	DetG    float64            `json:"detG"`
	Eig     [3]float64         `json:"eig"`
	Kappa   float64            `json:"kappa"`
	Ds2     float64            `json:"ds2"`
	JdqSq   float64            `json:"jdq2"`
	U       [3]float64         `json:"u"`
	V       [3]float64         `json:"v"`
	W       [3]float64         `json:"w"`
	AngUV   float64            `json:"angUV"`
	AngUW   float64            `json:"angUW"`
	AngVW   float64            `json:"angVW"`
	Laplace map[string]float64 `json:"laplace"`
}

func angle(a, b [3]float64) float64 {
	d := a[0]*b[0] + a[1]*b[1] + a[2]*b[2]
	return math.Acos(math.Max(-1, math.Min(1, d))) * 180 / math.Pi
}

// fields escalares de prueba en coordenadas q=(u,v,w); su Laplaciano euclídeo es conocido:
// Δx = Δy = Δz = 0 (funciones coordenadas) y Δ|r|² = 6.
func field(name string, e, u, v, w float64) float64 {
	x, y, z := 2*u, 4*v, 16*w+e*u*v
	switch name {
	case "x":
		return x
	case "y":
		return y
	case "z":
		return z
	default:
		return x*x + y*y + z*z
	}
}

var LaplaceExpected = map[string]float64{"x": 0, "y": 0, "z": 0, "r2": 6}

// LaplaceBeltrami evalúa Δ_g f con diferencias centrales (paso h) sobre la fórmula general.
func LaplaceBeltrami(name string, e, u, v, w, h float64) float64 {
	q := [3]float64{u, v, w}
	at := func(p [3]float64) float64 { return field(name, e, p[0], p[1], p[2]) }
	sqrtDet := func(p [3]float64) float64 { j := jac(e, p[0], p[1]); return math.Sqrt(j.T().Mul(j).Det()) }
	flux := func(p [3]float64, a int) float64 { // √det g · Σ_b g^{ab} ∂_b f
		j := jac(e, p[0], p[1])
		gi, err := j.T().Mul(j).Inv()
		if err != nil {
			return math.NaN()
		}
		s := 0.0
		for b := 0; b < 3; b++ {
			pp, pm := p, p
			pp[b] += h
			pm[b] -= h
			s += gi[a][b] * (at(pp) - at(pm)) / (2 * h)
		}
		return sqrtDet(p) * s
	}
	div := 0.0
	for a := 0; a < 3; a++ {
		qp, qm := q, q
		qp[a] += h
		qm[a] -= h
		div += (flux(qp, a) - flux(qm, a)) / (2 * h)
	}
	return div / sqrtDet(q)
}

func GeometryAt(n byte, u, v, w float64, dq [3]float64) Geometry {
	e := Eta(n)
	j := jac(e, u, v)
	g := j.T().Mul(j)
	ev := SymEig(g)
	ds2 := 0.0
	var jdq [3]float64
	for a := 0; a < 3; a++ {
		for b := 0; b < 3; b++ {
			ds2 += dq[a] * g[a][b] * dq[b]
			jdq[a] += j[a][b] * dq[b]
		}
	}
	vs := BuildVectors([]byte{n}, u, v)
	ge := Geometry{Eta: e, J: j, G: g, DetJ: j.Det(), DetG: g.Det(), Eig: ev, Kappa: math.Sqrt(ev[2] / ev[0]), Ds2: ds2,
		JdqSq: jdq[0]*jdq[0] + jdq[1]*jdq[1] + jdq[2]*jdq[2], U: vs.U[0], V: vs.V[0], W: [3]float64{0, 0, 1}, Laplace: map[string]float64{}}
	ge.AngUV, ge.AngUW, ge.AngVW = angle(ge.U, ge.V), angle(ge.U, ge.W), angle(ge.V, ge.W)
	for k := range LaplaceExpected {
		ge.Laplace[k] = LaplaceBeltrami(k, e, u, v, w, 1e-3)
	}
	return ge
}

type GeomSummary struct {
	DetJMaxErr    float64   `json:"detJMaxErr"`
	KappaMin      float64   `json:"kappaMin"`
	KappaMax      float64   `json:"kappaMax"`
	KappaMean     float64   `json:"kappaMean"`
	LaplaceMaxErr float64   `json:"laplaceMaxErr"`
	AngUVMin      float64   `json:"angUVMin"`
	AngUVMax      float64   `json:"angUVMax"`
	Kappas        []float64 `json:"kappas"`
}

func SummarizeGeometry(b []byte, u, v, w float64) GeomSummary {
	s := GeomSummary{KappaMin: math.Inf(1), AngUVMin: math.Inf(1)}
	for _, n := range b {
		g := GeometryAt(n, u, v, w, [3]float64{})
		s.DetJMaxErr = math.Max(s.DetJMaxErr, math.Abs(g.DetJ-128))
		s.KappaMin, s.KappaMax = math.Min(s.KappaMin, g.Kappa), math.Max(s.KappaMax, g.Kappa)
		s.KappaMean += g.Kappa / float64(len(b))
		s.AngUVMin, s.AngUVMax = math.Min(s.AngUVMin, g.AngUV), math.Max(s.AngUVMax, g.AngUV)
		for k, want := range LaplaceExpected {
			s.LaplaceMaxErr = math.Max(s.LaplaceMaxErr, math.Abs(g.Laplace[k]-want))
		}
		s.Kappas = append(s.Kappas, g.Kappa)
	}
	return s
}

// ── CEV-Spectrum ──

type Spectrum struct {
	N         int       `json:"n"`
	P         []float64 `json:"p"`
	SumP      float64   `json:"sumP"`
	P0        float64   `json:"p0"`
	MaxP      float64   `json:"maxP"`
	MaxK      int       `json:"maxK"`
	MeanP     float64   `json:"meanP"`
	Threshold float64   `json:"threshold"`
	Peaks     int       `json:"peaks"`
}

func DFTPower(b []byte) Spectrum {
	N := len(b)
	cs, sn := make([]float64, N), make([]float64, N)
	for m := 0; m < N; m++ {
		a := 2 * math.Pi * float64(m) / float64(N)
		cs[m], sn[m] = math.Cos(a), math.Sin(a)
	}
	zr, zi := make([]float64, N), make([]float64, N)
	for j, n := range b {
		a := 2 * math.Pi * float64(n) / 256
		zr[j], zi[j] = math.Cos(a), math.Sin(a)
	}
	sp := Spectrum{N: N, P: make([]float64, N)}
	for k := 0; k < N; k++ {
		var re, im float64
		for j := 0; j < N; j++ {
			m := (j * k) % N // e^{−iθ} = cos θ − i sin θ
			re += zr[j]*cs[m] + zi[j]*sn[m]
			im += zi[j]*cs[m] - zr[j]*sn[m]
		}
		sp.P[k] = (re*re + im*im) / float64(N)
		sp.SumP += sp.P[k]
	}
	sp.P0 = sp.P[0]
	for k := 1; k < N; k++ {
		sp.MeanP += sp.P[k] / float64(N-1)
		if sp.P[k] > sp.MaxP {
			sp.MaxP, sp.MaxK = sp.P[k], k
		}
	}
	// Con fases i.i.d. uniformes, P_k ~ Exp(1): P(máx > t) ≈ (N−1)e^{−t} → umbral al 95 %.
	if N > 1 {
		sp.Threshold = math.Log(float64(N-1) / 0.05)
		for k := 1; k < N; k++ {
			if sp.P[k] > sp.Threshold {
				sp.Peaks++
			}
		}
	}
	return sp
}

// ── CEV-Statistics ──

type Stats struct {
	N      int       `json:"n"`
	H      float64   `json:"h"`
	HMax   float64   `json:"hMax"`
	Mean   float64   `json:"mean"`
	R      []float64 `json:"r"`
	Rho    []float64 `json:"rho"`
	Band   float64   `json:"band"`
	Exceed int       `json:"exceed"`
	Chi2   float64   `json:"chi2"`
	Chi2OK bool      `json:"chi2Applicable"`
	Hist   [16]int   `json:"hist"`
}

func Statistics(b []byte, maxLag int) Stats {
	N := len(b)
	st := Stats{N: N, HMax: math.Log2(math.Min(256, float64(N)))}
	var counts [256]int
	for _, x := range b {
		counts[x]++
		st.Hist[x>>4]++
		st.Mean += float64(x)
	}
	st.Mean /= float64(N)
	for _, c := range counts {
		if c > 0 {
			p := float64(c) / float64(N)
			st.H -= p * math.Log2(p)
		}
		e := float64(N) / 256
		st.Chi2 += (float64(c) - e) * (float64(c) - e) / e
	}
	st.Chi2OK = N >= 1280
	if maxLag > N/2 {
		maxLag = N / 2
	}
	for l := 0; l <= maxLag; l++ {
		s := 0.0
		for j := 0; j < N-l; j++ {
			s += (float64(b[j]) - st.Mean) * (float64(b[j+l]) - st.Mean)
		}
		st.R = append(st.R, s/float64(N-l))
	}
	for l := 1; l < len(st.R); l++ {
		r := 0.0
		if st.R[0] != 0 {
			r = st.R[l] / st.R[0]
		}
		st.Rho = append(st.Rho, r)
	}
	st.Band = 1.96 / math.Sqrt(float64(N))
	for _, r := range st.Rho {
		if math.Abs(r) > st.Band {
			st.Exceed++
		}
	}
	return st
}
