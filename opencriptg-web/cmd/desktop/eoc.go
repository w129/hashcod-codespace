package main

// API del menú EOC. Go calcula; Python (si está instalado) verifica de forma independiente.

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"opencriptg.local/desktop/internal/eoc"
)

type eocReq struct {
	Tool       string      `json:"tool"`
	Value      string      `json:"value"`
	CodeID     string      `json:"codeId"`
	Label      string      `json:"label"`
	SourceFile string      `json:"sourceFile"`
	Profile    string      `json:"profile"`
	Length     int         `json:"length"`
	Encoding   string      `json:"encoding"`
	Salt       string      `json:"salt"`
	Ops        []eoc.BitOp `json:"ops"`
	Order      string      `json:"order"`
	Cols       int         `json:"cols"`
	Pad        string      `json:"pad"`
	Transform  string      `json:"transform"`
	Save       bool        `json:"save"`
}

var safeID = regexp.MustCompile(`[^A-Za-z0-9_-]+`)

func coffeeStr(v any) string {
	b, _ := json.Marshal(v)
	return strings.ReplaceAll(string(b), "#{", `\#{`)
}

func (a *api) registerEOC(mux *http.ServeMux) {
	mux.HandleFunc("/api/eoc", a.tokenGuard(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" {
			http.Error(w, "method", 405)
			return
		}
		var q eocReq
		if er := decode(w, r, &q); er != nil {
			return
		}
		src, enc, fields := eoc.Decode(q.Value)
		if len(src) == 0 {
			jsonOut(w, 400, map[string]string{"error": "el código está vacío"})
			return
		}
		if len(src) > eoc.MaxBytes {
			jsonOut(w, 400, map[string]string{"error": fmt.Sprintf("código demasiado grande (%d bytes; máximo %d)", len(src), eoc.MaxBytes)})
			return
		}
		an := eoc.Analyze(src)
		an.Encoding, an.Fields = enc, fields
		py := eoc.DetectPython(filepath.Join(a.core.Root, ".ocg-runtime"))
		srcHex := hex.EncodeToString(src)
		outEnc := q.Encoding
		if outEnc == "" {
			outEnc = map[string]string{"base64": "base64", "base64url": "base64url"}[enc]
		}
		res := map[string]any{"analysis": an, "python": py}
		var verify eoc.Verification
		var body []string // líneas de module.exports
		var title, about string
		switch q.Tool {
		case "analyze":
			verify = py.Verify(map[string]any{"tool": "analyze", "src": srcHex}, an, []string{"entropyPerByte", "ones", "monobitP", "runs", "runsP", "longestRun", "chi2", "serialCorr", "histogram"})
		case "logic":
			salt, err := hex.DecodeString(q.Salt)
			if err != nil || len(salt) != 32 {
				salt = make([]byte, 32)
				_, _ = rand.Read(salt)
			}
			lr, err := eoc.Logic(src, q.CodeID, q.Profile, q.Length, outEnc, salt)
			if err != nil {
				jsonOut(w, 400, map[string]string{"error": err.Error()})
				return
			}
			res["logic"] = lr
			verify = py.Verify(map[string]any{"tool": "logic", "src": srcHex, "salt": lr.Salt, "profile": q.Profile, "length": q.Length, "codeId": q.CodeID},
				map[string]any{"prk": lr.PRK, "okm": lr.OKM, "checksum": lr.Checksum}, []string{"prk", "okm", "checksum"})
			title, about = "Change in code logic", "Reestructuración HKDF-SHA256 (RFC 5869): extracción + expansión"+map[bool]string{true: " + división en clave de cifrado, clave MAC y nonce", false: ""}[q.Profile == "split"]
			body = append(body, "  profile: "+coffeeStr(lr.Profile), "  value: "+coffeeStr(lr.Value))
			if lr.Parts != nil {
				body = append(body, "  parts:", "    encKey: "+coffeeStr(lr.Parts["encKey"]), "    macKey: "+coffeeStr(lr.Parts["macKey"]), "    nonce: "+coffeeStr(lr.Parts["nonce"]))
			}
			body = append(body, "  encoding: "+coffeeStr(outEnc), "  checksum: "+coffeeStr(lr.Checksum), "  kdf: \"HKDF-SHA256\"", "  salt: "+coffeeStr(lr.Salt), "  info: "+coffeeStr(lr.Info), "  effectiveBits: "+fmt.Sprint(lr.EffBits))
			steps, _ := json.Marshal(lr.Steps)
			body = append(body, "  steps: "+strings.ReplaceAll(string(steps), "#{", `\#{`))
		case "bits":
			br, err := eoc.ApplyBits(src, q.Ops)
			if err != nil {
				jsonOut(w, 400, map[string]string{"error": err.Error()})
				return
			}
			out, _ := hex.DecodeString(br.Out)
			val := eoc.Encode(out, outEnc)
			res["bits"] = br
			res["value"] = val
			res["after"] = eoc.Analyze(out)
			verify = py.Verify(map[string]any{"tool": "bits", "src": srcHex, "ops": q.Ops}, br, []string{"out", "hamming"})
			title, about = "Transact with Bits", fmt.Sprintf("%d operación(es) de bits · distancia de Hamming %d (%.2f %% de los bits)", len(q.Ops), br.Hamming, br.Avalanche)
			ops, _ := json.Marshal(q.Ops)
			body = append(body, "  value: "+coffeeStr(val), "  encoding: "+coffeeStr(map[string]string{"": "hex"}[outEnc]+outEnc), "  ops: "+string(ops), "  hamming: "+fmt.Sprint(br.Hamming), "  reversible: "+fmt.Sprint(br.Reversible))
			if br.Reversible {
				inv, _ := json.Marshal(br.Inverse)
				body = append(body, "  inverse: "+string(inv))
			}
		case "matrix":
			mr, err := eoc.ToMatrix(src, q.Order, q.Cols, q.Pad, q.Transform)
			if err != nil {
				jsonOut(w, 400, map[string]string{"error": err.Error()})
				return
			}
			res["matrix"] = mr
			verify = py.Verify(map[string]any{"tool": "matrix", "src": srcHex, "order": q.Order, "cols": q.Cols, "pad": q.Pad, "transform": q.Transform}, mr, []string{"matrix", "det257", "rank257", "padding"})
			title, about = "Conversion to a matrix-based schema", fmt.Sprintf("Matriz %d×%d · orden %s · transformación %s · relleno %s (%d)", mr.Rows, mr.Cols, mr.Order, mr.Transform, mr.PadMode, mr.Padding)
			rows, _ := json.Marshal(mr.Matrix)
			body = append(body, "  schema:", "    rows: "+fmt.Sprint(mr.Rows), "    cols: "+fmt.Sprint(mr.Cols), "    order: "+coffeeStr(mr.Order), "    transform: "+coffeeStr(mr.Transform),
				"    padding: "+fmt.Sprint(mr.Padding), "    padMode: "+coffeeStr(mr.PadMode), "    field: \"GF(257)\"", "    det: "+fmt.Sprint(mr.Det257), "    rank: "+fmt.Sprint(mr.Rank257),
				"    invertible: "+fmt.Sprint(mr.Invertible), "    roundTrip: "+fmt.Sprint(mr.RoundTrip), "  matrix: "+string(rows))
		default:
			jsonOut(w, 400, map[string]string{"error": "herramienta no válida"})
			return
		}
		res["verification"] = verify
		if q.Save && q.Tool != "analyze" {
			id := safeID.ReplaceAllString(q.CodeID, "_")
			if id == "" {
				id = "code"
			}
			stamp := time.Now().Format("20060102_150405")
			rel := fmt.Sprintf("codes/eoc/%s/%s_%s.coffee", q.Tool, id, stamp)
			vtxt := "no disponible (" + verify.Error + ")"
			if verify.Verified {
				vtxt = "Go ✓ · Python " + verify.Python + " ✓ (" + strings.Join(verify.Checked, ", ") + ")"
			} else if len(verify.Mismatch) > 0 {
				vtxt = "DIFERENCIAS en " + strings.Join(verify.Mismatch, ", ")
			}
			lines := []string{"# OpencriptG · EOC — " + title, "# " + about,
				fmt.Sprintf("# Origen: %s %s · %d bytes (%s) · entropía %.4f bits/byte", q.CodeID, q.Label, len(src), enc, an.EntropyPerByte),
				"# Verificación cruzada: " + vtxt, "# Generado: " + time.Now().UTC().Format(time.RFC3339) + " · contiene material derivado de un secreto: no lo compartas.", "",
				"module.exports =", "  tool: " + coffeeStr(q.Tool), "  id: " + coffeeStr(q.CodeID), "  name: " + coffeeStr(q.Label), "  source: " + coffeeStr(srcHex), "  sourceEncoding: " + coffeeStr(enc)}
			if q.SourceFile != "" {
				lines = append(lines, "  sourceFile: "+coffeeStr(q.SourceFile))
			}
			lines = append(lines, body...)
			lines = append(lines, "  verified: "+fmt.Sprint(verify.Verified), "")
			text := strings.Join(lines, "\n")
			ext, err := a.core.SaveCode(rel, text, true)
			if err != nil {
				jsonOut(w, 400, map[string]string{"error": err.Error()})
				return
			}
			res["saved"] = map[string]string{"path": rel, "external": ext}
		}
		jsonOut(w, 200, res)
	}))
}
