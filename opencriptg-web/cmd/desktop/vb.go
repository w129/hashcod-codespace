package main

// API de «Vertical breakdown»: 20 partes → expresión algebraica → code criptográfico → derivada.

import (
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"path/filepath"
	"strings"
	"time"

	"opencriptg.local/desktop/internal/eoc"
	"opencriptg.local/desktop/internal/vb"
)

type vbReq struct {
	Action   string `json:"action"` // run | save
	Value    string `json:"value"`
	CodeID   string `json:"codeId"`
	Variant  string `json:"variant"`
	Label    string `json:"label"`
	File     string `json:"file"`
	M        string `json:"m"`
	Order    int    `json:"order"`
	Encoding string `json:"encoding"`
}

func (a *api) registerVB(mux *http.ServeMux) {
	mux.HandleFunc("/api/vb", a.tokenGuard(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" {
			http.Error(w, "method", 405)
			return
		}
		var q vbReq
		if er := decode(w, r, &q); er != nil {
			return
		}
		res, err := a.vb(q)
		if err != nil {
			jsonOut(w, 400, map[string]string{"error": err.Error()})
			return
		}
		jsonOut(w, 200, res)
	}))
}

func (a *api) vb(q vbReq) (map[string]any, error) {
	if strings.TrimSpace(q.Value) == "" {
		return nil, errors.New("elige un código generado")
	}
	src, enc, _ := eoc.Decode(q.Value)
	if len(src) > eoc.MaxBytes {
		return nil, fmt.Errorf("código demasiado grande (%d bytes; máximo %d)", len(src), eoc.MaxBytes)
	}
	res := map[string]any{"bytes": len(src), "encoding": enc}
	m := vb.DefaultM(src)
	if strings.TrimSpace(q.M) != "" {
		v, err := vb.ParseM(q.M)
		if err != nil {
			return nil, err
		}
		m = v
	}
	r, err := vb.Run(src, m, q.Order)
	if err != nil {
		var es vb.ErrShort
		if errors.As(err, &es) {
			res["short"] = map[string]any{"have": es.Have, "need": vb.Parts, "message": es.Error()}
			return res, nil
		}
		return nil, err
	}
	encode := func(h string) string {
		b, _ := hex.DecodeString(h)
		return eoc.Encode(b, map[string]string{"base64": "base64", "base64url": "base64url"}[q.Encoding])
	}
	res["result"], res["code"], res["dcode"], res["mDefault"] = r, encode(r.C), encode(r.CD), m.Cmp(vb.DefaultM(src)) == 0
	py := eoc.DetectPython(filepath.Join(a.core.Root, ".ocg-runtime"))
	v := vb.Verify(py, src, r)
	res["verification"] = v
	if q.Action != "save" {
		return res, nil
	}
	ver := "Go (Python no disponible)"
	if v.Available {
		ver = map[bool]string{true: "Go y Python " + v.Version + " coinciden (" + strings.Join(v.Checked, ", ") + ")", false: "Go y Python NO coinciden en " + strings.Join(v.Mismatch, ", ")}[v.Verified]
	}
	term := func(t vb.Term) string {
		if t.Exp == 0 {
			return t.Sym
		}
		x := "x"
		if t.Exp > 1 {
			x = fmt.Sprintf("x^%d", t.Exp)
		}
		if t.Sym == "1" {
			return x
		}
		return t.Sym + "·" + x
	}
	join := func(ts []vb.Term) string {
		s := []string{}
		for _, t := range ts {
			s = append(s, term(t))
		}
		return strings.Join(s, " + ")
	}
	mb, _ := new(big.Int).SetString(r.M, 16)
	L := []string{"# OpencriptG · Vertical breakdown — " + q.Label,
		"# Clave k = el código → key expansion en 20 partes k_1..k_20 → rondas R(k_i, y) = y·m + k_i (Horner) en GF(2^255 − 19)",
		"# P(x)  = " + join(r.Expr),
		fmt.Sprintf("# P^(%d)(x) = ", r.Order) + join(r.Deriv),
		"# Verificación: " + ver, "",
		"module.exports =", "  tool: \"Vertical breakdown\"",
		"  source:", "    id: " + coffeeStr(q.CodeID), "    variant: " + coffeeStr(q.Variant), "    name: " + coffeeStr(q.Label), "    file: " + coffeeStr(q.File), fmt.Sprintf("    bytes: %d", r.Bytes),
		"  field: \"GF(2^255 - 19)\"", "  m: " + coffeeStr(mb.String()), fmt.Sprintf("  order: %d", r.Order),
		"  parts: ["}
	for _, p := range r.Parts {
		L = append(L, fmt.Sprintf("    { i: %d, off: %d, len: %d, hex: %s, k: %s, term: %s }", p.I, p.Off, p.Len, coffeeStr(p.Hex), coffeeStr(p.Value), coffeeStr(term(r.Expr[p.I]))))
	}
	L = append(L, "  ]",
		"  expression: "+coffeeStr(join(r.Expr)), "  derivative: "+coffeeStr(join(r.Deriv)),
		"  value: "+coffeeStr(encode(r.C)), "  derivativeValue: "+coffeeStr(encode(r.CD)), "  encoding: "+coffeeStr(map[bool]string{true: q.Encoding, false: "hex"}[q.Encoding != ""]),
		"  exprHash: "+coffeeStr(r.ExprHash),
		fmt.Sprintf("  checks: { horner: %v, derivative: %v, taylor: %v, degree: %v, coverage: %v }", r.Checks.HornerEqSum, r.Checks.DerivEqSum, r.Checks.TaylorShift, r.Checks.DegreeOK, r.Checks.AllPartsUsed),
		"  verified: "+coffeeStr(ver), "  created: "+coffeeStr(time.Now().UTC().Format(time.RFC3339)), "")
	id := reIadID.ReplaceAllString(q.CodeID, "_")
	if id == "" {
		id = "code"
	}
	rel := fmt.Sprintf("codes/vb/VB_%s_%s.coffee", id, time.Now().Format("20060102_150405"))
	ext, err := a.core.SaveCode(rel, strings.Join(L, "\n"), true)
	if err != nil {
		return nil, err
	}
	res["saved"] = map[string]string{"path": rel, "external": ext}
	return res, nil
}
