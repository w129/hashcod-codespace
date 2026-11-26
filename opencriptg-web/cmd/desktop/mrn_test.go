package main

import (
	"encoding/base64"
	"encoding/json"
	"strings"
	"testing"
)

// OpencriptG › MRN: la mini red se cifra con el code que se elige del historial; el code nunca sale de OpencriptG.
func TestMrnSealOpenWithHistoryCode(t *testing.T) {
	a, _ := newTestAPI(t)
	code := "Q2xhdmUtZGUtcHJ1ZWJhLW1ybi0yNTYtYml0cy0wMDA="
	call(t, a, "/api/history", map[string]any{"action": "add", "items": []map[string]any{{"tool": "Lotes", "label": "AES-256", "variant": "Base64", "value": code}, {"tool": "Lotes", "label": "Corto", "value": "abc"}}})
	_, list := call(t, a, "/api/mrn", map[string]any{"action": "codes"})
	codes := list["codes"].([]any)
	if len(codes) != 1 {
		t.Fatalf("solo valen codes de 128 bits o más: %v", codes)
	}
	if strings.Contains(mustJSON(list), code) {
		t.Fatal("la lista de codes no puede llevar su valor")
	}
	codeID := codes[0].(map[string]any)["id"].(string)
	model := []byte("\x08\x07onnx-de-prueba-mrn")
	meta := map[string]any{"arquitectura": "MRN A-02", "roles_map": map[string]any{"0": "Developer", "1": "Security"}}
	c, sealed := call(t, a, "/api/mrn", map[string]any{"action": "seal", "codeId": codeID, "name": "Equipo seguridad", "model_base64": base64.StdEncoding.EncodeToString(model), "metadata": meta})
	if c != 200 {
		t.Fatalf("seal %d %v", c, sealed)
	}
	env := sealed["envelope"].(map[string]any)
	raw := mustJSON(env)
	if strings.Contains(raw, code) || strings.Contains(raw, "onnx-de-prueba") || strings.Contains(raw, "Developer") || strings.Contains(raw, base64.StdEncoding.EncodeToString(model)) {
		t.Fatal("el sobre lleva el code o la MRN en claro")
	}
	head := sealed["header"].(map[string]any)
	if head["name"] != "Equipo seguridad" || head["codeId"] != codeID || len(head["modelSha256"].(string)) != 64 || env["alg"] != "AES-256-GCM" || env["kdf"] != "argon2id" {
		t.Fatalf("cabecera/sobre: %v %v", head, env)
	}
	c, opened := call(t, a, "/api/mrn", map[string]any{"action": "open", "envelope": env})
	if c != 200 || opened["model_base64"] != base64.StdEncoding.EncodeToString(model) || opened["metadata"].(map[string]any)["arquitectura"] != "MRN A-02" {
		t.Fatalf("open %d %v", c, opened)
	}
	// manipular la cabecera (p. ej. el nombre) rompe la autenticación
	hb, _ := base64.StdEncoding.DecodeString(env["header"].(string))
	env2 := map[string]any{}
	for k, v := range env {
		env2[k] = v
	}
	env2["header"] = base64.StdEncoding.EncodeToString([]byte(strings.Replace(string(hb), "Equipo seguridad", "Equipo ventas", 1)))
	if c, _ := call(t, a, "/api/mrn", map[string]any{"action": "open", "envelope": env2}); c == 200 {
		t.Fatal("se aceptó una cabecera manipulada")
	}
	// sin el code en el historial, no se abre
	call(t, a, "/api/history", map[string]any{"action": "delete", "ids": []any{codeID}})
	if c, r := call(t, a, "/api/mrn", map[string]any{"action": "open", "envelope": env}); c == 200 || !strings.Contains(r["error"].(string), "historial") {
		t.Fatalf("abrir sin el code: %d %v", c, r)
	}
	if c, _ := call(t, a, "/api/mrn", map[string]any{"action": "seal", "codeId": "nope", "name": "x", "model_base64": "AAAA", "metadata": meta}); c != 404 {
		t.Fatalf("code inexistente: %d", c)
	}
}

func mustJSON(v any) string { b, _ := json.Marshal(v); return string(b) }
