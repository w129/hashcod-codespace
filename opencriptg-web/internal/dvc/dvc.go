// Package dvc implementa el menú DVC (Dynamic Vector Construction) de OpencriptG.
//
// Cada código criptográfico se convierte en una secuencia dinámica n_1…n_N (bytes, nibbles o
// palabras de 16/32 bits) y cada n_i se proyecta sobre el sistema de bases:
//
//	û(n) = (a, 0, n)/√(a²+n²)    v̂(n) = (0, b, n)/√(b²+n²)    ŵ = (0, 0, 1)
//
// (modelo canónico a = 2, b = 4). Este paquete es el motor de referencia (Go); los motores en
// Rust y C (WebAssembly), TypeScript y Python deben producir los mismos bits.
//
// Protocolo de huella DVC-FP/1 (reproducible entre lenguajes):
//
//	Q(x)    = signo(x)·⌊|x|·10¹² + ½⌋  (entero de 64 bits)
//	M(x)    = ⌊x·10⁶ + ½⌋ (parámetros de base en micro-unidades; a, b ≤ 10⁹ → cabe en 64 bits)
//	cabecera = "DVC-FP/1\nseg=<seg>\na=<M(a)>\nb=<M(b)>\ncount=<N>\nsrc=<SHA-256 hex de la entrada>\n"
//	registro_i = u32be(i) ‖ u64be(n_i) ‖ i64be(Q(u_x)) ‖ i64be(Q(u_z)) ‖ i64be(Q(v_y)) ‖ i64be(Q(v_z))
//	huella  = SHA-256(cabecera ‖ registro_1 ‖ … ‖ registro_N)      → "DVC1-XXXX-…"
//	exacta  = SHA-256("DVC-EXACT/1" ‖ bits IEEE-754 big-endian de todas las componentes)
//	Merkle  = hojas SHA-256(0x00 ‖ registro_i), nodos SHA-256(0x01 ‖ izq ‖ der), impar asciende
package dvc

import (
	"crypto/sha256"
	"encoding/base32"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
)

const (
	Protocol  = "DVC-FP/1"
	MaxValues = 16384
	Version   = "1.0.0"
)

// Segment divide los bytes en la secuencia n_i. Devuelve los valores y los bytes de relleno añadidos.
func Segment(src []byte, seg string) ([]float64, int, error) {
	var out []float64
	pad := 0
	switch seg {
	case "byte":
		for _, b := range src {
			out = append(out, float64(b))
		}
	case "nibble":
		for _, b := range src {
			out = append(out, float64(b>>4), float64(b&15))
		}
	case "word16", "word32":
		w := 2
		if seg == "word32" {
			w = 4
		}
		data := append([]byte(nil), src...)
		for len(data)%w != 0 {
			data = append(data, 0)
			pad++
		}
		for i := 0; i < len(data); i += w {
			if w == 2 {
				out = append(out, float64(binary.BigEndian.Uint16(data[i:])))
			} else {
				out = append(out, float64(binary.BigEndian.Uint32(data[i:])))
			}
		}
	default:
		return nil, 0, errors.New("segmentación no válida (byte, nibble, word16, word32)")
	}
	if len(out) == 0 {
		return nil, 0, errors.New("el código no tiene datos")
	}
	if len(out) > MaxValues {
		return nil, 0, fmt.Errorf("demasiados valores (%d; máximo %d)", len(out), MaxValues)
	}
	return out, pad, nil
}

// SelectBasis elige (a, b): canónica (2, 4), adaptativa (a = máx(½, mediana/2), b = 2a) o personalizada.
func SelectBasis(values []float64, mode string, a, b float64) (float64, float64, error) {
	switch mode {
	case "canonical":
		return 2, 4, nil
	case "adaptive":
		s := append([]float64(nil), values...)
		sort.Float64s(s)
		m := s[len(s)/2]
		if len(s)%2 == 0 {
			m = (s[len(s)/2-1] + s[len(s)/2]) / 2
		}
		a = math.Max(0.5, m/2)
		// Se cuantiza a 6 decimales para que la base sea exactamente representable en todos los motores.
		a = math.Round(a*1e6) / 1e6
		return a, 2 * a, nil
	case "custom":
		if !(a > 0 && b > 0 && a <= 1e9 && b <= 1e9) || math.IsNaN(a) || math.IsNaN(b) {
			return 0, 0, errors.New("la base personalizada necesita 0 < a, b ≤ 10⁹")
		}
		return a, b, nil
	}
	return 0, 0, errors.New("modo de base no válido")
}

// Basis devuelve [u_x, u_z, v_y, v_z]. Las conversiones float64(...) explícitas impiden que el
// compilador fusione a*a + n*n en una FMA (Go lo permite en algunas arquitecturas).
func Basis(n, a, b float64) [4]float64 {
	ra := math.Sqrt(float64(a*a) + float64(n*n))
	rb := math.Sqrt(float64(b*b) + float64(n*n))
	return [4]float64{a / ra, n / ra, b / rb, n / rb}
}

