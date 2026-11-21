// Package eoc implementa el menú EOC (Edit Of Code) de OpencriptG:
//   - Analyze: estructura matemática de un código (entropía de Shannon, pruebas NIST SP 800-22
//     de frecuencia y rachas, chi-cuadrado, correlación serial, histograma).
//   - Logic:   reestructuración con HKDF-SHA256 (RFC 5869): condicionar, dividir o expandir.
//   - Bits:    operaciones a nivel de bit (rotaciones, desplazamientos, XOR, inversión, barajado…).
//   - Matrix:  conversión a un esquema matricial (orden de llenado, transformación, det/rango mod 257).
//
// Todo es determinista a partir de la entrada (la sal de HKDF se pasa explícitamente), de modo que
// el verificador independiente en Python (ocg_eoc.py) puede recalcular y comparar cada resultado.
package eoc

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"math"
	"math/bits"
	"regexp"
	"strings"
)

const MaxBytes = 4096

// ── Decodificación del valor de un código ──

type Field struct {
	Name     string `json:"name"`
	Encoding string `json:"encoding"`
	Bytes    int    `json:"bytes"`
}

var (
	reHex  = regexp.MustCompile(`^[0-9a-fA-F]+$`)
	reUUID = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)
	reB64  = regexp.MustCompile(`^[A-Za-z0-9+/]+={0,2}$`)
	reB64u = regexp.MustCompile(`^[A-Za-z0-9_-]+$`)
	reKV   = regexp.MustCompile(`^\s*([A-Za-z][A-Za-z0-9_]*)\s*=\s*(.+?)\s*$`)
)

func decodeAtom(s string) ([]byte, string, bool) {
	s = strings.TrimSpace(s)
	switch {
	case reUUID.MatchString(s):
		b, _ := hex.DecodeString(strings.ReplaceAll(s, "-", ""))
		return b, "uuid", true
	case len(s) >= 2 && len(s)%2 == 0 && reHex.MatchString(s):
		b, _ := hex.DecodeString(s)
		return b, "hex", true
	case len(s) >= 8 && reB64.MatchString(s) && len(s)%4 == 0:
		if b, err := base64.StdEncoding.DecodeString(s); err == nil && len(b) >= 4 {
			return b, "base64", true
		}
	}
	if len(s) >= 8 && reB64u.MatchString(s) && strings.ContainsAny(s, "-_") || len(s) >= 16 && reB64u.MatchString(s) && !strings.ContainsAny(s, "-_") && len(s)%4 != 0 {
		if b, err := base64.RawURLEncoding.DecodeString(strings.TrimRight(s, "=")); err == nil && len(b) >= 4 {
			return b, "base64url", true
		}
	}
	return nil, "", false
}

// DecodeAtom decodifica un valor simple (hex, UUID, Base64, Base64url). ok = false si es texto.
func DecodeAtom(s string) ([]byte, string, bool) { return decodeAtom(s) }

// PacketField es un campo CLAVE=valor de un paquete, con su valor original y sus bytes.
type PacketField struct {
	Name     string
	Raw      string
	Bytes    []byte
	Encoding string
}

// PacketFields devuelve los campos CLAVE=valor (separados por línea o «;») de un código.
func PacketFields(value string) []PacketField {
	var out []PacketField
	for _, p := range strings.FieldsFunc(strings.TrimSpace(value), func(r rune) bool { return r == '\n' || r == ';' }) {
		m := reKV.FindStringSubmatch(p)
		if m == nil {
			continue
		}
		f := PacketField{Name: m[1], Raw: m[2], Bytes: []byte(m[2]), Encoding: "texto"}
		if b, enc, ok := decodeAtom(m[2]); ok {
			f.Bytes, f.Encoding = b, enc
		}
		out = append(out, f)
	}
	return out
}

// Decode convierte el valor de un código en bytes. Los paquetes (CLAVE=valor por línea o «; »)
// se analizan campo a campo y se concatenan los campos binarios.
func Decode(value string) ([]byte, string, []Field) {
	s := strings.TrimSpace(value)
	if b, enc, ok := decodeAtom(s); ok {
		return b, enc, nil
	}
	parts := strings.FieldsFunc(s, func(r rune) bool { return r == '\n' || r == ';' })
	var out []byte
	var fields []Field
	if len(parts) > 1 || strings.Contains(s, "=") {
		for _, p := range parts {
			m := reKV.FindStringSubmatch(p)
			if m == nil {
				continue
			}
			if b, enc, ok := decodeAtom(m[2]); ok && len(b) >= 4 {
				out = append(out, b...)
				fields = append(fields, Field{Name: m[1], Encoding: enc, Bytes: len(b)})
			}
		}
	}
	if len(out) > 0 {
		return out, "paquete", fields
	}
	return []byte(s), "texto", nil
}

