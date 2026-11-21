package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCipherLineAPI(t *testing.T) {
	a, root := newTestAPI(t)
	code := "Pbudlvc9nwVyGK+8NbyEViNfRwNRnZ2WQc8cBP1KXNk="
	c, r := call(t, a, "/api/cipherline", map[string]any{"action": "generate", "mode": "scene", "scene": "puente", "value": code, "eps": 0.5})
	if c != 200 || r["count"].(float64) < 1000 || len(r["strokes"].([]any)) != int(r["count"].(float64)) {
		t.Fatalf("generate: %d %v", c, r["error"])
	}
	if rs := r["rust"].(map[string]any); rs["verified"] != true {
		t.Fatalf("Rust: %v", rs)
	}
	if c, _ := call(t, a, "/api/cipherline", map[string]any{"action": "generate", "value": "corto"}); c != 400 {
		t.Fatal("código corto aceptado")
	}
	if c, _ := call(t, a, "/api/cipherline", map[string]any{"action": "generate", "value": code, "artId": "../x"}); c != 400 {
		t.Fatal("artId peligroso aceptado")
	}
	c, r = call(t, a, "/api/cipherline", map[string]any{"action": "save", "mode": "scene", "scene": "templo", "value": code, "eps": 0.5, "artId": "OBRA-1"})
	if c != 200 {
		t.Fatalf("save: %v", r)
	}
	dir := filepath.Join(root, "codes", "cipherline", "OBRA-1")
	svg, _ := os.ReadFile(filepath.Join(dir, "OBRA-1.svg"))
	man, _ := os.ReadFile(filepath.Join(dir, "OBRA-1.manifest.json"))
	pdf, _ := os.ReadFile(filepath.Join(dir, "OBRA-1.pdf"))
	if !strings.HasPrefix(string(pdf), "%PDF") || !strings.Contains(string(svg), `id="CLS-00001"`) {
		t.Fatal("archivos guardados")
	}
	_, r = call(t, a, "/api/cipherline", map[string]any{"action": "verify", "svg": string(svg), "manifest": string(man), "useCode": true, "value": code})
	v := r["verify"].(map[string]any)
	if v["signatureOk"] != true || v["rootOk"] != true || v["reproducible"] != true {
		t.Fatalf("verify: %v", v)
	}
	bad := strings.Replace(string(svg), `d="M`, `d="M1`, 1) // un trazo alterado
	_, r = call(t, a, "/api/cipherline", map[string]any{"action": "verify", "svg": bad, "manifest": string(man)})
	if v := r["verify"].(map[string]any); v["rootOk"] == true || len(v["problems"].([]any)) != 1 {
		t.Fatalf("SVG alterado verificado: %v", v["problems"])
	}
	c, r = call(t, a, "/api/cipherline", map[string]any{"action": "check", "mode": "scene", "scene": "lago", "value": code})
	if p := r["python"].(map[string]any); p["available"] == true && p["verified"] != true {
		t.Fatalf("Python: %v", p)
	}
}
