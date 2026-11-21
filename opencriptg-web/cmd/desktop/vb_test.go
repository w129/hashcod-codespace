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

func vbCall(t *testing.T, a *api, body map[string]any) (int, map[string]any) {
	t.Helper()
	b, _ := json.Marshal(body)
	req := httptest.NewRequest("POST", "http://127.0.0.1:1/api/vb", strings.NewReader(string(b)))
	req.Host = "127.0.0.1:1"
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-OpencriptG-Token", "tk")
	rr := httptest.NewRecorder()
	a.serve().ServeHTTP(rr, req)
	var out map[string]any
	_ = json.Unmarshal(rr.Body.Bytes(), &out)
	return rr.Code, out
}

func TestVBAPI(t *testing.T) {
	root := t.TempDir()
	core, _ := engine.New(root)
	a := &api{core: core, token: "tk"}
	if c, r := vbCall(t, a, map[string]any{"value": "00112233445566778899"}); c != 200 || r["short"] == nil {
		t.Fatalf("código corto: %d %v", c, r)
	}
	code := "Pbudlvc9nwVyGK+8NbyEViNfRwNRnZ2WQc8cBP1KXNk="
	c, r := vbCall(t, a, map[string]any{"value": code, "order": 2, "encoding": "base64"})
	if c != 200 || r["result"] == nil {
		t.Fatalf("run: %v", r)
	}
	if v := r["verification"].(map[string]any); v["available"] == true && v["verified"] != true {
		t.Fatalf("Python: %v", v)
	}
	if c, _ := vbCall(t, a, map[string]any{"value": code, "m": "no!"}); c != 400 {
		t.Fatal("m inválido aceptado")
	}
	c, r = vbCall(t, a, map[string]any{"action": "save", "value": code, "codeId": "aes256", "label": "AES-256 Key", "m": "12345"})
	if c != 200 || r["saved"] == nil {
		t.Fatalf("save: %v", r)
	}
	txt, _ := os.ReadFile(filepath.Join(root, r["saved"].(map[string]any)["path"].(string)))
	if !strings.Contains(string(txt), "k_20") || !strings.Contains(string(txt), "m: \"12345\"") {
		t.Fatalf("archivo:\n%s", txt)
	}
}
