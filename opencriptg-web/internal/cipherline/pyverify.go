package cipherline

import (
	_ "embed"
	"encoding/hex"
	"fmt"

	"opencriptg.local/desktop/internal/eoc"
)

//go:embed ocg_cipherline.py
var pyScript []byte

type PyCheck struct {
	Available  bool    `json:"available"`
	Version    string  `json:"version,omitempty"`
	Verified   bool    `json:"verified"`
	HMACOK     int     `json:"hmacOk"`
	GeometryOK int     `json:"geometryOk"`
	MaxErr     float64 `json:"maxErr"`
	RootOK     bool    `json:"rootOk"`
	Error      string  `json:"error,omitempty"`
}

// VerifyPython recalcula HMAC, geometría (tolerancia 0,005 px por redondeo a 2 decimales) y raíz Merkle.
func VerifyPython(py eoc.Python, a *Art) PyCheck {
	c := PyCheck{Available: py.Available, Version: py.Version}
	if !py.Available {
		c.Error = "Python 3 no detectado"
		return c
	}
	strokes := make([]map[string]any, len(a.Strokes))
	canon := make([]string, len(a.Strokes))
	for i, s := range a.Strokes {
		cp := [][2]float64{}
		for _, p := range s.CP {
			cp = append(cp, [2]float64{p.X, p.Y})
		}
		strokes[i] = map[string]any{"cp": cp, "d": hex.EncodeToString(s.D[:]), "path": s.Path}
		canon[i] = s.Canonical()
	}
	out, err := py.RunEmbedded("ocg_cipherline.py", pyScript, map[string]any{"kd": hex.EncodeToString(a.KD), "artId": a.P.ArtID, "version": a.P.Version, "bases": a.P.Bases, "eps": a.P.Eps, "strokes": strokes, "canon": canon})
	if err != nil {
		c.Error = err.Error()
		return c
	}
	num := func(k string) float64 { f, _ := out[k].(float64); return f }
	c.HMACOK, c.GeometryOK, c.MaxErr = int(num("hmacOk")), int(num("geometryOk")), num("maxErr")
	c.RootOK = fmt.Sprint(out["root"]) == hex.EncodeToString(a.Root[:])
	c.Verified = c.RootOK && c.HMACOK == len(a.Strokes) && c.GeometryOK == len(a.Strokes)
	return c
}

//go:embed ocg_geom.py
var geomScript []byte

// Geometry ejecuta el análisis geométrico (svgpathtools si está instalado; si no, biblioteca estándar).
func Geometry(py eoc.Python, a *Art, focus int) (map[string]any, error) {
	if !py.Available {
		return map[string]any{"available": false}, nil
	}
	paths := make([]string, len(a.Strokes))
	for i, s := range a.Strokes {
		paths[i] = s.Path
	}
	out, err := py.RunEmbedded("ocg_geom.py", geomScript, map[string]any{"paths": paths, "focus": focus})
	if err != nil {
		return nil, err
	}
	out["available"] = true
	return out, nil
}
