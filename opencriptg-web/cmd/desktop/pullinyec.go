package main

// Pull inyec — crea variables derivadas de un código criptográfico generado.
// Se «tira» (pull) de una parte del código —el nihi— y se «inyecta» como variable:
//   - en la bóveda CEV (cifrada con AES-256-GCM; recomendado), o
//   - como variable de proyecto (texto plano en .ocg-variables.json).
// Cada inyección deja un registro de procedencia (.coffee) SIN el valor: código de origen, posición,
// codificación y una huella SHA-256 del nihi (omitida si el nihi es tan corto que se podría adivinar).

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"math"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"opencriptg.local/desktop/internal/eoc"
)

type pullReq struct {
	Value    string `json:"value"`
	CodeID   string `json:"codeId"`
	Variant  string `json:"variant"`
	Label    string `json:"label"`
	File     string `json:"file"`
	Mode     string `json:"mode"` // bytes | chars | field
	Start    int    `json:"start"`
	Length   int    `json:"length"`
	Field    string `json:"field"`
	Encoding string `json:"encoding"` // raw | hex | base64 | base64url
	Name     string `json:"name"`
	Target   string `json:"target"` // cev | project
	Project  string `json:"project"`
	Env      string `json:"env"`
	Save     bool   `json:"save"`
}

var rePullName = regexp.MustCompile(`^[A-Z_][A-Z0-9_]{0,48}$`)

type nihi struct {
	Bytes  []byte
	Text   string // si el nihi es texto (caracteres o campo en texto)
	IsText bool
	Desc   string
}

func pullExtract(q pullReq) (nihi, map[string]any, error) {
	src, enc, _ := eoc.Decode(q.Value)
	info := map[string]any{"sourceEncoding": enc, "sourceBytes": len(src), "sourceChars": utf8.RuneCountInString(q.Value)}
	fields := []map[string]any{}
	pf := eoc.PacketFields(q.Value)
	for _, f := range pf {
		fields = append(fields, map[string]any{"name": f.Name, "encoding": f.Encoding, "bytes": len(f.Bytes)})
	}
	info["fields"] = fields
	if len(src) <= 4096 {
		info["sourceHex"] = hex.EncodeToString(src)
	}
	clamp := func(total int) (int, int) {
		st, ln := q.Start, q.Length
		if st < 0 {
			st = 0
		}
		if st > total-1 {
			st = total - 1
		}
		if ln <= 0 || st+ln > total {
			ln = total - st
		}
		return st, ln
	}
	switch q.Mode {
	case "bytes":
		if len(src) == 0 {
			return nihi{}, info, errors.New("el código no tiene bytes")
		}
		st, ln := clamp(len(src))
		info["start"], info["length"] = st, ln
		return nihi{Bytes: src[st : st+ln], Desc: fmt.Sprintf("bytes [%d, %d) de %d (%s)", st, st+ln, len(src), enc)}, info, nil
	case "chars":
		r := []rune(q.Value)
		if len(r) == 0 {
			return nihi{}, info, errors.New("el código está vacío")
		}
		st, ln := clamp(len(r))
		info["start"], info["length"] = st, ln
		t := string(r[st : st+ln])
		return nihi{Bytes: []byte(t), Text: t, IsText: true, Desc: fmt.Sprintf("caracteres [%d, %d) de %d del valor", st, st+ln, len(r))}, info, nil
	case "field":
		for _, f := range pf {
			if f.Name == q.Field {
				if f.Encoding == "texto" {
					return nihi{Bytes: f.Bytes, Text: f.Raw, IsText: true, Desc: "campo " + f.Name + " (texto)"}, info, nil
				}
				return nihi{Bytes: f.Bytes, Desc: fmt.Sprintf("campo %s (%d bytes, %s)", f.Name, len(f.Bytes), f.Encoding)}, info, nil
			}
		}
		if len(pf) == 0 {
			return nihi{}, info, errors.New("este código no es un paquete CLAVE=valor: usa el modo Bytes o Caracteres")
		}
		return nihi{}, info, errors.New("elige un campo del paquete")
	}
	return nihi{}, info, errors.New("modo no válido")
}

func pullEncode(n nihi, enc string) (string, string) {
	switch enc {
	case "hex":
		return hex.EncodeToString(n.Bytes), "hex"
	case "base64":
		return base64.StdEncoding.EncodeToString(n.Bytes), "base64"
	case "base64url":
		return base64.RawURLEncoding.EncodeToString(n.Bytes), "base64url"
	}
	if n.IsText {
		return n.Text, "texto"
	}
	return hex.EncodeToString(n.Bytes), "hex"
}

func (a *api) registerPullInyec(mux *http.ServeMux) {
	mux.HandleFunc("/api/pullinyec", a.tokenGuard(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" {
			http.Error(w, "method", 405)
			return
		}
		var q pullReq
		if er := decode(w, r, &q); er != nil {
			return
		}
		res, err := a.pullInyec(q)
		if err != nil {
			jsonOut(w, 400, map[string]string{"error": err.Error()})
			return
		}
		jsonOut(w, 200, res)
	}))
}

