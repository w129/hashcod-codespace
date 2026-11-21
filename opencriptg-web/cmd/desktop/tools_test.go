package main

import (
	"encoding/base64"
	"encoding/json"
	"math"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"opencriptg.local/desktop/internal/engine"
)

func call(t *testing.T, a *api, path string, body any) (int, map[string]any) {
	t.Helper()
	b, _ := json.Marshal(body)
	req := httptest.NewRequest("POST", "http://127.0.0.1:1"+path, strings.NewReader(string(b)))
	req.Host = "127.0.0.1:1"
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-OpencriptG-Token", "tk")
	rr := httptest.NewRecorder()
	a.serve().ServeHTTP(rr, req)
	var out map[string]any
	_ = json.Unmarshal(rr.Body.Bytes(), &out)
	return rr.Code, out
}

func newTestAPI(t *testing.T) (*api, string) {
	root := t.TempDir()
	core, _ := engine.New(root)
	return &api{core: core, token: "tk"}, root
}

func TestHistoryEncrypted(t *testing.T) {
	a, root := newTestAPI(t)
	secret := "=cmd|' /C calc'!A0 secreto-unico-123"
	if c, r := call(t, a, "/api/history", map[string]any{"action": "add", "items": []map[string]any{{"tool": "Lotes", "label": "AES", "value": secret}, {"tool": "Lotes", "label": "Token", "value": "tok_b"}}}); c != 200 || r["added"].(float64) != 2 {
		t.Fatalf("add: %v", r)
	}
	raw, _ := os.ReadFile(filepath.Join(root, ".ocg-keys", "history.ocgs"))
	if strings.Contains(string(raw), "secreto-unico") {
		t.Fatal("historial en claro")
	}
	_, r := call(t, a, "/api/history", map[string]any{"action": "list"})
	items := r["items"].([]any)
	if len(items) != 2 || items[0].(map[string]any)["value"] != "tok_b" {
		t.Fatalf("list: %v", items)
	}
	t.Setenv("OCG_DOWNLOADS_DIR", t.TempDir())
	for _, f := range []string{"csv", "json", "md", "txt"} {
		c, r := call(t, a, "/api/history", map[string]any{"action": "export", "format": f, "mode": "downloads"})
		if c != 200 {
			t.Fatalf("export %s: %v", f, r)
		}
		b, _ := os.ReadFile(r["saved"].(string))
		if f == "csv" && !strings.Contains(string(b), `"'=cmd`) {
			t.Fatalf("CSV sin protección de fórmulas:\n%s", b)
		}
	}
	id := items[0].(map[string]any)["id"]
	call(t, a, "/api/history", map[string]any{"action": "delete", "ids": []any{id}})
	if _, r := call(t, a, "/api/history", map[string]any{"action": "list"}); len(r["items"].([]any)) != 1 {
		t.Fatal("delete")
	}
}

func TestBatch(t *testing.T) {
	a, _ := newTestAPI(t)
	c, r := call(t, a, "/api/batch", map[string]any{"action": "generate", "charset": "hex", "length": 64, "qty": 500, "prefix": "ocg_", "verify": true})
	if c != 200 {
		t.Fatalf("generate: %v", r)
	}
	items := r["items"].([]any)
	if len(items) != 500 {
		t.Fatal("cantidad")
	}
	for _, it := range items {
		v := it.(map[string]any)["value"].(string)
		if !strings.HasPrefix(v, "ocg_") || len(v) != 68 || strings.Trim(v[4:], "0123456789abcdef") != "" {
			t.Fatalf("elemento %q", v)
		}
	}
	st := r["stats"].(map[string]any)
	if st["entropyBits"].(float64) != 256 || st["dupes"].(float64) != 0 || st["p"].(float64) < 1e-4 {
		t.Fatalf("stats %v", st)
	}
	if j := r["java"].(map[string]any); j["available"] == true && j["verified"] != true {
		t.Fatalf("Java: %v", j)
	}
	if c, _ := call(t, a, "/api/batch", map[string]any{"action": "generate", "charset": "custom", "custom": "a", "length": 8}); c != 400 {
		t.Fatal("alfabeto de 1 carácter aceptado")
	}
	if c, _ := call(t, a, "/api/batch", map[string]any{"action": "generate", "charset": "hex", "length": 8, "prefix": "a b"}); c != 400 {
		t.Fatal("prefijo con espacio aceptado")
	}
	c, r = call(t, a, "/api/batch", map[string]any{"action": "save", "items": items[:5], "charset": "hex", "typeId": "random_hex", "label": "Hex 64", "history": true})
	if c != 200 || r["historyAdded"].(float64) != 5 || r["saved"] == nil {
		t.Fatalf("save: %v", r)
	}
	// Lote del catálogo con duplicados: se detectan.
	_, r = call(t, a, "/api/batch", map[string]any{"action": "analyze", "items": []map[string]string{{"value": "AAAA"}, {"value": "AAAA"}, {"value": "BBBB"}}})
	if r["stats"].(map[string]any)["dupes"].(float64) != 1 {
		t.Fatalf("duplicados: %v", r["stats"])
	}
}

