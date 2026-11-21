package main

import (
	"encoding/base64"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCipherLineV2(t *testing.T) {
	a, root := newTestAPI(t)
	code := "Pbudlvc9nwVyGK+8NbyEViNfRwNRnZ2WQc8cBP1KXNk="
	// Descripción → grabado
	c, r := call(t, a, "/api/cipherline", map[string]any{"action": "generate", "mode": "prompt", "value": code, "eps": 0.4, "prompt": "Un puente con dos pabellones sobre un lago, pagoda de tres pisos al fondo y pinos a la izquierda"})
	if c != 200 || r["count"].(float64) < 1000 {
		t.Fatalf("prompt: %d %v", c, r["error"])
	}
	plan := r["info"].(map[string]any)["plan"].(map[string]any)
	if len(plan["items"].([]any)) < 4 {
		t.Fatalf("plan: %v", plan)
	}
	if c, _ := call(t, a, "/api/cipherline", map[string]any{"action": "generate", "mode": "prompt", "value": code, "prompt": "xyzzy plugh"}); c != 400 {
		t.Fatal("descripción sin elementos aceptada")
	}
	// Referencia: dibujo de líneas (imagen del usuario si está disponible)
	if img, err := os.ReadFile(os.Getenv("CL_REF_IMG")); err == nil {
		c, r = call(t, a, "/api/cipherline", map[string]any{"action": "generate", "mode": "reference", "value": code, "eps": 0.3, "image": base64.StdEncoding.EncodeToString(img)})
		if c != 200 || r["info"].(map[string]any)["refKind"] != "linea" || r["count"].(float64) < 3000 {
			t.Fatalf("referencia: %d %v %v", c, r["error"], r["info"])
		}
	}
	// Edición + autoría + guardado + registro
	edit := map[string]any{"CLS-00010": [][2]float64{{10, 10}, {40, 5}, {70, 15}, {100, 10}}}
	body := map[string]any{"action": "save", "mode": "scene", "scene": "lago", "value": code, "eps": 0.4, "artId": "AUT-1", "edits": edit,
		"author": map[string]any{"sign": true, "name": "Ana Autora", "contact": "ana@example.com"}}
	c, r = call(t, a, "/api/cipherline", body)
	if c != 200 || r["registry"] == nil || r["author"] == nil {
		t.Fatalf("save: %d %v", c, r)
	}
	dir := filepath.Join(root, "codes", "cipherline", "AUT-1")
	svg, _ := os.ReadFile(filepath.Join(dir, "AUT-1.svg"))
	man, _ := os.ReadFile(filepath.Join(dir, "AUT-1.manifest.json"))
	if !strings.Contains(string(svg), `data-cp="10.000,10.000 40.000,5.000 70.000,15.000 100.000,10.000"`) {
		t.Fatal("la edición no llegó al SVG")
	}
	var m map[string]any
	json.Unmarshal(man, &m)
	if len(m["edits"].([]any)) != 1 || m["author"].(map[string]any)["name"] != "Ana Autora" {
		t.Fatalf("manifiesto: %v", m["edits"])
	}
	_, r = call(t, a, "/api/cipherline", map[string]any{"action": "verify", "svg": string(svg), "manifest": string(man), "useCode": true, "value": code})
	v := r["verify"].(map[string]any)
	if v["rootOk"] != true || v["signatureOk"] != true || v["reproducible"] != true || v["authorOk"] != true || v["authorIsCode"] != true {
		t.Fatalf("verify: %v", v)
	}
	_, r = call(t, a, "/api/cipherline", map[string]any{"action": "verify", "svg": string(svg), "manifest": string(man), "useCode": true, "value": "otro-codigo-de-32-bytes-distinto!!"})
	if r["verify"].(map[string]any)["authorIsCode"] != false {
		t.Fatal("autoría atribuida a otro código")
	}
	bad := strings.Replace(string(man), "Ana Autora", "Otra Persona", -1)
	_, r = call(t, a, "/api/cipherline", map[string]any{"action": "verify", "svg": string(svg), "manifest": bad})
	if r["verify"].(map[string]any)["authorOk"] != false {
		t.Fatal("autor cambiado aceptado")
	}
	call(t, a, "/api/cipherline", map[string]any{"action": "save", "mode": "scene", "scene": "puente", "value": code, "artId": "AUT-2", "author": map[string]any{"sign": true, "name": "Ana Autora"}})
	_, r = call(t, a, "/api/cipherline", map[string]any{"action": "registry"})
	if r["chainOk"] != true || len(r["entries"].([]any)) != 2 {
		t.Fatalf("registro: %v", r)
	}
	// Análisis geométrico
	_, r = call(t, a, "/api/cipherline", map[string]any{"action": "geometry", "mode": "scene", "scene": "lago", "value": code, "focus": "CLS-00010"})
	if g := r["geometry"].(map[string]any); g["available"] == true && (g["totalLength"].(float64) <= 0 || g["focus"] == nil) {
		t.Fatalf("geometría: %v", g)
	}
}
