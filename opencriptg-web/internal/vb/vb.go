// Package vb implementa «Vertical breakdown»: un código generado (la clave k) se descompone en
// 20 partes k_1 … k_20 («key expansion»), a cada parte se le añade una variable (k_i·x^(20−i)) y
// juntas forman la expresión algebraica
//
//	P(x) = x^20 + k_1·x^19 + k_2·x^18 + … + k_19·x + k_20      (en GF(p), p = 2^255 − 19)
//
// que se evalúa con una cadena de rondas como la de un cifrador iterado:
//
//	y_0 = 1,   y_i = R(k_i, y_{i−1}) = y_{i−1}·m + k_i,   c = y_20 = P(m)     (esquema de Horner)
//
// La derivada se obtiene en la misma cadena (diferenciación automática con coeficientes de Taylor):
// cada ronda propaga t_j ← t_j·m + t_{j−1} y t_0 ← t_0·m + k_i, de modo que P^(j)(m) = j!·t_j.
package vb

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
	"strings"
)

const Parts = 20

// Prime p = 2^255 − 19 (el cuerpo de Curve25519).
var Prime = new(big.Int).Sub(new(big.Int).Lsh(big.NewInt(1), 255), big.NewInt(19))

type Part struct {
	I       int    `json:"i"`
	Off     int    `json:"off"`
	Len     int    `json:"len"`
	Hex     string `json:"hex"`
	Value   string `json:"value"` // k_i en decimal (reducido mod p)
	Exp     int    `json:"exp"`   // exponente de la variable: 20 − i
	Reduced bool   `json:"reduced"`
}

type Term struct {
	Coef string `json:"coef"` // decimal
	Exp  int    `json:"exp"`
	Sym  string `json:"sym"` // «k_7», «1», «20·k_3»…
}

type Round struct {
	I  int    `json:"i"`
	K  string `json:"k"`
	Y  string `json:"y"`  // t_0 tras la ronda (hex 64)
	DY string `json:"dy"` // P^(order) parcial = order!·t_order tras la ronda (hex 64)
}

type Result struct {
	Bytes     int      `json:"bytes"`
	Parts     []Part   `json:"parts"`
	Expr      []Term   `json:"expr"`
	Deriv     []Term   `json:"deriv"`
	Order     int      `json:"order"`
	M         string   `json:"m"`
	C         string   `json:"c"`  // P(m) — code de la expresión (32 bytes hex)
	CD        string   `json:"cd"` // P^(order)(m) — code de la derivada
	Rounds    []Round  `json:"rounds"`
	Taylor    []string `json:"taylor"` // t_j = P^(j)(m)/j!, j = 0..20 (hex)
	ExprHash  string   `json:"exprHash"`
	Canonical string   `json:"canonical"`
	Checks    Checks   `json:"checks"`
}

type Checks struct {
	HornerEqSum  bool `json:"hornerEqSum"`  // cadena de rondas = Σ coef·m^e
	DerivEqSum   bool `json:"derivEqSum"`   // AD (Taylor) = Σ de la derivada simbólica
	TaylorShift  bool `json:"taylorShift"`  // P(m+1) = Σ_j P^(j)(m)/j!  (teorema de Taylor, exacto en polinomios)
	DegreeOK     bool `json:"degreeOK"`     // P^(21) ≡ 0 y P^(20) = 20!
	AllPartsUsed bool `json:"allPartsUsed"` // las 20 partes cubren el código sin solaparse
}

// ErrShort se devuelve cuando el código no alcanza para 20 partes.
type ErrShort struct{ Have int }

func (e ErrShort) Error() string {
	return fmt.Sprintf("Este código tiene %d bytes y no alcanza para %d partes (se necesita al menos 1 byte por parte, %d bytes en total). Elige un código más largo: SHA-512, una clave con IV, un token largo…", e.Have, Parts, Parts)
}

// Split reparte los bytes en 20 partes contiguas de tamaño ⌈L/20⌉ o ⌊L/20⌋.
func Split(src []byte) ([]Part, []*big.Int, error) {
	if len(src) < Parts {
		return nil, nil, ErrShort{Have: len(src)}
	}
	base, extra := len(src)/Parts, len(src)%Parts
	var out []Part
	var ks []*big.Int
	off := 0
	for i := 1; i <= Parts; i++ {
		n := base
		if i <= extra {
			n++
		}
		chunk := src[off : off+n]
		v := new(big.Int).SetBytes(chunk)
		red := v.Cmp(Prime) >= 0
		v.Mod(v, Prime)
		out = append(out, Part{I: i, Off: off, Len: n, Hex: hex.EncodeToString(chunk), Value: v.String(), Exp: Parts - i, Reduced: red})
		ks = append(ks, v)
		off += n
	}
	return out, ks, nil
}

func hex32(x *big.Int) string { return fmt.Sprintf("%064x", x) }

// DefaultM deriva el punto de evaluación m del propio código: SHA-256("OpencriptG/VB/m" ‖ código) mod p.
func DefaultM(src []byte) *big.Int {
	h := sha256.Sum256(append([]byte("OpencriptG/VB/m"), src...))
	return new(big.Int).Mod(new(big.Int).SetBytes(h[:]), Prime)
}

