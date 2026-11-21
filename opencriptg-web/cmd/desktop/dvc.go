package main

// API del menú DVC. Go es el motor de referencia; Python verifica; Rust, C y TypeScript se
// ejecutan en la ventana (WebAssembly/JS) y el cliente envía sus huellas para el informe.

import (
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"path/filepath"
	"strings"
	"time"

	"opencriptg.local/desktop/internal/dvc"
	"opencriptg.local/desktop/internal/eoc"
)

type dvcReq struct {
	Tool       string          `json:"tool"`
	Value      string          `json:"value"`
	CodeID     string          `json:"codeId"`
	Label      string          `json:"label"`
	SourceFile string          `json:"sourceFile"`
	Seg        string          `json:"seg"`
	Basis      string          `json:"basis"`
	A          float64         `json:"a"`
	B          float64         `json:"b"`
	Save       bool            `json:"save"`
	Report     json.RawMessage `json:"report"`
}

var dvcTitles = map[string]string{
	"construct":   "Dynamic vector construction by basis",
	"analysis":    "Cryptographic Basis Analysis & Mapping",
	"fingerprint": "Vector Fingerprint Protocol",
	"consistency": "Vector Consistency Analyzer",
}

func (a *api) registerDVC(mux *http.ServeMux) {
	mux.HandleFunc("/api/dvc", a.tokenGuard(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" {
			http.Error(w, "method", 405)
			return
		}
		var q dvcReq
		if er := decode(w, r, &q); er != nil {
			return
		}
		title, ok := dvcTitles[q.Tool]
		if !ok {
			jsonOut(w, 400, map[string]string{"error": "herramienta no válida"})
			return
		}
		src, enc, _ := eoc.Decode(q.Value)
		if len(src) > eoc.MaxBytes {
			jsonOut(w, 400, map[string]string{"error": fmt.Sprintf("código demasiado grande (%d bytes; máximo %d)", len(src), eoc.MaxBytes)})
			return
		}
		values, pad, err := dvc.Segment(src, q.Seg)
		if err != nil {
			jsonOut(w, 400, map[string]string{"error": err.Error()})
			return
		}
		ba, bb, err := dvc.SelectBasis(values, q.Basis, q.A, q.B)
		if err != nil {
			jsonOut(w, 400, map[string]string{"error": err.Error()})
			return
		}
		t0 := time.Now()
		vec := dvc.Compute(values, ba, bb)
		goMicros := time.Since(t0).Microseconds()
		fp := dvc.FingerprintOf(src, q.Seg, ba, bb, values, vec)
		an := dvc.Analyze(values, vec, ba, bb, q.Basis)
		srcHex := hex.EncodeToString(src)
		py := eoc.DetectPython(filepath.Join(a.core.Root, ".ocg-runtime"))
		pyc := dvc.VerifyPython(py, srcHex, q.Seg, ba, bb, fp)
		res := map[string]any{"src": srcHex, "encoding": enc, "values": values, "padding": pad, "a": ba, "b": bb, "vectors": vec,
			"fingerprint": fp, "analysis": an, "python": pyc, "goMicros": goMicros, "engineVersion": dvc.Version}
		if q.Save {
			rel, ext, err := a.saveDVC(q, title, enc, src, values, pad, ba, bb, vec, fp, an, pyc)
			if err != nil {
				jsonOut(w, 400, map[string]string{"error": err.Error()})
				return
			}
			res["saved"] = map[string]string{"path": rel, "external": ext}
		}
		jsonOut(w, 200, res)
	}))
}

