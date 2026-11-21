package vb

import (
	_ "embed"
	"encoding/hex"
	"fmt"

	"opencriptg.local/desktop/internal/eoc"
)

//go:embed ocg_vb.py
var pyScript []byte

type Check struct {
	Available bool     `json:"available"`
	Version   string   `json:"version,omitempty"`
	Verified  bool     `json:"verified"`
	Checked   []string `json:"checked,omitempty"`
	Mismatch  []string `json:"mismatch,omitempty"`
	Error     string   `json:"error,omitempty"`
}

// Verify recalcula en Python (suma directa de potencias, sin Horner) y compara con Go.
func Verify(py eoc.Python, src []byte, r Result) Check {
	c := Check{Available: py.Available, Version: py.Version}
	if !py.Available {
		c.Error = "Python 3 no detectado"
		return c
	}
	out, err := py.RunEmbedded("ocg_vb.py", pyScript, map[string]any{"src": hex.EncodeToString(src), "m": r.M, "order": r.Order})
	if err != nil {
		c.Error = err.Error()
		return c
	}
	cmp := func(name string, ok bool) {
		c.Checked = append(c.Checked, name)
		if !ok {
			c.Mismatch = append(c.Mismatch, name)
		}
	}
	ks := []string{}
	for _, p := range r.Parts {
		ks = append(ks, p.Value)
	}
	cmp("20 partes", fmt.Sprint(out["ks"]) == fmt.Sprint(ks))
	cmp("P(m)", out["c"] == r.C)
	cmp(fmt.Sprintf("P^(%d)(m)", r.Order), out["cd"] == r.CD)
	cmp("Taylor", fmt.Sprint(out["taylor"]) == fmt.Sprint(r.Taylor) && out["shift"] == true)
	cmp("Huella de la expresión", out["exprHash"] == r.ExprHash)
	c.Verified = len(c.Mismatch) == 0
	return c
}