// ParseM acepta decimal o 0x… / hex de 64 dígitos.
func ParseM(s string) (*big.Int, error) {
	s = strings.TrimSpace(strings.ReplaceAll(s, " ", ""))
	v, ok := new(big.Int), false
	switch {
	case strings.HasPrefix(s, "0x"):
		_, ok = v.SetString(s[2:], 16)
	case len(s) == 64:
		_, ok = v.SetString(s, 16)
	default:
		_, ok = v.SetString(s, 10)
	}
	if !ok || v.Sign() < 0 {
		return nil, errors.New("m debe ser un entero (decimal, 0x… o 64 dígitos hex)")
	}
	return v.Mod(v, Prime), nil
}

func fact(n int) *big.Int { return new(big.Int).MulRange(1, int64(max(n, 1))) }

// falling = e·(e−1)·…·(e−n+1)
func falling(e, n int) *big.Int {
	if n > e {
		return big.NewInt(0)
	}
	if n == 0 {
		return big.NewInt(1)
	}
	return new(big.Int).MulRange(int64(e-n+1), int64(e))
}

func evalSum(coef map[int]*big.Int, m *big.Int) *big.Int {
	s := new(big.Int)
	for e, c := range coef {
		t := new(big.Int).Exp(m, big.NewInt(int64(e)), Prime)
		s.Add(s, t.Mul(t, c))
	}
	return s.Mod(s, Prime)
}

// Run descompone, arma la expresión, la evalúa por rondas y deriva `order` veces (1–3).
func Run(src []byte, m *big.Int, order int) (Result, error) {
	parts, ks, err := Split(src)
	if err != nil {
		return Result{Bytes: len(src)}, err
	}
	if order < 1 || order > 3 {
		order = 1
	}
	r := Result{Bytes: len(src), Parts: parts, Order: order, M: hex32(m)}
	// Expresión: coeficiente de x^e.
	coef := map[int]*big.Int{Parts: big.NewInt(1)}
	r.Expr = append(r.Expr, Term{Coef: "1", Exp: Parts, Sym: "1"})
	for i, k := range ks {
		e := Parts - 1 - i
		coef[e] = k
		r.Expr = append(r.Expr, Term{Coef: k.String(), Exp: e, Sym: fmt.Sprintf("k_%d", i+1)})
	}
	// Derivada simbólica de orden n: a·x^e → a·e(e−1)…(e−n+1)·x^(e−n).
	dcoef := map[int]*big.Int{}
	for _, t := range r.Expr {
		if t.Exp < order {
			continue
		}
		f := falling(t.Exp, order)
		c, _ := new(big.Int).SetString(t.Coef, 10)
		v := new(big.Int).Mul(c, f)
		v.Mod(v, Prime)
		dcoef[t.Exp-order] = v
		sym := t.Sym
		if f.Cmp(big.NewInt(1)) != 0 {
			if sym == "1" {
				sym = f.String()
			} else {
				sym = f.String() + "·" + sym
			}
		}
		r.Deriv = append(r.Deriv, Term{Coef: v.String(), Exp: t.Exp - order, Sym: sym})
	}
	// Cadena de rondas con propagación de Taylor (t_0 … t_20).
	t := make([]*big.Int, Parts+1)
	for j := range t {
		t[j] = new(big.Int)
	}
	t[0].SetInt64(1) // y_0 = 1 (término x^20)
	of := fact(order)
	for i, k := range ks {
		for j := Parts; j >= 1; j-- {
			t[j].Mul(t[j], m)
			t[j].Add(t[j], t[j-1])
			t[j].Mod(t[j], Prime)
		}
		t[0].Mul(t[0], m)
		t[0].Add(t[0], k)
		t[0].Mod(t[0], Prime)
		dy := new(big.Int).Mul(t[order], of)
		dy.Mod(dy, Prime)
		r.Rounds = append(r.Rounds, Round{I: i + 1, K: k.String(), Y: hex32(t[0]), DY: hex32(dy)})
	}
	c := new(big.Int).Set(t[0])
	cd := new(big.Int).Mul(t[order], of)
	cd.Mod(cd, Prime)
	r.C, r.CD = hex32(c), hex32(cd)
	for _, x := range t {
		r.Taylor = append(r.Taylor, hex32(x))
	}
	// Comprobaciones.
	r.Checks.HornerEqSum = evalSum(coef, m).Cmp(c) == 0
	r.Checks.DerivEqSum = evalSum(dcoef, m).Cmp(cd) == 0
	m1 := new(big.Int).Add(m, big.NewInt(1))
	sumT := new(big.Int)
	for _, x := range t {
		sumT.Add(sumT, x)
	}
	r.Checks.TaylorShift = sumT.Mod(sumT, Prime).Cmp(evalSum(coef, m1)) == 0
	top := new(big.Int).Mul(t[Parts], fact(Parts))
	r.Checks.DegreeOK = top.Mod(top, Prime).Cmp(new(big.Int).Mod(fact(Parts), Prime)) == 0 && falling(Parts, Parts+1).Sign() == 0
	cover := 0
	for _, p := range parts {
		cover += p.Len
	}
	r.Checks.AllPartsUsed = cover == len(src)
	// Forma canónica de la expresión → huella.
	var sb strings.Builder
	sb.WriteString("VB1|p=2^255-19|m=" + r.M)
	for e := Parts; e >= 0; e-- {
		sb.WriteString(fmt.Sprintf("|%d:%s", e, coef[e].String()))
	}
	r.Canonical = sb.String()
	h := sha256.Sum256([]byte(r.Canonical))
	r.ExprHash = hex.EncodeToString(h[:])
	return r, nil
}
