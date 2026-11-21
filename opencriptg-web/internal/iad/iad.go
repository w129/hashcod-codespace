// Package iad implementa «In Attack Done»: un cifrador por bloques E, D que lleva un componente
// del código A (bloque PT de n = 128 bits) al componente del código B (bloque CT de n bits) y de
// vuelta, con una clave de k = 256 bits por bloque.
//
// Construcción (Even–Mansour, 1991; con la permutación pública P = AES-256 bajo una clave fija):
//
//	E_i(x) = P(x ⊕ K1_i) ⊕ K2_i        D_i(y) = P⁻¹(y ⊕ K2_i) ⊕ K1_i
//	K1_i   = HKDF-SHA256(semilla, "OpencriptG/IAD/v1", "K1/i")   (secreta, aleatoria)
//	K2_i   = P(A_i ⊕ K1_i) ⊕ B_i                                   ⇒ E_i(A_i) = B_i,  D_i(B_i) = A_i
//
// Cálculo sobre el bloque 0:
//   - Derivada booleana ∂_i E(x) = E(x) ⊕ E(x ⊕ e_i) y su «jacobiano» J_ij = Pr[∂_i E_j = 1] (SAC).
//   - Espectro de Walsh–Hadamard W_f(a) = Σ_u (−1)^{f(u) ⊕ a·u}, no linealidad y Parseval Σ W² = 2^{2m}.
//   - Tabla de distribución de diferencias (DDT) y uniformidad diferencial δ.
//
// Ataque: Even–Mansour de juguete con n = 16 bits y la misma estructura; con D pares conocidos
// (x, E(x)) se recorre el espacio de K1 (2^16) y se cuentan las claves consistentes.
package iad

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"math"
	"math/bits"
	"time"

	"golang.org/x/crypto/hkdf"
)

const (
	N        = 16 // bytes por bloque (n = 128 bits)
	MaxBlock = 4
	Salt     = "OpencriptG/IAD/v1"
	PLabel   = "OpencriptG/IAD/P/v1"
)

// PKey es la clave pública fija de la permutación P = AES-256.
func PKey() []byte { s := sha256.Sum256([]byte(PLabel)); return s[:] }

var pBlock cipher.Block

func init() {
	b, err := aes.NewCipher(PKey())
	if err != nil {
		panic(err)
	}
	pBlock = b
}

func P(x []byte) []byte    { o := make([]byte, N); pBlock.Encrypt(o, x); return o }
func PInv(y []byte) []byte { o := make([]byte, N); pBlock.Decrypt(o, y); return o }

func xor(a, b []byte) []byte {
	o := make([]byte, len(a))
	for i := range a {
		o[i] = a[i] ^ b[i]
	}
	return o
}

func kdf(seed []byte, info string, n int) []byte {
	k := make([]byte, n)
	if _, err := io.ReadFull(hkdf.New(sha256.New, seed, []byte(Salt), []byte(info)), k); err != nil {
		panic(err)
	}
	return k
}

type Key struct{ K1, K2 [][]byte }

func (k Key) E(i int, x []byte) []byte { return xor(P(xor(x, k.K1[i])), k.K2[i]) }
func (k Key) D(i int, y []byte) []byte { return xor(PInv(xor(y, k.K2[i])), k.K1[i]) }

// Derive construye la clave que transporta A → B (bloque a bloque).
func Derive(seed, a, b []byte) Key {
	m := len(a) / N
	k := Key{}
	for i := 0; i < m; i++ {
		k1 := kdf(seed, fmt.Sprintf("K1/%d", i), N)
		k.K1 = append(k.K1, k1)
		k.K2 = append(k.K2, xor(P(xor(a[i*N:(i+1)*N], k1)), b[i*N:(i+1)*N]))
	}
	return k
}

type BlockRow struct {
	I      int    `json:"i"`
	A      string `json:"a"`
	B      string `json:"b"`
	K1     string `json:"k1"`
	K2     string `json:"k2"`
	EA     string `json:"eA"`
	DB     string `json:"dB"`
	OkE    bool   `json:"okE"`
	OkD    bool   `json:"okD"`
	Ham    int    `json:"ham"`
	Steps  []Step `json:"steps"`
	StepsD []Step `json:"stepsD"`
}

type Step struct {
	Label string `json:"label"`
	Hex   string `json:"hex"`
}

type Transport struct {
	Blocks  []BlockRow `json:"blocks"`
	NBits   int        `json:"nBits"`
	KBits   int        `json:"kBits"`
	AllOK   bool       `json:"allOK"`
	Ham     int        `json:"ham"`
	HamZ    float64    `json:"hamZ"`
	Corr    float64    `json:"corr"`
	ProbeIn string     `json:"probeIn"`
	ProbeE  string     `json:"probeE"`
	ProbeD  string     `json:"probeD"`
	ProbeRT bool       `json:"probeRoundTrip"`
	PKeyFp  string     `json:"pKeyFp"`
	Elapsed float64    `json:"elapsedMs"`
}

