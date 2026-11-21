package cev

import (
	_ "embed"
	"encoding/hex"
	"math"

	"opencriptg.local/desktop/internal/eoc"
)

//go:embed ocg_cev.py
var pyScript []byte

// Flat devuelve la geometría en el mismo orden de 39 valores que Rust y Python.
func (g Geometry) Flat() []float64 {
	o := []float64{g.Eta}
	for i := 0; i < 3; i++ {
		o = append(o, g.J[i][:]...)
	}
	for i := 0; i < 3; i++ {
		o = append(o, g.G[i][:]...)
	}
	o = append(o, g.DetJ, g.DetG)
	o = append(o, g.Eig[:]...)
	o = append(o, g.Kappa, g.Ds2)
	o = append(o, g.U[:]...)
	o = append(o, g.V[:]...)
	o = append(o, g.AngUV, g.AngUW, g.AngVW, g.Laplace["x"], g.Laplace["y"], g.Laplace["z"], g.Laplace["r2"])
	return o
}

type PyCheck struct {
	Available bool     `json:"available"`
	Version   string   `json:"version,omitempty"`
	Verified  bool     `json:"verified"`
	Checked   []string `json:"checked,omitempty"`
	Mismatch  []string `json:"mismatch,omitempty"`
	MaxRel    float64  `json:"maxRel"`
	Error     string   `json:"error,omitempty"`
}

func relErr(a, b float64) float64 { return math.Abs(a-b) / math.Max(1, math.Abs(a)) }

func floats(v any) []float64 {
	arr, _ := v.([]any)
	out := make([]float64, 0, len(arr))
	for _, x := range arr {
		f, _ := x.(float64)
		out = append(out, f)
	}
	return out
}

// VerifyAnalysis pide a Python B, la geometría en j, P_k en `ks` y la estadística, y compara.
func VerifyAnalysis(py eoc.Python, ka []byte, msg []byte, n int, b []byte, j int, q, dq [3]float64, geo []float64, ks []int, pk []float64, maxLag int, st []float64) PyCheck {
	c := PyCheck{Available: py.Available, Version: py.Version}
	if !py.Available {
		c.Error = "Python 3 no detectado"
		return c
	}
	req := map[string]any{"tool": "analysis", "ka": hex.EncodeToString(ka), "msg": hex.EncodeToString(msg), "n": n}
	if geo != nil {
		req["j"], req["q"], req["dq"] = j, q[:], dq[:]
	}
	if ks != nil {
		req["ks"] = ks
	}
	if st != nil {
		req["maxLag"] = maxLag
	}
	r, err := py.RunEmbedded("ocg_cev.py", pyScript, req)
	if err != nil {
		c.Error = err.Error()
		return c
	}
	if s, _ := r["b"].(string); s == hex.EncodeToString(b) {
		c.Checked = append(c.Checked, "B = HMAC(K_A, A‖N‖C‖T) (bit a bit)")
	} else {
		c.Mismatch = append(c.Mismatch, "B")
	}
	cmp := func(name string, gov, pyv []float64, tol float64) {
		if len(gov) != len(pyv) {
			c.Mismatch = append(c.Mismatch, name)
			return
		}
		m := 0.0
		for i := range gov {
			m = math.Max(m, relErr(gov[i], pyv[i]))
		}
		c.MaxRel = math.Max(c.MaxRel, m)
		if m <= tol {
			c.Checked = append(c.Checked, name)
		} else {
			c.Mismatch = append(c.Mismatch, name)
		}
	}
	if geo != nil {
		cmp("geometría", geo, floats(r["geometry"]), 1e-6)
	}
	if ks != nil {
		cmp("espectro", pk, floats(r["spectrum"]), 1e-9)
	}
	if st != nil {
		cmp("estadística", st, floats(r["stats"]), 1e-9)
	}
	c.Verified = len(c.Mismatch) == 0
	return c
}

// VerifyKeyFP recalcula en Python la huella de una clave derivada con HKDF.
func VerifyKeyFP(py eoc.Python, ikm, salt []byte, info, fp string) PyCheck {
	c := PyCheck{Available: py.Available, Version: py.Version}
	if !py.Available {
		c.Error = "Python 3 no detectado"
		return c
	}
	r, err := py.RunEmbedded("ocg_cev.py", pyScript, map[string]any{"tool": "hkdf", "ikm": hex.EncodeToString(ikm), "salt": hex.EncodeToString(salt), "info": info})
	if err != nil {
		c.Error = err.Error()
		return c
	}
	if s, _ := r["fp"].(string); s == fp {
		c.Checked, c.Verified = []string{"HKDF-SHA256 → huella de K_i"}, true
	} else {
		c.Mismatch = []string{"HKDF"}
	}
	return c
}
