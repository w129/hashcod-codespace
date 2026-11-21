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

func iadCall(t *testing.T, a *api, body map[string]any) (int, map[string]any) {
	t.Helper()
	b, _ := json.Marshal(body)
	req := httptest.NewRequest("POST", "http://127.0.0.1:1/api/iad", strings.NewReader(string(b)))
	req.Host = "127.0.0.1:1"
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-OpencriptG-Token", "tk")
	rr := httptest.NewRecorder()
	a.serve().ServeHTTP(rr, req)
	var out map[string]any
	_ = json.Unmarshal(rr.Body.Bytes(), &out)
	return rr.Code, out
}

func TestIADAPI(t *testing.T) {
	root := t.TempDir()
	core, _ := engine.New(root)
	a := &api{core: core, token: "tk"}
	A := map[string]any{"value": "00112233445566778899aabbccddeeff0123456789abcdef0123456789abcdef", "codeId": "aes256", "label": "AES-256 Key"}
	B := map[string]any{"value": "ffeeddccbbaa99887766554433221100fedcba9876543210fedcba9876543210", "codeId": "chacha20", "label": "ChaCha20 Key"}
	c, r := iadCall(t, a, map[string]any{"action": "run", "a": A, "b": B, "blocks": 2})
	if c != 200 || r["transport"].(map[string]any)["allOK"] != true {
		t.Fatalf("run: %d %v", c, r["error"])
	}
	if _, r := iadCall(t, a, map[string]any{"a": A, "b": map[string]any{"value": "abcd"}}); r["error"] == nil {
		t.Fatal("código corto sin error")
	}
	if _, r := iadCall(t, a, map[string]any{"a": A, "b": B, "offA": 20, "blocks": 1}); r["error"] == nil {
		t.Fatal("componente fuera de rango sin error")
	}
	seed := r["seed"].(string)
	c, r = iadCall(t, a, map[string]any{"action": "save", "a": A, "b": B, "blocks": 2, "seed": seed})
	if c != 200 || r["saved"] == nil {
		t.Fatalf("save: %v", r)
	}
	if v := r["verification"].(map[string]any); v["available"] == true && v["verified"] != true {
		t.Fatalf("Python no coincide: %v", v)
	}
	txt, _ := os.ReadFile(filepath.Join(root, r["saved"].(map[string]any)["path"].(string)))
	if !strings.Contains(string(txt), "k2:") || !strings.Contains(string(txt), seed) {
		t.Fatalf("archivo:\n%s", txt)
	}
}
