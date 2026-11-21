package main

// API de «In Attack Done»: E, D entre componentes de dos códigos, cálculo del bloque y ataque.
// Go calcula; Python (AES propio) verifica bajo demanda («verify») y al guardar.

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"opencriptg.local/desktop/internal/eoc"
	"opencriptg.local/desktop/internal/iad"
)

type iadSrc struct {
	Value   string `json:"value"`
	CodeID  string `json:"codeId"`
	Variant string `json:"variant"`
	Label   string `json:"label"`
	File    string `json:"file"`
}

type iadReq struct {
	Action   string `json:"action"` // run | verify | save
	A        iadSrc `json:"a"`
	B        iadSrc `json:"b"`
	OffA     int    `json:"offA"`
	OffB     int    `json:"offB"`
	Blocks   int    `json:"blocks"`
	Seed     string `json:"seed"`
	Probe    string `json:"probe"`
	Samples  int    `json:"samples"`
	WalshBit int    `json:"walshBit"`
	Pairs    int    `json:"pairs"`
}

var reIadID = regexp.MustCompile(`[^A-Za-z0-9_-]+`)

func iadComponent(name string, s iadSrc, off, blocks int) ([]byte, []byte, string, error) {
	src, enc, _ := eoc.Decode(s.Value)
	if len(src) < iad.N {
		return nil, nil, enc, fmt.Errorf("el código %s tiene %d bytes; un bloque necesita 16 (n = 128 bits)", name, len(src))
	}
	if off < 0 || off+blocks*iad.N > len(src) {
		return nil, src, enc, fmt.Errorf("el componente de %s se sale del código (%d bytes): desde %d, %d bloque(s)", name, len(src), off, blocks)
	}
	return src[off : off+blocks*iad.N], src, enc, nil
}

func (a *api) registerIAD(mux *http.ServeMux) {
	mux.HandleFunc("/api/iad", a.tokenGuard(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" {
			http.Error(w, "method", 405)
			return
		}
		var q iadReq
		if er := decode(w, r, &q); er != nil {
			return
		}
		res, err := a.iad(q)
		if err != nil {
			jsonOut(w, 400, map[string]string{"error": err.Error()})
			return
		}
		jsonOut(w, 200, res)
	}))
}