func TestGammaQ(t *testing.T) { // χ² con 15 gl: P(X > 30.578) = 0.01; P(X > 7.261) = 0.95
	if p := gammaQ(7.5, 30.578/2); math.Abs(p-0.01) > 2e-4 {
		t.Fatal(p)
	}
	if p := gammaQ(7.5, 7.261/2); math.Abs(p-0.95) > 2e-4 {
		t.Fatal(p)
	}
}

func TestQRTool(t *testing.T) {
	a, _ := newTestAPI(t)
	payload := `{"ocg":1,"label":"AES-256 Key","value":"Pbudlvc9nwVyGK+8NbyEViNfRwNRnZ2WQc8cBP1KXNk="}`
	c, r := call(t, a, "/api/qr", map[string]any{"action": "make", "payload": payload, "level": "H"})
	if c != 200 || len(r["rows"].([]any)) != int(r["size"].(float64)) {
		t.Fatalf("make: %v", r)
	}
	for _, th := range []string{"claro", "oscuro", "sellado"} {
		c, r = call(t, a, "/api/qr", map[string]any{"action": "verify", "payload": payload, "level": "Q", "theme": th})
		if c != 200 {
			t.Fatalf("verify: %v", r)
		}
		if j := r["java"].(map[string]any); j["available"] == true && j["verified"] != true {
			t.Fatalf("ZXing no leyó el QR %s: %v", th, j)
		}
		if _, err := base64.StdEncoding.DecodeString(r["png"].(string)); err != nil {
			t.Fatal("png")
		}
	}
	if c, _ := call(t, a, "/api/qr", map[string]any{"action": "make", "payload": strings.Repeat("x", 3000), "level": "H"}); c != 400 {
		t.Fatal("QR demasiado grande aceptado")
	}
}

func TestNotesAndSessions(t *testing.T) {
	a, root := newTestAPI(t)
	docs := []map[string]any{{"id": "d1", "title": "Plan", "html": "<h1>Clave privada</h1><p>texto-secreto-777</p>", "created": 1, "updated": 2}}
	if c, r := call(t, a, "/api/notes", map[string]any{"action": "save", "docs": docs, "prefs": map[string]string{"font": "serif"}}); c != 200 {
		t.Fatalf("save: %v", r)
	}
	raw, _ := os.ReadFile(filepath.Join(root, ".ocg-keys", "notes.ocgs"))
	if strings.Contains(string(raw), "texto-secreto") {
		t.Fatal("notas en claro")
	}
	_, r := call(t, a, "/api/notes", map[string]any{"action": "load"})
	if d := r["docs"].([]any); len(d) != 1 || !strings.Contains(d[0].(map[string]any)["html"].(string), "texto-secreto-777") {
		t.Fatalf("load: %v", r)
	}
	sess := map[string]any{"v": 1, "logs": []any{map[string]any{"cmd": "ocg list", "out": "ok"}}, "editorPath": "codes/a.coffee"}
	c, r := call(t, a, "/api/sessions", map[string]any{"action": "save", "name": "Mi sesión ñ/../x", "data": sess})
	if c != 200 || !strings.HasPrefix(r["saved"].(string), "sessions/") || strings.Contains(r["saved"].(string), "..") {
		t.Fatalf("save: %v", r)
	}
	path := r["saved"].(string)
	_, r = call(t, a, "/api/sessions", map[string]any{"action": "list"})
	if len(r["sessions"].([]any)) != 1 {
		t.Fatalf("list: %v", r)
	}
	_, r = call(t, a, "/api/sessions", map[string]any{"action": "open", "path": path})
	if r["data"].(map[string]any)["editorPath"] != "codes/a.coffee" {
		t.Fatalf("open: %v", r)
	}
	blob, _ := os.ReadFile(filepath.Join(root, path))
	if _, r = call(t, a, "/api/sessions", map[string]any{"action": "import", "b64": base64.StdEncoding.EncodeToString(blob)}); r["data"] == nil {
		t.Fatal("import")
	}
	blob[len(blob)-2] ^= 1
	if c, _ := call(t, a, "/api/sessions", map[string]any{"action": "import", "b64": base64.StdEncoding.EncodeToString(blob)}); c != 400 {
		t.Fatal("sesión alterada aceptada")
	}
	if c, _ := call(t, a, "/api/sessions", map[string]any{"action": "open", "path": "../.ocg-keys/data.key"}); c != 400 {
		t.Fatal("ruta fuera de sessions aceptada")
	}
}