func (a *api) saveDVC(q dvcReq, title, enc string, src []byte, values []float64, pad int, ba, bb float64, vec []float64, fp dvc.Fingerprint, an dvc.Analysis, pyc dvc.PyCheck) (string, string, error) {
	pv := "no disponible (" + pyc.Error + ")"
	if pyc.Verified {
		pv = "Python " + pyc.Version + " ✓ (huella, huella exacta y Merkle idénticas)"
	} else if pyc.Mismatch != "" {
		pv = "DIFERENCIA en " + pyc.Mismatch
	}
	L := []string{
		"# OpencriptG · DVC — " + title,
		fmt.Sprintf("# û(n)=(a,0,n)/√(a²+n²) · v̂(n)=(0,b,n)/√(b²+n²) · ŵ=(0,0,1) · a=%g b=%g · %d valores (%s)", ba, bb, len(values), q.Seg),
		"# Huella " + fp.ID + " · protocolo " + dvc.Protocol + " · motor Go " + dvc.Version + " · verificación: " + pv,
		"# Generado: " + time.Now().UTC().Format(time.RFC3339) + " · derivado de un código secreto: no lo compartas.", "",
		"module.exports =",
		"  tool: " + coffeeStr(q.Tool), "  protocol: " + coffeeStr(dvc.Protocol), "  engineVersion: " + coffeeStr(dvc.Version),
		"  id: " + coffeeStr(q.CodeID), "  name: " + coffeeStr(q.Label), "  source: " + coffeeStr(hex.EncodeToString(src)), "  sourceEncoding: " + coffeeStr(enc),
	}
	if q.SourceFile != "" {
		L = append(L, "  sourceFile: "+coffeeStr(q.SourceFile))
	}
	L = append(L, "  srcHash: "+coffeeStr(fp.SrcHash), "  seg: "+coffeeStr(q.Seg), "  basisMode: "+coffeeStr(q.Basis),
		"  a: "+fmt.Sprint(ba), "  b: "+fmt.Sprint(bb), "  aMicro: "+fmt.Sprint(dvc.M(ba)), "  bMicro: "+fmt.Sprint(dvc.M(bb)),
		"  count: "+fmt.Sprint(len(values)), "  padding: "+fmt.Sprint(pad),
		"  fingerprint: "+coffeeStr(fp.ID), "  fingerprintSha256: "+coffeeStr(fp.SHA256), "  fingerprintExact: "+coffeeStr(fp.Exact), "  merkleRoot: "+coffeeStr(fp.Merkle),
		"  pythonVerified: "+fmt.Sprint(pyc.Verified))
	checks, _ := json.Marshal(an.Checks)
	L = append(L, "  verdict: "+coffeeStr(an.Verdict), "  checks: "+strings.ReplaceAll(string(checks), "#{", `\#{`))
	switch q.Tool {
	case "construct", "analysis":
		// Vista previa de los primeros vectores (la secuencia completa es reproducible desde source).
		var rows []string
		for i := 0; i < len(values) && i < 64; i++ {
			c := vec[4*i : 4*i+4]
			rows = append(rows, fmt.Sprintf("    { i: %d, n: %d, u: [%s, 0, %s], v: [0, %s, %s], det: %s }", i, int64(values[i]),
				num(c[0]), num(c[1]), num(c[2]), num(c[3]), num(c[0]*c[2])))
		}
		L = append(L, "  vectorsPreview: [", strings.Join(rows, "\n"), "  ]")
		L = append(L, fmt.Sprintf("  geometry: { angleUVMean: %s, angleUWMean: %s, detMin: %s, collapseShare: %s, centroid: [%s, %s, %s] }",
			num(an.AngleUVMean), num(an.AngleUWMean), num(an.DetMin), num(an.CollapseShare), num(an.Centroid[0]), num(an.Centroid[1]), num(an.Centroid[2])))
	case "fingerprint":
		L = append(L, "  header: "+coffeeStr(fp.Header))
	case "consistency":
		if len(q.Report) > 0 && json.Valid(q.Report) && len(q.Report) < 64*1024 {
			L = append(L, "  report: "+strings.ReplaceAll(string(q.Report), "#{", `\#{`))
		}
	}
	L = append(L, "")
	id := safeID.ReplaceAllString(q.CodeID, "_")
	if id == "" {
		id = "code"
	}
	rel := fmt.Sprintf("codes/dvc/%s/%s_%s.coffee", q.Tool, id, time.Now().Format("20060102_150405"))
	ext, err := a.core.SaveCode(rel, strings.Join(L, "\n"), true)
	return rel, ext, err
}

func num(x float64) string {
	if math.IsInf(x, 0) || math.IsNaN(x) {
		return "null"
	}
	b, _ := json.Marshal(x)
	return string(b)
}