// ── Análisis ──

type Analysis struct {
	Encoding       string   `json:"encoding"`
	Fields         []Field  `json:"fields,omitempty"`
	Bytes          int      `json:"bytes"`
	Bits           int      `json:"bits"`
	Hex            string   `json:"hex"`
	EntropyPerByte float64  `json:"entropyPerByte"`
	EntropyMaxObs  float64  `json:"entropyMaxObs"`
	Ones           int      `json:"ones"`
	OnesRatio      float64  `json:"onesRatio"`
	MonobitP       float64  `json:"monobitP"`
	Runs           int      `json:"runs"`
	RunsExpected   float64  `json:"runsExpected"`
	RunsP          float64  `json:"runsP"`
	RunsApplicable bool     `json:"runsApplicable"`
	LongestRun     int      `json:"longestRun"`
	Chi2           float64  `json:"chi2"`
	Chi2Applicable bool     `json:"chi2Applicable"`
	SerialCorr     float64  `json:"serialCorr"`
	Histogram      [16]int  `json:"histogram"`
	Verdict        string   `json:"verdict"`
	Notes          []string `json:"notes"`
}

func bit(b []byte, i int) int { return int(b[i>>3]>>(7-uint(i&7))) & 1 }

func round(x float64, d int) float64 { p := math.Pow(10, float64(d)); return math.Round(x*p) / p }

func Analyze(b []byte) Analysis {
	a := Analysis{Bytes: len(b), Bits: len(b) * 8, Hex: hex.EncodeToString(b)}
	if len(b) == 0 {
		a.Verdict = "Sin datos"
		return a
	}
	var counts [256]int
	for _, x := range b {
		counts[x]++
		a.Histogram[x>>4]++
		a.Ones += bits.OnesCount8(x)
	}
	n := float64(len(b))
	for _, c := range counts {
		if c > 0 {
			p := float64(c) / n
			a.EntropyPerByte -= p * math.Log2(p)
		}
	}
	a.EntropyPerByte = round(a.EntropyPerByte, 6)
	a.EntropyMaxObs = round(math.Log2(math.Min(256, n)), 6)
	N := float64(a.Bits)
	a.OnesRatio = round(float64(a.Ones)/N, 6)
	// NIST SP 800-22 §2.1 Frequency (Monobit): S = |#1 - #0| / sqrt(n); p = erfc(S/√2)
	sObs := math.Abs(float64(2*a.Ones-a.Bits)) / math.Sqrt(N)
	a.MonobitP = round(math.Erfc(sObs/math.Sqrt2), 6)
	// NIST SP 800-22 §2.3 Runs
	pi := float64(a.Ones) / N
	a.Runs = 1
	cur, longest := 1, 1
	for i := 1; i < a.Bits; i++ {
		if bit(b, i) != bit(b, i-1) {
			a.Runs++
			cur = 1
		} else {
			cur++
			if cur > longest {
				longest = cur
			}
		}
	}
	a.LongestRun = longest
	a.RunsExpected = round(2*N*pi*(1-pi)+1, 4)
	a.RunsApplicable = math.Abs(pi-0.5) < 2/math.Sqrt(N)
	if a.RunsApplicable {
		a.RunsP = round(math.Erfc(math.Abs(float64(a.Runs)-2*N*pi*(1-pi))/(2*math.Sqrt(2*N)*pi*(1-pi))), 6)
	}
	// Chi-cuadrado de bytes (255 g.l.): fiable con ≥ 5 observaciones esperadas por celda.
	exp := n / 256
	for _, c := range counts {
		d := float64(c) - exp
		a.Chi2 += d * d / exp
	}
	a.Chi2 = round(a.Chi2, 4)
	a.Chi2Applicable = len(b) >= 1280
	// Correlación serial (Knuth, TAOCP vol. 2 §3.3.2)
	if len(b) > 1 {
		var s1, s2, s3 float64
		for i := range b {
			u, v := float64(b[i]), float64(b[(i+1)%len(b)])
			s1 += u * v
			s2 += u
			s3 += u * u
		}
		den := n*s3 - s2*s2
		if den != 0 {
			a.SerialCorr = round((n*s1-s2*s2)/den, 6)
		}
	}
	// Veredicto
	switch {
	case a.Bits < 64:
		a.Verdict = "Muestra muy corta: las pruebas estadísticas no son concluyentes"
	case a.MonobitP < 0.01 || (a.RunsApplicable && a.RunsP < 0.01) || !a.RunsApplicable:
		a.Verdict = "Estructura no aleatoria detectada (texto, formato o sesgo de bits)"
	default:
		a.Verdict = "Compatible con datos aleatorios uniformes (pasa frecuencia y rachas, α = 0,01)"
	}
	if a.Bits < 100 {
		a.Notes = append(a.Notes, "NIST recomienda n ≥ 100 bits para las pruebas de frecuencia y rachas.")
	}
	if !a.Chi2Applicable {
		a.Notes = append(a.Notes, "Chi-cuadrado orientativo: hacen falta ≥ 1.280 bytes para 5 observaciones esperadas por valor.")
	}
	return a
}