func (a *api) pullInyec(q pullReq) (map[string]any, error) {
	if strings.TrimSpace(q.Value) == "" {
		return nil, errors.New("elige un código generado")
	}
	n, info, err := pullExtract(q)
	if err != nil {
		info["error"] = err.Error()
		return info, nil // la vista previa muestra el problema sin romper la ventana
	}
	val, enc := pullEncode(n, q.Encoding)
	an := eoc.Analyze(n.Bytes)
	bitsMax := 8 * len(n.Bytes)
	if n.IsText { // un carácter de una codificación (hex, base64…) aporta menos de 8 bits
		bitsMax = int(math.Floor(an.EntropyPerByte * float64(len(n.Bytes))))
		if e := float64(len(n.Bytes)) * 6; float64(bitsMax) > e {
			bitsMax = int(e)
		}
	}
	warnings := []string{}
	if bitsMax < 128 {
		warnings = append(warnings, fmt.Sprintf("Nihi corto: como máximo ~%d bits. Para una clave o secreto usa al menos 128 bits (16 bytes).", bitsMax))
	}
	if q.Mode == "chars" && info["sourceEncoding"] != "texto" {
		warnings = append(warnings, "Extraes caracteres de la representación codificada. En modo Bytes trabajas con los bytes reales del código.")
	}
	if q.Target == "project" {
		warnings = append(warnings, "Destino en claro: la variable quedará legible en .ocg-variables.json. Se recomienda la bóveda CEV.")
	}
	sum := sha256.Sum256(n.Bytes)
	fp := ""
	if bitsMax >= 80 {
		fp = hex.EncodeToString(sum[:8])
	}
	cevState := map[string]any{"exists": false, "locked": true}
	if s, err := a.cevLoad(); err == nil && s != nil {
		cevMu.Lock()
		km, _, lerr := a.cevUnlock(s, cevReq{})
		cevMu.Unlock()
		cevState = map[string]any{"exists": true, "locked": lerr != nil || km == nil}
	}
	res := info
	res["nihi"] = map[string]any{"value": val, "encoding": enc, "bytes": len(n.Bytes), "chars": utf8.RuneCountInString(val), "bitsMax": bitsMax, "entropyPerByte": an.EntropyPerByte, "fp": fp, "desc": n.Desc}
	res["warnings"], res["cev"] = warnings, cevState
	if !q.Save {
		return res, nil
	}
	// ── Inyección ──
	if !rePullName.MatchString(q.Name) {
		return nil, errors.New("nombre de variable: MAYÚSCULAS, dígitos y _ (p. ej. API_SIGNING_KEY)")
	}
	dest := ""
	switch q.Target {
	case "cev":
		cevMu.Lock()
		defer cevMu.Unlock()
		s, err := a.cevLoad()
		if err != nil || s == nil {
			return nil, errors.New("aún no hay bóveda CEV: créala en Cryptographic environment variable → CEV-Cipher")
		}
		km, _, err := a.cevUnlock(s, cevReq{})
		if err != nil {
			return nil, errors.New("la bóveda CEV está bloqueada: ábrela en CEV-Cipher (código maestro, DPAPI o kit)")
		}
		rec, err := s.Set(km, q.Project, q.Env, q.Name, []byte(val))
		if err != nil {
			return nil, err
		}
		s.Log("pull-inyec")
		if err := a.cevSave(s); err != nil {
			return nil, err
		}
		dest = fmt.Sprintf("bóveda CEV · %s/%s · %s v%d (registro %s)", rec.Project, rec.Env, rec.Name, rec.Version, rec.ID)
		res["record"] = recordMeta(rec)
	case "project":
		if err := a.core.SetVar(q.Name, val); err != nil {
			return nil, err
		}
		dest = "variable de proyecto (.ocg-variables.json, en claro)"
	default:
		return nil, errors.New("destino no válido")
	}
	fpLine := "  fp: " + coffeeStr(fp)
	if fp == "" {
		fpLine = "  fp: null  # omitida: el nihi es tan corto que su huella permitiría adivinarlo"
	}
	L := []string{"# OpencriptG · Pull inyec — registro de procedencia de " + q.Name,
		"# Nihi: " + n.Desc + " · codificación " + enc + " · destino: " + dest,
		"# Este archivo NO contiene el valor de la variable.", "",
		"module.exports =", "  tool: \"Pull inyec\"", "  name: " + coffeeStr(q.Name), "  target: " + coffeeStr(q.Target), "  destination: " + coffeeStr(dest),
		"  source:", "    id: " + coffeeStr(q.CodeID), "    variant: " + coffeeStr(q.Variant), "    name: " + coffeeStr(q.Label), "    file: " + coffeeStr(q.File), "    encoding: " + coffeeStr(fmt.Sprint(info["sourceEncoding"])),
		"  nihi:", "    mode: " + coffeeStr(q.Mode), fmt.Sprintf("    start: %v", info["start"]), fmt.Sprintf("    length: %v", info["length"]), "    field: " + coffeeStr(q.Field),
		"    encoding: " + coffeeStr(enc), fmt.Sprintf("    bytes: %d", len(n.Bytes)), fmt.Sprintf("    bitsMax: %d", bitsMax), "  " + fpLine,
		"  created: " + coffeeStr(time.Now().UTC().Format(time.RFC3339)), ""}
	rel := fmt.Sprintf("codes/pullinyec/%s_%s.coffee", q.Name, time.Now().Format("20060102_150405"))
	ext, err := a.core.SaveCode(rel, strings.Join(L, "\n"), true)
	if err != nil {
		return nil, err
	}
	res["saved"] = map[string]string{"path": rel, "external": ext}
	res["destination"] = dest
	delete(res["nihi"].(map[string]any), "value") // la respuesta de inyección no repite el secreto
	return res, nil
}