func Compute(values []float64, a, b float64) []float64 {
	out := make([]float64, 0, 4*len(values))
	for _, n := range values {
		c := Basis(n, a, b)
		out = append(out, c[:]...)
	}
	return out
}

// Q cuantiza a 12 decimales (redondeo simétrico, mitad lejos de cero).
func Q(x float64) int64 {
	if x < 0 {
		return -int64(math.Floor(-x*1e12 + 0.5))
	}
	return int64(math.Floor(x*1e12 + 0.5))
}

// M cuantiza un parámetro de base a micro-unidades. Q(a) desbordaría int64 con a ≈ 10⁹
// (bases adaptativas de palabras de 32 bits); este fallo lo detectó la verificación Go↔Python.
func M(x float64) int64 { return int64(math.Floor(x*1e6 + 0.5)) }

func header(seg string, a, b float64, n int, src []byte) []byte {
	sum := sha256.Sum256(src)
	return []byte(fmt.Sprintf("%s\nseg=%s\na=%d\nb=%d\ncount=%d\nsrc=%s\n", Protocol, seg, M(a), M(b), n, hex.EncodeToString(sum[:])))
}

func record(i int, n float64, c []float64) []byte {
	r := make([]byte, 44)
	binary.BigEndian.PutUint32(r[0:], uint32(i))
	binary.BigEndian.PutUint64(r[4:], uint64(n))
	for k := 0; k < 4; k++ {
		binary.BigEndian.PutUint64(r[12+8*k:], uint64(Q(c[k])))
	}
	return r
}

type Fingerprint struct {
	Protocol string `json:"protocol"`
	ID       string `json:"id"`
	SHA256   string `json:"sha256"`
	Exact    string `json:"exact"`
	Merkle   string `json:"merkle"`
	SrcHash  string `json:"srcHash"`
	Header   string `json:"header"`
}

var b32 = base32.StdEncoding.WithPadding(base32.NoPadding)

func FormatID(sum []byte) string {
	s := b32.EncodeToString(sum[:15])
	parts := []string{}
	for i := 0; i < len(s); i += 4 {
		parts = append(parts, s[i:i+4])
	}
	return "DVC1-" + strings.Join(parts, "-")
}

func FingerprintOf(src []byte, seg string, a, b float64, values, vec []float64) Fingerprint {
	hd := header(seg, a, b, len(values), src)
	h := sha256.New()
	h.Write(hd)
	var leaves [][]byte
	for i, n := range values {
		r := record(i, n, vec[4*i:4*i+4])
		h.Write(r)
		l := sha256.Sum256(append([]byte{0}, r...))
		leaves = append(leaves, l[:])
	}
	sum := h.Sum(nil)
	e := sha256.New()
	e.Write([]byte("DVC-EXACT/1"))
	var buf [8]byte
	for _, x := range vec {
		binary.BigEndian.PutUint64(buf[:], math.Float64bits(x))
		e.Write(buf[:])
	}
	src256 := sha256.Sum256(src)
	return Fingerprint{Protocol: Protocol, ID: FormatID(sum), SHA256: hex.EncodeToString(sum), Exact: hex.EncodeToString(e.Sum(nil)), Merkle: hex.EncodeToString(merkle(leaves)), SrcHash: hex.EncodeToString(src256[:]), Header: string(hd)}
}

func merkle(level [][]byte) []byte {
	if len(level) == 0 {
		z := sha256.Sum256(nil)
		return z[:]
	}
	for len(level) > 1 {
		var next [][]byte
		for i := 0; i < len(level); i += 2 {
			if i+1 == len(level) {
				next = append(next, level[i]) // el nodo impar asciende sin duplicarse
				continue
			}
			h := sha256.New()
			h.Write([]byte{1})
			h.Write(level[i])
			h.Write(level[i+1])
			next = append(next, h.Sum(nil))
		}
		level = next
	}
	return level[0]
}

// ── Análisis de la transformación (irregularidades y consistencia) ──

type Check struct {
	ID     string `json:"id"`
	Label  string `json:"label"`
	Status string `json:"status"` // ok | warn | fail
	Value  string `json:"value"`
	Detail string `json:"detail"`
}

type Analysis struct {
	Count         int       `json:"count"`
	Min           float64   `json:"min"`
	Max           float64   `json:"max"`
	Mean          float64   `json:"mean"`
	Median        float64   `json:"median"`
	Distinct      int       `json:"distinct"`
	NormErrMax    float64   `json:"normErrMax"`
	RecoverErrMax float64   `json:"recoverErrMax"`
	DetMin        float64   `json:"detMin"`
	DetMean       float64   `json:"detMean"`
	CollapseShare float64   `json:"collapseShare"`
	AngleUVMean   float64   `json:"angleUVMean"`
	AngleUWMean   float64   `json:"angleUWMean"`
	Centroid      []float64 `json:"centroid"`
	Checks        []Check   `json:"checks"`
	Suggest       string    `json:"suggest"`
	Verdict       string    `json:"verdict"`
}