// ── Reestructuración lógica (HKDF-SHA256, RFC 5869) ──

type Step struct {
	Title   string `json:"title"`
	Formula string `json:"formula"`
	Value   string `json:"value"`
}

type LogicResult struct {
	Profile  string            `json:"profile"`
	Salt     string            `json:"salt"`
	Info     string            `json:"info"`
	PRK      string            `json:"prk"`
	OKM      string            `json:"okm"`
	Value    string            `json:"value"`
	Parts    map[string]string `json:"parts,omitempty"`
	Checksum string            `json:"checksum"`
	Steps    []Step            `json:"steps"`
	Before   Analysis          `json:"before"`
	After    Analysis          `json:"after"`
	EffBits  int               `json:"effectiveBits"`
	Note     string            `json:"note"`
}

func hkdf(ikm, salt, info []byte, L int) (prk, okm []byte) {
	m := hmac.New(sha256.New, salt)
	m.Write(ikm)
	prk = m.Sum(nil)
	var t []byte
	for i := byte(1); len(okm) < L; i++ {
		h := hmac.New(sha256.New, prk)
		h.Write(t)
		h.Write(info)
		h.Write([]byte{i})
		t = h.Sum(nil)
		okm = append(okm, t...)
	}
	return prk, okm[:L]
}

func Encode(b []byte, enc string) string {
	switch enc {
	case "base64":
		return base64.StdEncoding.EncodeToString(b)
	case "base64url":
		return base64.RawURLEncoding.EncodeToString(b)
	default:
		return hex.EncodeToString(b)
	}
}

func short(s string) string {
	if len(s) > 40 {
		return s[:32] + "…" + s[len(s)-6:]
	}
	return s
}