func (a *api) iad(q iadReq) (map[string]any, error) {
	if strings.TrimSpace(q.A.Value) == "" || strings.TrimSpace(q.B.Value) == "" {
		return nil, errors.New("elige los dos códigos (A y B)")
	}
	if q.Blocks < 1 || q.Blocks > iad.MaxBlock {
		q.Blocks = 1
	}
	ca, srcA, encA, errA := iadComponent("A", q.A, q.OffA, q.Blocks)
	cb, srcB, encB, errB := iadComponent("B", q.B, q.OffB, q.Blocks)
	res := map[string]any{"srcA": map[string]any{"bytes": len(srcA), "encoding": encA}, "srcB": map[string]any{"bytes": len(srcB), "encoding": encB}}
	for k, s := range map[string][]byte{"hexA": srcA, "hexB": srcB} {
		if len(s) > 256 {
			s = s[:256]
		}
		res[k] = hex.EncodeToString(s)
	}
	if errA != nil || errB != nil {
		msg := []string{}
		for _, e := range []error{errA, errB} {
			if e != nil {
				msg = append(msg, e.Error())
			}
		}
		res["error"] = strings.Join(msg, " · ")
		return res, nil
	}
	seed, err := hex.DecodeString(q.Seed)
	if err != nil || len(seed) != 32 {
		seed = make([]byte, 32)
		_, _ = rand.Read(seed)
	}
	probe, _ := hex.DecodeString(q.Probe)
	tr, key, err := iad.Run(seed, ca, cb, probe)
	if err != nil {
		return nil, err
	}
	if q.Samples == 0 {
		q.Samples = 64
	}
	calc := iad.Analyze(key, seed, ca, q.Samples, q.WalshBit)
	if q.Pairs == 0 {
		q.Pairs = 2
	}
	at := iad.RunAttack(seed, ca, q.Pairs)
	res["seed"], res["transport"], res["calculus"], res["attack"] = hex.EncodeToString(seed), tr, calc, at
	py := eoc.DetectPython(filepath.Join(a.core.Root, ".ocg-runtime"))
	res["python"] = map[string]any{"available": py.Available, "version": py.Version}
	if q.Action == "verify" || q.Action == "save" {
		res["verification"] = iad.Verify(py, seed, ca, cb, tr, key, &calc, &at)
	}
	if q.Action != "save" {
		return res, nil
	}
	v := res["verification"].(iad.Check)
	idA, idB := reIadID.ReplaceAllString(q.A.CodeID, "_"), reIadID.ReplaceAllString(q.B.CodeID, "_")
	if idA == "" {
		idA = "A"
	}
	if idB == "" {
		idB = "B"
	}
	ver := "Go (Python no disponible)"
	if v.Available {
		ver = map[bool]string{true: "Go y Python " + v.Version + " coinciden", false: "Go y Python NO coinciden en " + strings.Join(v.Mismatch, ", ")}[v.Verified]
	}
	L := []string{"# OpencriptG · In Attack Done — E, D entre " + q.A.Label + " (A) y " + q.B.Label + " (B)",
		"# E_i(x) = P(x ⊕ K1_i) ⊕ K2_i,  D_i(y) = P⁻¹(y ⊕ K2_i) ⊕ K1_i  (Even–Mansour; P = AES-256 con clave pública fija)",
		"# ⚠ SECRETO: K1 y K2 son la clave (k = 256 bits por bloque). Con la clave y A se obtiene B, y con B se obtiene A.",
		"# Verificación: " + ver, "",
		"module.exports =", "  tool: \"In Attack Done\"", "  construction: \"Even–Mansour (P = AES-256, clave pública SHA-256('" + iad.PLabel + "'))\"",
		fmt.Sprintf("  nBits: %d", tr.NBits), fmt.Sprintf("  kBitsPerBlock: %d", tr.KBits), fmt.Sprintf("  blocks: %d", q.Blocks),
		"  a:", "    id: " + coffeeStr(q.A.CodeID), "    variant: " + coffeeStr(q.A.Variant), "    name: " + coffeeStr(q.A.Label), "    file: " + coffeeStr(q.A.File), fmt.Sprintf("    offset: %d", q.OffA),
		"  b:", "    id: " + coffeeStr(q.B.CodeID), "    variant: " + coffeeStr(q.B.Variant), "    name: " + coffeeStr(q.B.Label), "    file: " + coffeeStr(q.B.File), fmt.Sprintf("    offset: %d", q.OffB),
		"  key:", "    kdf: \"HKDF-SHA256 (salt '" + iad.Salt + "', info 'K1/i')\"", "    seed: " + coffeeStr(hex.EncodeToString(seed)), "    blocks: ["}
	for _, b := range tr.Blocks {
		L = append(L, fmt.Sprintf("      { i: %d, k1: %s, k2: %s, a: %s, b: %s, eAeqB: %v, dBeqA: %v }", b.I, coffeeStr(b.K1), coffeeStr(b.K2), coffeeStr(b.A), coffeeStr(b.B), b.OkE, b.OkD))
	}
	L = append(L, "    ]",
		"  calculus:", fmt.Sprintf("    sacMean: %v", calc.SACMean), fmt.Sprintf("    sacMaxDev: %v", calc.SACMaxDev), fmt.Sprintf("    sacChi2: %v  # gl = %d", calc.SACChi2, calc.SACDof),
		fmt.Sprintf("    nonlinearity: { min: %d, mean: %v, max: %d, bent: %d }", calc.NLMin, calc.NLMean, calc.NLMax, calc.NLBent), fmt.Sprintf("    parseval: %v", calc.Parseval),
		fmt.Sprintf("    differentialUniformity: %d", calc.Delta), fmt.Sprintf("    whiteningInvariant: %v", calc.Whitening), fmt.Sprintf("    hammingAB: %d", tr.Ham),
		"  attack:", fmt.Sprintf("    toy: \"Even–Mansour 16 bits, %d par(es) conocidos\"", at.Pairs), fmt.Sprintf("    trials: %d", at.Trials), fmt.Sprintf("    candidates: %d", at.Candidates),
		fmt.Sprintf("    candidatesByPairs: [%d, %d, %d, %d]", at.ByPairs[0], at.ByPairs[1], at.ByPairs[2], at.ByPairs[3]), fmt.Sprintf("    found: %v", at.Found),
		"    realScale: \"n = 128: búsqueda exhaustiva 2^128; ataque de Daemen / slide ≈ 2^64 con 2^64 pares\"",
		"  verified: "+coffeeStr(ver), "  created: "+coffeeStr(time.Now().UTC().Format(time.RFC3339)), "")
	rel := fmt.Sprintf("codes/iad/IAD_%s__%s_%s.coffee", idA, idB, time.Now().Format("20060102_150405"))
	ext, err := a.core.SaveCode(rel, strings.Join(L, "\n"), true)
	if err != nil {
		return nil, err
	}
	res["saved"] = map[string]string{"path": rel, "external": ext}
	return res, nil
}