const deg = 180 / math.Pi

func Analyze(values, vec []float64, a, b float64, mode string) Analysis {
	n := len(values)
	an := Analysis{Count: n, Min: math.Inf(1), Max: math.Inf(-1)}
	s := append([]float64(nil), values...)
	sort.Float64s(s)
	an.Median = s[n/2]
	if n%2 == 0 {
		an.Median = (s[n/2-1] + s[n/2]) / 2
	}
	seen := map[float64]bool{}
	var sum, detSum, uvSum, uwSum float64
	cx, cy, cz := 0.0, 0.0, 0.0
	an.DetMin = math.Inf(1)
	collapse := 0
	zeros := 0
	for i, x := range values {
		seen[x] = true
		sum += x
		an.Min, an.Max = math.Min(an.Min, x), math.Max(an.Max, x)
		ux, uz, vy, vz := vec[4*i], vec[4*i+1], vec[4*i+2], vec[4*i+3]
		an.NormErrMax = math.Max(an.NormErrMax, math.Max(math.Abs(math.Hypot(ux, uz)-1), math.Abs(math.Hypot(vy, vz)-1)))
		an.RecoverErrMax = math.Max(an.RecoverErrMax, math.Abs(a*uz/ux-x))
		det := ux * vy // det[û v̂ ŵ] = (a·b)/(√(a²+n²)·√(b²+n²))
		detSum += det
		an.DetMin = math.Min(an.DetMin, det)
		uv := math.Acos(math.Min(1, uz*vz)) * deg // û·v̂ = u_z·v_z
		uw := math.Atan2(ux, uz) * deg            // ángulo entre û y ŵ
		uvSum += uv
		uwSum += uw
		if uw < 1 {
			collapse++
		}
		if x == 0 {
			zeros++
		}
		cx, cy, cz = cx+ux, cy+vy, cz+(uz+vz+1)
	}
	fn := float64(n)
	an.Mean, an.Distinct = sum/fn, len(seen)
	an.DetMean, an.AngleUVMean, an.AngleUWMean = detSum/fn, uvSum/fn, uwSum/fn
	an.CollapseShare = float64(collapse) / fn
	norm := math.Sqrt(cx*cx + cy*cy + cz*cz)
	an.Centroid = []float64{cx / norm, cy / norm, cz / norm}

	st := func(ok, warn bool) string {
		if ok {
			return "ok"
		}
		if warn {
			return "warn"
		}
		return "fail"
	}
	an.Checks = []Check{
		{"norm", "Normalización ‖û‖ = ‖v̂‖ = 1", st(an.NormErrMax <= 4e-16, an.NormErrMax < 1e-12), fmt.Sprintf("%.1e", an.NormErrMax), "Error máximo de norma respecto a 1 (precisión de máquina ≈ 2,2·10⁻¹⁶)."},
		{"recover", "Reversibilidad n = a·u_z/u_x", st(an.RecoverErrMax < 1e-9*math.Max(1, an.Max), an.RecoverErrMax < 1e-6*math.Max(1, an.Max)), fmt.Sprintf("%.1e", an.RecoverErrMax), "Cada n_i se recupera de su vector û: la transformación no pierde información."},
		{"degenerate", "Base no degenerada (det[û v̂ ŵ])", st(an.DetMin > 1e-3, an.DetMin > 1e-6), fmt.Sprintf("mín %.2e", an.DetMin), "Si el determinante tiende a 0, û, v̂ y ŵ se vuelven casi colineales y el sistema pierde condición."},
		{"collapse", "Sin colapso hacia ŵ (ángulo û–ŵ ≥ 1°)", st(an.CollapseShare <= 0.05, an.CollapseShare <= 0.25), fmt.Sprintf("%.1f %%", an.CollapseShare*100), "Con n ≫ a el vector û apunta casi a ŵ y deja de distinguir valores."},
		{"diversity", "Diversidad de valores", st(float64(an.Distinct) >= math.Min(fn, 16)*0.5, an.Distinct > 1), fmt.Sprintf("%d distintos", an.Distinct), "Valores repetidos producen vectores idénticos."},
		{"zeros", "Valores nulos", st(zeros == 0, true), fmt.Sprintf("%d", zeros), "n = 0 da û = (1,0,0) y v̂ = (0,1,0): válido, pero sin componente z."},
	}
	if an.CollapseShare > 0.25 && mode != "adaptive" {
		an.Suggest = "adaptive"
	}
	fails, warns := 0, 0
	for _, c := range an.Checks {
		switch c.Status {
		case "fail":
			fails++
		case "warn":
			warns++
		}
	}
	switch {
	case fails > 0:
		an.Verdict = fmt.Sprintf("Transformación con %d irregularidad(es) crítica(s)", fails)
	case warns > 0:
		an.Verdict = fmt.Sprintf("Transformación válida con %d advertencia(s)", warns)
	default:
		an.Verdict = "Transformación consistente: normalizada, reversible y bien condicionada"
	}
	return an
}