func Logic(src []byte, codeID, profile string, length int, enc string, salt []byte) (LogicResult, error) {
	if len(src) == 0 {
		return LogicResult{}, errors.New("el código no tiene datos")
	}
	if len(salt) != 32 {
		return LogicResult{}, errors.New("la sal debe tener 32 bytes")
	}
	switch length {
	case 16, 32, 48, 64:
	default:
		return LogicResult{}, errors.New("longitud no válida (16, 32, 48 o 64 bytes)")
	}
	L := length
	switch profile {
	case "condition":
		L = 32
	case "split":
		L = 76
	case "expand":
	default:
		return LogicResult{}, errors.New("perfil no válido")
	}
	info := fmt.Sprintf("OpencriptG/EOC/v1|%s|%s", codeID, profile)
	prk, okm := hkdf(src, salt, []byte(info), L)
	sum := sha256.Sum256(okm)
	r := LogicResult{Profile: profile, Salt: hex.EncodeToString(salt), Info: info, PRK: hex.EncodeToString(prk), OKM: hex.EncodeToString(okm), Checksum: hex.EncodeToString(sum[:4])}
	r.Before = Analyze(src)
	r.After = Analyze(okm)
	inBits := int(math.Floor(r.Before.EntropyPerByte * float64(len(src))))
	r.EffBits = int(math.Min(float64(inBits), float64(8*L)))
	r.Steps = []Step{
		{"1 · Material de entrada (IKM)", "IKM = decode(código)", fmt.Sprintf("%d bytes · %s", len(src), short(hex.EncodeToString(src)))},
		{"2 · Extracción (HKDF-Extract)", "PRK = HMAC-SHA256(sal, IKM)", short(r.PRK)},
		{"3 · Expansión (HKDF-Expand)", fmt.Sprintf("T(i) = HMAC-SHA256(PRK, T(i−1) ‖ info ‖ i) · OKM = T(1)‖…  (L = %d)", L), short(r.OKM)},
	}
	if profile == "split" {
		r.Parts = map[string]string{"encKey": Encode(okm[:32], enc), "macKey": Encode(okm[32:64], enc), "nonce": Encode(okm[64:76], enc)}
		r.Value = r.Parts["encKey"]
		r.Steps = append(r.Steps, Step{"4 · División", "OKM = clave_cifrado[0..32) ‖ clave_MAC[32..64) ‖ nonce[64..76)", "3 piezas independientes"})
	} else {
		r.Value = Encode(okm, enc)
		r.Steps = append(r.Steps, Step{"4 · Codificación", "valor = " + enc + "(OKM)", short(r.Value)})
	}
	r.Steps = append(r.Steps, Step{"5 · Integridad", "checksum = SHA-256(OKM)[0..4)", r.Checksum})
	r.Note = fmt.Sprintf("HKDF uniformiza y reestructura el material, pero no crea entropía: la seguridad efectiva es ≤ min(entropía de entrada, %d bits).", 8*L)
	return r, nil
}

// ── Operaciones con bits ──

type BitOp struct {
	Op    string `json:"op"`
	N     int    `json:"n,omitempty"`
	Mask  string `json:"mask,omitempty"`
	Index int    `json:"index,omitempty"`
}

type BitsResult struct {
	Out        string  `json:"out"`
	Hamming    int     `json:"hamming"`
	Avalanche  float64 `json:"avalanche"`
	Reversible bool    `json:"reversible"`
	Inverse    []BitOp `json:"inverse,omitempty"`
}

func ApplyBits(src []byte, ops []BitOp) (BitsResult, error) {
	if len(src) == 0 || len(src) > MaxBytes {
		return BitsResult{}, fmt.Errorf("el código debe tener entre 1 y %d bytes", MaxBytes)
	}
	if len(ops) > 64 {
		return BitsResult{}, errors.New("máximo 64 operaciones")
	}
	cur := append([]byte(nil), src...)
	N := len(cur) * 8
	get := func(b []byte, i int) byte { return b[i>>3] >> (7 - uint(i&7)) & 1 }
	set := func(b []byte, i int, v byte) {
		if v == 1 {
			b[i>>3] |= 1 << (7 - uint(i&7))
		} else {
			b[i>>3] &^= 1 << (7 - uint(i&7))
		}
	}
	perm := func(f func(i int) int) { // out[i] = cur[f(i)]
		out := make([]byte, len(cur))
		for i := 0; i < N; i++ {
			if j := f(i); j >= 0 {
				set(out, i, get(cur, j))
			}
		}
		cur = out
	}
	rev := true
	var inv []BitOp
	for _, o := range ops {
		n := ((o.N % N) + N) % N
		switch o.Op {
		case "rotl":
			perm(func(i int) int { return (i + n) % N })
			inv = append([]BitOp{{Op: "rotr", N: o.N}}, inv...)
		case "rotr":
			perm(func(i int) int { return (i - n + N) % N })
			inv = append([]BitOp{{Op: "rotl", N: o.N}}, inv...)
		case "shl":
			k := o.N
			perm(func(i int) int {
				if i+k < N {
					return i + k
				}
				return -1
			})
			rev = false
		case "shr":
			k := o.N
			perm(func(i int) int {
				if i-k >= 0 {
					return i - k
				}
				return -1
			})
			rev = false
		case "not":
			for i := range cur {
				cur[i] = ^cur[i]
			}
			inv = append([]BitOp{o}, inv...)
		case "xor":
			m, err := hex.DecodeString(strings.TrimSpace(o.Mask))
			if err != nil || len(m) == 0 {
				return BitsResult{}, errors.New("máscara XOR: usa hexadecimal, p. ej. a5 o ff00")
			}
			for i := range cur {
				cur[i] ^= m[i%len(m)]
			}
			inv = append([]BitOp{o}, inv...)
		case "reverse":
			perm(func(i int) int { return N - 1 - i })
			inv = append([]BitOp{o}, inv...)
		case "swapnibbles":
			for i := range cur {
				cur[i] = cur[i]<<4 | cur[i]>>4
			}
			inv = append([]BitOp{o}, inv...)
		case "bswap":
			for i, j := 0, len(cur)-1; i < j; i, j = i+1, j-1 {
				cur[i], cur[j] = cur[j], cur[i]
			}
			inv = append([]BitOp{o}, inv...)
		case "flip":
			if o.Index < 0 || o.Index >= N {
				return BitsResult{}, errors.New("índice de bit fuera de rango")
			}
			set(cur, o.Index, get(cur, o.Index)^1)
			inv = append([]BitOp{o}, inv...)
		case "interleave": // barajado perfecto: out[2i]=in[i], out[2i+1]=in[i+N/2]
			h := N / 2
			perm(func(i int) int {
				if i%2 == 0 {
					return i / 2
				}
				return i/2 + h
			})
			inv = append([]BitOp{{Op: "deinterleave"}}, inv...)
		case "deinterleave":
			h := N / 2
			perm(func(i int) int {
				if i < h {
					return 2 * i
				}
				return 2*(i-h) + 1
			})
			inv = append([]BitOp{{Op: "interleave"}}, inv...)
		default:
			return BitsResult{}, fmt.Errorf("operación desconocida: %s", o.Op)
		}
	}
	r := BitsResult{Out: hex.EncodeToString(cur), Reversible: rev}
	for i := range cur {
		r.Hamming += bits.OnesCount8(cur[i] ^ src[i])
	}
	r.Avalanche = round(float64(r.Hamming)*100/float64(N), 4)
	if rev {
		r.Inverse = inv
	}
	return r, nil
}