func popc(b []byte) int {
	c := 0
	for _, x := range b {
		c += bits.OnesCount8(x)
	}
	return c
}

func h(b []byte) string { return hex.EncodeToString(b) }

// Run transporta A → B con E y B → A con D, y prueba una entrada arbitraria (probe) ida y vuelta.
func Run(seed, a, b, probe []byte) (Transport, Key, error) {
	t0 := time.Now()
	if len(a) != len(b) || len(a) == 0 || len(a)%N != 0 || len(a)/N > MaxBlock {
		return Transport{}, Key{}, errors.New("los componentes deben tener 1–4 bloques de 16 bytes")
	}
	if len(probe) != N {
		probe = kdf(seed, "probe", N)
	}
	k := Derive(seed, a, b)
	t := Transport{NBits: 8 * N, KBits: 2 * 8 * N, AllOK: true}
	for i := range k.K1 {
		ai, bi := a[i*N:(i+1)*N], b[i*N:(i+1)*N]
		u := xor(ai, k.K1[i])
		v := P(u)
		ea := xor(v, k.K2[i])
		vd := xor(bi, k.K2[i])
		wd := PInv(vd)
		db := xor(wd, k.K1[i])
		r := BlockRow{I: i, A: h(ai), B: h(bi), K1: h(k.K1[i]), K2: h(k.K2[i]), EA: h(ea), DB: h(db), Ham: popc(xor(ai, bi)),
			Steps:  []Step{{"x = A_i", h(ai)}, {"x ⊕ K1", h(u)}, {"P(x ⊕ K1)", h(v)}, {"⊕ K2 = B_i", h(ea)}},
			StepsD: []Step{{"y = B_i", h(bi)}, {"y ⊕ K2", h(vd)}, {"P⁻¹(y ⊕ K2)", h(wd)}, {"⊕ K1 = A_i", h(db)}}}
		r.OkE, r.OkD = r.EA == r.B, r.DB == r.A
		t.AllOK = t.AllOK && r.OkE && r.OkD
		t.Blocks = append(t.Blocks, r)
	}
	nb := 8 * len(a)
	t.Ham = popc(xor(a, b))
	t.HamZ = round((float64(t.Ham)-float64(nb)/2)/math.Sqrt(float64(nb)/4), 6)
	t.Corr = round(1-2*float64(t.Ham)/float64(nb), 6)
	t.ProbeIn = h(probe)
	pe := k.E(0, probe)
	pd := k.D(0, probe)
	t.ProbeE, t.ProbeD = h(pe), h(pd)
	t.ProbeRT = h(k.D(0, pe)) == t.ProbeIn && h(k.E(0, pd)) == t.ProbeIn
	fp := sha256.Sum256(PKey())
	t.PKeyFp = h(fp[:8])
	t.Elapsed = round(float64(time.Since(t0).Microseconds())/1000, 3)
	return t, k, nil
}

func round(x float64, d int) float64 { p := math.Pow(10, float64(d)); return math.Round(x*p) / p }

func bit(b []byte, i int) int { return int(b[i>>3]>>(7-uint(i&7))) & 1 }

// ── Cálculo ──

type Calculus struct {
	Samples   int         `json:"samples"`
	SACMean   float64     `json:"sacMean"`
	SACMaxDev float64     `json:"sacMaxDev"`
	SACChi2   float64     `json:"sacChi2"`
	SACDof    int         `json:"sacDof"`
	SACGrid   [][]float64 `json:"sacGrid"` // 32×32 (promedio de 4×4)
	AvalMin   float64     `json:"avalMin"`
	AvalMax   float64     `json:"avalMax"`
	Whitening bool        `json:"whiteningInvariant"` // ∂E = ∂P: K1, K2 no cambian las derivadas
	WalshBit  int         `json:"walshBit"`
	Walsh     []int       `json:"walsh"`
	NLMin     int         `json:"nlMin"`
	NLMean    float64     `json:"nlMean"`
	NLMax     int         `json:"nlMax"`
	NLBent    int         `json:"nlBent"`
	Parseval  bool        `json:"parseval"`
	Delta     int         `json:"delta"`
	DeltaP    float64     `json:"deltaP"`
	DDTHist   []int       `json:"ddtHist"` // cuántas entradas (Δin ≠ 0) valen 0, 2, 4, …
	Elapsed   float64     `json:"elapsedMs"`
}

