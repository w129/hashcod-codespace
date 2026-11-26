package main

// OpencriptG › MRN: cifra una mini red neuronal (ONNX + metadata.json) con un code criptográfico elegido del historial, y la
// descifra para asignarla a una cuenta. El code nunca sale de OpencriptG: aquí se deriva la clave y se cifra; a la plataforma
// solo llega el sobre cifrado (docs/OPENCRIPTG_MRN.md).
//
//	clave  = Argon2id(code, sal aleatoria de 16 bytes, t=3, m=64 MiB, p=4) → 32 bytes (sirve aunque el code fuera débil)
//	sobre  = AES-256-GCM(clave, nonce aleatorio de 12 bytes, AAD = cabecera) sobre {"model_base64","metadata"}
//	cabecera (autenticada, no secreta): nombre, id y huella del code, SHA-256 del ONNX, fecha

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"golang.org/x/crypto/argon2"

	"opencriptg.local/desktop/internal/eoc"
)

const mrnMaxModel = 8 << 20

type mrnReq struct {
	Action      string          `json:"action"`
	CodeID      string          `json:"codeId"`
	Name        string          `json:"name"`
	ModelBase64 string          `json:"model_base64"`
	Metadata    json.RawMessage `json:"metadata"`
	Envelope    *mrnEnvelope    `json:"envelope"`
}

type mrnEnvelope struct {
	V      int    `json:"v"`
	Alg    string `json:"alg"`
	KDF    string `json:"kdf"`
	T      uint32 `json:"t"`
	M      uint32 `json:"m"`
	P      uint8  `json:"p"`
	Salt   string `json:"salt"`
	Nonce  string `json:"nonce"`
	Header string `json:"header"` // JSON de la cabecera en Base64 (es el AAD, byte a byte)
	CT     string `json:"ct"`
}

type mrnHeader struct {
	V           int    `json:"v"`
	Kind        string `json:"kind"`
	Name        string `json:"name"`
	CodeID      string `json:"codeId"`
	CodeLabel   string `json:"codeLabel"`
	CodeFp      string `json:"codeFp"`
	ModelSha256 string `json:"modelSha256"`
	Created     string `json:"created"`
}

func mrnCodeFp(value string) string {
	s := sha256.Sum256([]byte("ocg-mrn-code|" + strings.TrimSpace(value)))
	return hex.EncodeToString(s[:8])
}

// mrnCodeOK: solo codes de al menos 128 bits sirven para cifrar una MRN.
func mrnCodeOK(value string) bool { b, _, _ := eoc.Decode(value); return len(b) >= 16 }

func (a *api) mrnCode(id string) (*histEntry, error) {
	h, _, err := a.histLoad()
	if err != nil {
		return nil, err
	}
	for i := range h.Items {
		if h.Items[i].ID == id {
			return &h.Items[i], nil
		}
	}
	return nil, nil
}

func mrnAEAD(code string, salt []byte, t, m uint32, p uint8) (cipher.AEAD, error) {
	if t < 1 || t > 10 || m < 8<<10 || m > 256<<10 || p < 1 || p > 8 {
		return nil, errors.New("parámetros del sobre no válidos")
	}
	b, err := aes.NewCipher(argon2.IDKey([]byte(strings.TrimSpace(code)), salt, t, m, p, 32))
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(b)
}