// ── Esquema matricial ──

type MatrixResult struct {
	Rows       int     `json:"rows"`
	Cols       int     `json:"cols"`
	Order      string  `json:"order"`
	Transform  string  `json:"transform"`
	Padding    int     `json:"padding"`
	PadMode    string  `json:"padMode"`
	Matrix     [][]int `json:"matrix"`
	Det257     int     `json:"det257"`
	Rank257    int     `json:"rank257"`
	Square     bool    `json:"square"`
	Invertible bool    `json:"invertible"`
	RoundTrip  bool    `json:"roundTrip"`
}

func fillOrder(rows, cols int, order string) ([][2]int, error) {
	var p [][2]int
	switch order {
	case "row":
		for r := 0; r < rows; r++ {
			for c := 0; c < cols; c++ {
				p = append(p, [2]int{r, c})
			}
		}
	case "column":
		for c := 0; c < cols; c++ {
			for r := 0; r < rows; r++ {
				p = append(p, [2]int{r, c})
			}
		}
	case "snake":
		for r := 0; r < rows; r++ {
			for k := 0; k < cols; k++ {
				c := k
				if r%2 == 1 {
					c = cols - 1 - k
				}
				p = append(p, [2]int{r, c})
			}
		}
	case "spiral":
		top, bot, left, right := 0, rows-1, 0, cols-1
		for top <= bot && left <= right {
			for c := left; c <= right; c++ {
				p = append(p, [2]int{top, c})
			}
			for r := top + 1; r <= bot; r++ {
				p = append(p, [2]int{r, right})
			}
			if top < bot {
				for c := right - 1; c >= left; c-- {
					p = append(p, [2]int{bot, c})
				}
			}
			if left < right {
				for r := bot - 1; r > top; r-- {
					p = append(p, [2]int{r, left})
				}
			}
			top, bot, left, right = top+1, bot-1, left+1, right-1
		}
	case "zigzag": // diagonales alternas (estilo JPEG)
		for s := 0; s <= rows+cols-2; s++ {
			var d [][2]int
			for r := 0; r < rows; r++ {
				if c := s - r; c >= 0 && c < cols {
					d = append(d, [2]int{r, c})
				}
			}
			if s%2 == 0 {
				for i, j := 0, len(d)-1; i < j; i, j = i+1, j-1 {
					d[i], d[j] = d[j], d[i]
				}
			}
			p = append(p, d...)
		}
	default:
		return nil, errors.New("orden no válido")
	}
	return p, nil
}