func sample(seed []byte, tag string, s int) []byte {
	var c [4]byte
	binary.BigEndian.PutUint32(c[:], uint32(s))
	d := sha256.Sum256(append(append(append([]byte{}, seed...), tag...), c[:]...))
	return d[:N]
}

func fwht(w []int) {
	for l := 1; l < len(w); l <<= 1 {
		for i := 0; i < len(w); i += l << 1 {
			for j := i; j < i+l; j++ {
				x, y := w[j], w[j+l]
				w[j], w[j+l] = x+y, x-y
			}
		}
	}
}

// Analyze estudia E_0 (bloque 0). base es A_0; walshBit elige el bit de salida cuyo espectro se devuelve.
func Analyze(k Key, seed, base []byte, samples, walshBit int) Calculus {
	t0 := time.Now()
	if samples < 8 {
		samples = 8
	}
	if samples > 256 {
		samples = 256
	}
	nb := 8 * N
	cnt := make([][]int, nb)
	for i := range cnt {
		cnt[i] = make([]int, nb)
	}
	inv := true
	for s := 0; s < samples; s++ {
		x := sample(seed, "sac", s)
		y := k.E(0, x)
		for i := 0; i < nb; i++ {
			xi := append([]byte{}, x...)
			xi[i>>3] ^= 0x80 >> uint(i&7)
			d := xor(y, k.E(0, xi))
			if s == 0 && i < 8 { // ∂_i E(x ⊕ K1) = ∂_i P(x ⊕ K1): las claves de blanqueo no cambian la derivada
				u := xor(x, k.K1[0])
				ui := append([]byte{}, u...)
				ui[i>>3] ^= 0x80 >> uint(i&7)
				inv = inv && h(xor(P(u), P(ui))) == h(d)
			}
			for j := 0; j < nb; j++ {
				cnt[i][j] += bit(d, j)
			}
		}
	}
	c := Calculus{Samples: samples, SACDof: nb * nb, Whitening: inv, AvalMin: 1, NLBent: 120}
	sum, maxDev, chi := 0.0, 0.0, 0.0
	e := float64(samples) / 2
	for i := 0; i < nb; i++ {
		row := 0.0
		for j := 0; j < nb; j++ {
			f := float64(cnt[i][j]) / float64(samples)
			sum += f
			row += f
			maxDev = math.Max(maxDev, math.Abs(f-0.5))
			chi += (float64(cnt[i][j]) - e) * (float64(cnt[i][j]) - e) / (e / 2)
		}
		row /= float64(nb)
		c.AvalMin, c.AvalMax = math.Min(c.AvalMin, row), math.Max(c.AvalMax, row)
	}
	c.SACMean, c.SACMaxDev, c.SACChi2 = round(sum/float64(nb*nb), 6), round(maxDev, 6), round(chi, 4) // χ² es múltiplo de 1/16 (4 decimales exactos): sin empates de redondeo
	c.AvalMin, c.AvalMax = round(c.AvalMin, 6), round(c.AvalMax, 6)
	for gi := 0; gi < 32; gi++ {
		r := make([]float64, 32)
		for gj := 0; gj < 32; gj++ {
			s := 0
			for a := 0; a < 4; a++ {
				for b := 0; b < 4; b++ {
					s += cnt[gi*4+a][gj*4+b]
				}
			}
			r[gj] = round(float64(s)/float64(16*samples), 4)
		}
		c.SACGrid = append(c.SACGrid, r)
	}
	// Walsh–Hadamard y DDT sobre la restricción al último byte de entrada.
	outs := make([][]byte, 256)
	for u := 0; u < 256; u++ {
		x := append([]byte{}, base[:N]...)
		x[N-1] = byte(u)
		outs[u] = k.E(0, x)
	}
	if walshBit < 0 || walshBit >= nb {
		walshBit = 0
	}
	c.WalshBit, c.NLMin, c.Parseval = walshBit, 1<<30, true
	nlSum := 0
	for j := 0; j < nb; j++ {
		w := make([]int, 256)
		for u := 0; u < 256; u++ {
			w[u] = 1 - 2*bit(outs[u], j)
		}
		fwht(w)
		mx, sq := 0, 0
		for _, v := range w {
			if v < 0 {
				v = -v
			}
			mx = max(mx, v)
			sq += v * v
		}
		c.Parseval = c.Parseval && sq == 65536
		nl := 128 - mx/2
		nlSum += nl
		c.NLMin, c.NLMax = min(c.NLMin, nl), max(c.NLMax, nl)
		if j == walshBit {
			c.Walsh = w
		}
	}
	c.NLMean = round(float64(nlSum)/float64(nb), 4)
	g := make([]int, 256)
	for u := range g {
		g[u] = int(outs[u][N-1])
	}
	hist := map[int]int{}
	for d := 1; d < 256; d++ {
		row := make([]int, 256)
		for u := 0; u < 256; u++ {
			row[g[u]^g[u^d]]++
		}
		for _, v := range row {
			hist[v]++
			c.Delta = max(c.Delta, v)
		}
	}
	for v := 0; v <= c.Delta; v += 2 {
		c.DDTHist = append(c.DDTHist, hist[v])
	}
	c.DeltaP = round(float64(c.Delta)/256, 6)
	c.Elapsed = round(float64(time.Since(t0).Microseconds())/1000, 3)
	return c
}