func (a *api) mrn(q mrnReq) (map[string]any, int, error) {
	switch q.Action {
	case "codes":
		h, _, err := a.histLoad()
		if err != nil {
			return nil, 500, err
		}
		out := []map[string]string{}
		for i := len(h.Items) - 1; i >= 0; i-- { // los más nuevos primero; nunca el valor
			x := h.Items[i]
			if mrnCodeOK(x.Value) {
				out = append(out, map[string]string{"id": x.ID, "label": x.Label, "variant": x.Variant, "tool": x.Tool, "ts": x.TS, "fp": mrnCodeFp(x.Value)})
			}
		}
		return map[string]any{"codes": out}, 200, nil
	case "seal":
		code, err := a.mrnCode(q.CodeID)
		if err != nil {
			return nil, 500, err
		}
		if code == nil {
			return nil, 404, errors.New("ese code no está en el historial")
		}
		if !mrnCodeOK(code.Value) {
			return nil, 400, errors.New("elige un code de al menos 128 bits (AES-256, SHA-256, un token largo…)")
		}
		model, err := base64.StdEncoding.DecodeString(q.ModelBase64)
		if err != nil || len(model) == 0 || len(model) > mrnMaxModel || !json.Valid(q.Metadata) || len(q.Metadata) < 2 || q.Metadata[0] != '{' {
			return nil, 400, errors.New("la MRN no es válida (ONNX en Base64 y metadata en JSON)")
		}
		name := strings.TrimSpace(strings.Map(func(r rune) rune {
			if r < 32 || r == 127 {
				return ' '
			}
			return r
		}, q.Name))
		if name == "" {
			name = "MRN"
		}
		if len([]rune(name)) > 80 {
			name = string([]rune(name)[:80])
		}
		sum := sha256.Sum256(model)
		label := strings.TrimSpace(code.Label + " " + code.Variant)
		head := mrnHeader{V: 1, Kind: "ocg-mrn", Name: name, CodeID: code.ID, CodeLabel: label, CodeFp: mrnCodeFp(code.Value), ModelSha256: hex.EncodeToString(sum[:]), Created: time.Now().UTC().Format(time.RFC3339)}
		hb, _ := json.Marshal(head)
		plain, _ := json.Marshal(map[string]any{"model_base64": q.ModelBase64, "metadata": q.Metadata})
		salt, nonce := make([]byte, 16), make([]byte, 12)
		if _, err := rand.Read(salt); err != nil {
			return nil, 500, err
		}
		if _, err := rand.Read(nonce); err != nil {
			return nil, 500, err
		}
		aead, err := mrnAEAD(code.Value, salt, argonTime, argonMemKiB, argonThr)
		if err != nil {
			return nil, 500, err
		}
		env := mrnEnvelope{V: 1, Alg: "AES-256-GCM", KDF: "argon2id", T: argonTime, M: argonMemKiB, P: argonThr, Salt: base64.StdEncoding.EncodeToString(salt),
			Nonce: base64.StdEncoding.EncodeToString(nonce), Header: base64.StdEncoding.EncodeToString(hb), CT: base64.StdEncoding.EncodeToString(aead.Seal(nil, nonce, plain, hb))}
		return map[string]any{"envelope": env, "header": head}, 200, nil
	case "open":
		e := q.Envelope
		if e == nil || e.V != 1 || e.Alg != "AES-256-GCM" || e.KDF != "argon2id" {
			return nil, 400, errors.New("sobre de MRN no reconocido")
		}
		hb, err1 := base64.StdEncoding.DecodeString(e.Header)
		salt, err2 := base64.StdEncoding.DecodeString(e.Salt)
		nonce, err3 := base64.StdEncoding.DecodeString(e.Nonce)
		ct, err4 := base64.StdEncoding.DecodeString(e.CT)
		var head mrnHeader
		if err1 != nil || err2 != nil || err3 != nil || err4 != nil || len(salt) != 16 || len(nonce) != 12 || json.Unmarshal(hb, &head) != nil || head.Kind != "ocg-mrn" {
			return nil, 400, errors.New("sobre de MRN dañado")
		}
		code, err := a.mrnCode(head.CodeID)
		if err != nil {
			return nil, 500, err
		}
		if code == nil || mrnCodeFp(code.Value) != head.CodeFp {
			return nil, 404, errors.New("el code con el que se cifró esta MRN («" + head.CodeLabel + "», huella " + head.CodeFp + ") ya no está en el historial de OpencriptG")
		}
		aead, err := mrnAEAD(code.Value, salt, e.T, e.M, e.P)
		if err != nil {
			return nil, 400, err
		}
		plain, err := aead.Open(nil, nonce, ct, hb)
		if err != nil {
			return nil, 400, errors.New("no se pudo descifrar: el sobre o su cabecera fueron modificados")
		}
		var p struct {
			ModelBase64 string          `json:"model_base64"`
			Metadata    json.RawMessage `json:"metadata"`
		}
		if json.Unmarshal(plain, &p) != nil {
			return nil, 400, errors.New("contenido de la MRN dañado")
		}
		model, _ := base64.StdEncoding.DecodeString(p.ModelBase64)
		if sum := sha256.Sum256(model); hex.EncodeToString(sum[:]) != head.ModelSha256 {
			return nil, 400, errors.New("la MRN descifrada no coincide con su huella")
		}
		return map[string]any{"model_base64": p.ModelBase64, "metadata": p.Metadata, "header": head}, 200, nil
	}
	return nil, 400, errors.New("acción no válida")
}

func (a *api) registerMrn(mux *http.ServeMux) {
	mux.HandleFunc("/api/mrn", jsonHandler(a, 12<<20, a.mrn))
}
