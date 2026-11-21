package main

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"opencriptg.local/desktop/internal/engine"
)

func pullCall(t *testing.T, a *api, body map[string]any) (int, map[string]any) {
	t.Helper()
	b, _ := json.Marshal(body)
	req := httptest.NewRequest("POST", "http://127.0.0.1:1/api/pullinyec", strings.NewReader(string(b)))
	req.Host = "127.0.0.1:1"
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-OpencriptG-Token", "tk")
	rr := httptest.NewRecorder()
	a.serve().ServeHTTP(rr, req)
	var out map[string]any
	_ = json.Unmarshal(rr.Body.Bytes(), &out)
	return rr.Code, out
}

func TestPullInyecExtract(t *testing.T) {
	resetSession()
	defer resetSession()
	core, _ := engine.New(t.TempDir())
	a := &api{core: core, token: "tk"}
	hexCode := "00112233445566778899aabbccddeeff0123456789abcdef0123456789abcdef"
	// Bytes 4..+4 → 44556677
	_, r := pullCall(t, a, map[string]any{"value": hexCode, "mode": "bytes", "start": 4, "length": 4, "encoding": "hex"})
	n := r["nihi"].(map[string]any)
	if n["value"] != "44556677" || n["bytes"].(float64) != 4 || n["fp"] != "" {
		t.Fatalf("bytes: %v", n)
	}
	if len(r["warnings"].([]any)) == 0 {
		t.Fatal("nihi de 32 bits sin aviso")
	}
	// base64url de los mismos bytes
	_, r = pullCall(t, a, map[string]any{"value": hexCode, "mode": "bytes", "start": 0, "length": 3, "encoding": "base64url"})
	if r["nihi"].(map[string]any)["value"] != "ABEi" {
		t.Fatalf("base64url: %v", r["nihi"])
	}
	// Caracteres
	_, r = pullCall(t, a, map[string]any{"value": "hola-mundo", "mode": "chars", "start": 5, "length": 5, "encoding": "raw"})
	if r["nihi"].(map[string]any)["value"] != "mundo" {
		t.Fatalf("chars: %v", r["nihi"])
	}
	// Campo de un paquete
	pkt := "KEY=" + hexCode + "\nIV=000102030405060708090a0b"
	_, r = pullCall(t, a, map[string]any{"value": pkt, "mode": "field", "field": "IV", "encoding": "hex"})
	if r["nihi"].(map[string]any)["value"] != "000102030405060708090a0b" {
		t.Fatalf("field: %v", r)
	}
	if len(r["fields"].([]any)) != 2 {
		t.Fatalf("campos: %v", r["fields"])
	}
	_, r = pullCall(t, a, map[string]any{"value": hexCode, "mode": "field", "field": "X"})
	if r["error"] == nil {
		t.Fatal("campo inexistente sin error")
	}
	// Longitud fuera de rango se recorta
	_, r = pullCall(t, a, map[string]any{"value": hexCode, "mode": "bytes", "start": 30, "length": 99, "encoding": "hex"})
	if r["nihi"].(map[string]any)["value"] != "cdef" {
		t.Fatalf("recorte: %v", r["nihi"])
	}
}

func TestPullInyecTargets(t *testing.T) {
	resetSession()
	defer resetSession()
	root := t.TempDir()
	core, _ := engine.New(root)
	a := &api{core: core, token: "tk"}
	code := "00112233445566778899aabbccddeeff0123456789abcdef0123456789abcdef"
	base := map[string]any{"value": code, "codeId": "aes256", "variant": "HCV-00003", "label": "AES-256 Key", "mode": "bytes", "start": 0, "length": 16, "encoding": "hex", "save": true}
	with := func(kv ...any) map[string]any {
		m := map[string]any{}
		for k, v := range base {
			m[k] = v
		}
		for i := 0; i < len(kv); i += 2 {
			m[kv[i].(string)] = kv[i+1]
		}
		return m
	}
	if c, _ := pullCall(t, a, with("name", "bad name", "target", "project")); c != 400 {
		t.Fatal("nombre inválido aceptado")
	}
	if c, r := pullCall(t, a, with("name", "API_KEY", "target", "cev")); c != 400 || !strings.Contains(r["error"].(string), "bóveda") {
		t.Fatalf("CEV sin bóveda: %v", r)
	}
	// Proyecto (en claro)
	c, r := pullCall(t, a, with("name", "SESSION_SALT", "target", "project"))
	if c != 200 {
		t.Fatalf("project: %v", r)
	}
	if core.ProjectVars()["SESSION_SALT"] != "00112233445566778899aabbccddeeff" {
		t.Fatalf("var no escrita: %v", core.ProjectVars())
	}
	if _, ok := r["nihi"].(map[string]any)["value"]; ok {
		t.Fatal("la respuesta de inyección repite el valor")
	}
	prov, _ := os.ReadFile(filepath.Join(root, r["saved"].(map[string]any)["path"].(string)))
	if strings.Contains(string(prov), "00112233445566778899aabbccddeeff") || !strings.Contains(string(prov), "aes256") {
		t.Fatalf("procedencia incorrecta:\n%s", prov)
	}
	// Bóveda CEV
	cevCall(t, a, map[string]any{"action": "init", "masterValue": "Pbudlvc9nwVyGK+8NbyEViNfRwNRnZ2WQc8cBP1KXNk="})
	c, r = pullCall(t, a, with("name", "API_KEY", "target", "cev", "project", "hashcod", "env", "production"))
	if c != 200 || r["record"] == nil {
		t.Fatalf("cev: %v", r)
	}
	id := r["record"].(map[string]any)["id"].(string)
	if _, st := cevCall(t, a, map[string]any{"action": "reveal", "id": id}); st["value"] != "00112233445566778899aabbccddeeff" {
		t.Fatalf("reveal: %v", st)
	}
	raw, _ := os.ReadFile(filepath.Join(root, "cev", "store.json"))
	if strings.Contains(string(raw), "00112233445566778899aabbccddeeff") {
		t.Fatal("nihi en claro en store.json")
	}
}
