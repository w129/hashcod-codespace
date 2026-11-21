package dvc

import (
	_ "embed"

	"opencriptg.local/desktop/internal/eoc"
)

//go:embed ocg_dvc.py
var pyScript []byte

type PyCheck struct {
	Available bool   `json:"available"`
	Version   string `json:"version,omitempty"`
	Verified  bool   `json:"verified"`
	ID        string `json:"id,omitempty"`
	Exact     string `json:"exact,omitempty"`
	Merkle    string `json:"merkle,omitempty"`
	Mismatch  string `json:"mismatch,omitempty"`
	Error     string `json:"error,omitempty"`
}

// VerifyPython recalcula la huella en Python y la compara con la de Go (incluida la huella exacta,
// que solo coincide si los vectores son idénticos bit a bit).
func VerifyPython(py eoc.Python, srcHex, seg string, a, b float64, fp Fingerprint) PyCheck {
	c := PyCheck{Available: py.Available, Version: py.Version}
	if !py.Available {
		c.Error = "Python 3 no detectado"
		return c
	}
	r, err := py.RunEmbedded("ocg_dvc.py", pyScript, map[string]any{"src": srcHex, "seg": seg, "a": a, "b": b})
	if err != nil {
		c.Error = err.Error()
		return c
	}
	c.ID, _ = r["id"].(string)
	c.Exact, _ = r["exact"].(string)
	c.Merkle, _ = r["merkle"].(string)
	switch {
	case c.ID != fp.ID:
		c.Mismatch = "huella DVC-FP/1"
	case c.Exact != fp.Exact:
		c.Mismatch = "huella exacta (bits IEEE-754)"
	case c.Merkle != fp.Merkle:
		c.Mismatch = "raíz de Merkle"
	}
	c.Verified = c.Mismatch == ""
	return c
}