func transform(m [][]int, t string) [][]int {
	R, C := len(m), len(m[0])
	switch t {
	case "transpose":
		o := make([][]int, C)
		for c := range o {
			o[c] = make([]int, R)
			for r := 0; r < R; r++ {
				o[c][r] = m[r][c]
			}
		}
		return o
	case "rot90": // horario
		o := make([][]int, C)
		for c := range o {
			o[c] = make([]int, R)
			for r := 0; r < R; r++ {
				o[c][R-1-r] = m[r][c]
			}
		}
		return o
	}
	return m
}

func untransform(m [][]int, t string) [][]int {
	switch t {
	case "transpose":
		return transform(m, "transpose")
	case "rot90":
		return transform(transform(transform(m, "rot90"), "rot90"), "rot90")
	}
	return m
}

// detRank calcula determinante y rango módulo el primo 257 (los bytes 0..255 son elementos del cuerpo).
func detRank(m [][]int) (int, int) {
	const p = 257
	n := len(m)
	a := make([][]int, n)
	for i := range m {
		a[i] = append([]int(nil), m[i]...)
	}
	cols := len(a[0])
	det, rank := 1, 0
	inv := func(x int) int { // Fermat: x^(p-2)
		r, b, e := 1, x%p, p-2
		for e > 0 {
			if e&1 == 1 {
				r = r * b % p
			}
			b = b * b % p
			e >>= 1
		}
		return r
	}
	for c := 0; c < cols && rank < n; c++ {
		piv := -1
		for r := rank; r < n; r++ {
			if a[r][c]%p != 0 {
				piv = r
				break
			}
		}
		if piv < 0 {
			det = 0
			continue
		}
		if piv != rank {
			a[piv], a[rank] = a[rank], a[piv]
			det = (p - det) % p
		}
		det = det * a[rank][c] % p
		iv := inv(a[rank][c])
		for r := rank + 1; r < n; r++ {
			f := a[r][c] * iv % p
			for k := c; k < cols; k++ {
				a[r][k] = ((a[r][k]-f*a[rank][k])%p + p) % p
			}
		}
		rank++
	}
	if rank < n || len(m) != cols {
		det = 0
	}
	return det, rank
}

func ToMatrix(src []byte, order string, cols int, pad, tr string) (MatrixResult, error) {
	n := len(src)
	if n == 0 || n > MaxBytes {
		return MatrixResult{}, fmt.Errorf("el código debe tener entre 1 y %d bytes", MaxBytes)
	}
	if cols <= 0 {
		cols = int(math.Ceil(math.Sqrt(float64(n))))
	}
	if cols > 128 {
		return MatrixResult{}, errors.New("máximo 128 columnas")
	}
	rows := (n + cols - 1) / cols
	if pad != "zero" && pad != "pkcs7" {
		return MatrixResult{}, errors.New("relleno no válido")
	}
	if tr != "none" && tr != "transpose" && tr != "rot90" {
		return MatrixResult{}, errors.New("transformación no válida")
	}
	padN := rows*cols - n
	data := append([]byte(nil), src...)
	for i := 0; i < padN; i++ {
		if pad == "pkcs7" {
			data = append(data, byte(padN))
		} else {
			data = append(data, 0)
		}
	}
	pos, err := fillOrder(rows, cols, order)
	if err != nil {
		return MatrixResult{}, err
	}
	m := make([][]int, rows)
	for r := range m {
		m[r] = make([]int, cols)
	}
	for i, rc := range pos {
		m[rc[0]][rc[1]] = int(data[i])
	}
	out := transform(m, tr)
	res := MatrixResult{Rows: len(out), Cols: len(out[0]), Order: order, Transform: tr, Padding: padN, PadMode: pad, Matrix: out, Square: len(out) == len(out[0])}
	res.Det257, res.Rank257 = detRank(out)
	res.Invertible = res.Square && res.Det257 != 0
	// Ida y vuelta: deshacer la transformación y leer en el mismo orden debe devolver la entrada.
	back := untransform(out, tr)
	rt := make([]byte, 0, len(pos))
	for _, rc := range pos {
		rt = append(rt, byte(back[rc[0]][rc[1]]))
	}
	res.RoundTrip = string(rt[:n]) == string(src)
	return res, nil
}