// ── Ataque de texto conocido sobre Even–Mansour de 16 bits ──

type Toy struct{ f [4][256]byte }

// NewToy construye P16: Feistel de 4 rondas sobre mitades de 8 bits con F_r(x) = AES_P(r‖x)[0].
func NewToy() *Toy {
	t := &Toy{}
	for r := 0; r < 4; r++ {
		for x := 0; x < 256; x++ {
			in := make([]byte, N)
			in[0], in[1] = byte(r), byte(x)
			t.f[r][x] = P(in)[0]
		}
	}
	return t
}

func (t *Toy) P(x uint16) uint16 {
	l, r := byte(x>>8), byte(x)
	for i := 0; i < 4; i++ {
		l, r = r, l^t.f[i][r]
	}
	return uint16(l)<<8 | uint16(r)
}

type Attack struct {
	NBits      int       `json:"nBits"`
	KBits      int       `json:"kBits"`
	Pairs      int       `json:"pairs"`
	Known      []string  `json:"known"` // "x→y" en hex
	Trials     int       `json:"trials"`
	Candidates int       `json:"candidates"`
	Sample     []string  `json:"sample"` // hasta 6 claves consistentes K1:K2
	TrueKey    string    `json:"trueKey"`
	Found      bool      `json:"found"`
	Unique     bool      `json:"unique"`
	ByPairs    []int     `json:"byPairs"` // candidatos con 1, 2, 3 y 4 pares
	Expected   []float64 `json:"expected"`
	Elapsed    float64   `json:"elapsedMs"`
}

// RunAttack: el atacante conoce P16 y D pares (x_t, y_t = E16(x_t)); recorre K1 ∈ [0, 2^16),
// deduce K2 = P(x_0 ⊕ K1) ⊕ y_0 del primer par y comprueba el resto.
func RunAttack(seed, a []byte, pairs int) Attack {
	t0 := time.Now()
	if pairs < 1 {
		pairs = 1
	}
	if pairs > 4 {
		pairs = 4
	}
	toy := NewToy()
	kk := kdf(seed, "toy", 4)
	k1, k2 := binary.BigEndian.Uint16(kk), binary.BigEndian.Uint16(kk[2:])
	var xs []uint16
	seen := map[uint16]bool{}
	for i := 0; len(xs) < 4; i++ {
		var x uint16
		if 2*i+1 < len(a) {
			x = binary.BigEndian.Uint16(a[2*i:])
		} else {
			x = binary.BigEndian.Uint16(sample(seed, "toy-pt", i))
		}
		if !seen[x] {
			seen[x] = true
			xs = append(xs, x)
		}
	}
	ys := make([]uint16, 4)
	for i, x := range xs {
		ys[i] = toy.P(x^k1) ^ k2
	}
	at := Attack{NBits: 16, KBits: 32, Pairs: pairs, Trials: 1 << 16, TrueKey: fmt.Sprintf("%04x:%04x", k1, k2), ByPairs: make([]int, 4)}
	for i := 0; i < pairs; i++ {
		at.Known = append(at.Known, fmt.Sprintf("%04x→%04x", xs[i], ys[i]))
	}
	for c := 0; c < 1<<16; c++ {
		g1 := uint16(c)
		g2 := toy.P(xs[0]^g1) ^ ys[0]
		ok := 1
		for t := 1; t < 4; t++ {
			if toy.P(xs[t]^g1)^g2 != ys[t] {
				break
			}
			ok++
		}
		for d := 0; d < ok; d++ {
			at.ByPairs[d]++
		}
		if ok >= pairs {
			if len(at.Sample) < 6 {
				at.Sample = append(at.Sample, fmt.Sprintf("%04x:%04x", g1, g2))
			}
			if g1 == k1 && g2 == k2 {
				at.Found = true
			}
		}
	}
	at.Candidates = at.ByPairs[pairs-1]
	at.Unique = at.Candidates == 1 && at.Found
	for d := 1; d <= 4; d++ { // E[#] = 1 + (2^16 − 1)·2^{−16(d−1)}
		at.Expected = append(at.Expected, round(1+65535*math.Pow(2, -16*float64(d-1)), 6))
	}
	at.Elapsed = round(float64(time.Since(t0).Microseconds())/1000, 3)
	return at
}
