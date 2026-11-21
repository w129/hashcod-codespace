package iad

import (
	_ "embed"
	"encoding/hex"
	"fmt"
	"math"

	"opencriptg.local/desktop/internal/eoc"
)

//go:embed ocg_iad.py
var pyScript []byte

type Check struct {
	Available bool     `json:"available"`
	Version   string   `json:"version,omitempty"`
	Verified  bool     `json:"verified"`
	Checked   []string `json:"checked,omitempty"`
	Mismatch  []string `json:"mismatch,omitempty"`
	Error     string   `json:"error,omitempty"`
}

// Verify recalcula con Python (AES propio) y compara transporte, cálculo y ataque con Go.
func Verify(py eoc.Python, seed, a, b []byte, t Transport, k Key, c *Calculus, at *Attack) Check {
	r := Check{Available: py.Available, Version: py.Version}
	if !py.Available {
		r.Error = "Python 3 no detectado"
		return r
	}
	req := map[string]any{"seed": hex.EncodeToString(seed), "a": hex.EncodeToString(a), "b": hex.EncodeToString(b), "probe": t.ProbeIn}
	if c != nil {
		req["samples"] = c.Samples
	}
	if at != nil {
		req["pairs"] = at.Pairs
	}
	out, err := py.RunEmbedded("ocg_iad.py", pyScript, req)
	if err != nil {
		r.Error = err.Error()
		return r
	}
	cmp := func(name string, ok bool) {
		r.Checked = append(r.Checked, name)
		if !ok {
			r.Mismatch = append(r.Mismatch, name)
		}
	}
	num := func(k string) float64 { f, _ := out[k].(float64); return f }
	k2 := fmt.Sprint(out["k2"])
	gk := []string{}
	for _, x := range k.K2 {
		gk = append(gk, hex.EncodeToString(x))
	}
	cmp("K2", k2 == fmt.Sprint(gk))
	cmp("E(A)=B y D(B)=A", out["allOK"] == true && t.AllOK)
	cmp("E(x) de prueba", out["probeE"] == t.ProbeE)
	cmp("D(x) de prueba", out["probeD"] == t.ProbeD)
	if c != nil {
		cmp("SAC media", math.Abs(num("sacMean")-c.SACMean) < 2e-6)
		cmp("SAC desviación máx.", math.Abs(num("sacMaxDev")-c.SACMaxDev) < 2e-6)
		cmp("SAC χ²", math.Abs(num("sacChi2")-c.SACChi2) < 1e-9)
		cmp("No linealidad", int(num("nlMin")) == c.NLMin && math.Abs(num("nlMean")-c.NLMean) < 2e-4)
		cmp("Parseval", out["parseval"] == c.Parseval)
		cmp("Uniformidad δ", int(num("delta")) == c.Delta)
	}
	if at != nil {
		cmp("Ataque (candidatos)", fmt.Sprint(out["byPairs"]) == fmt.Sprint(toF(at.ByPairs)) && out["trueKey"] == at.TrueKey)
	}
	r.Verified = len(r.Mismatch) == 0
	return r
}

func toF(x []int) []float64 {
	o := make([]float64, len(x))
	for i, v := range x {
		o[i] = float64(v)
	}
	return o
}
