package main

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"opencriptg.local/desktop/internal/engine"
)

func cevCall(t *testing.T, a *api, body map[string]any) (int, map[string]any) {
	t.Helper()
	b, _ := json.Marshal(body)
	req := httptest.NewRequest("POST", "http://127.0.0.1:1/api/cev", strings.NewReader(string(b)))
	req.Host = "127.0.0.1:1"
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-OpencriptG-Token", "tk")
	rr := httptest.NewRecorder()
	a.serve().ServeHTTP(rr, req)
	var out map[string]any
	_ = json.Unmarshal(rr.Body.Bytes(), &out)
	return rr.Code, out
}

func TestCEVEndToEnd(t *testing.T) {
	resetSession()
	defer resetSession()
	root := t.TempDir()
	core, _ := engine.New(root)
	a := &api{core: core, token: "tk"}
	master := "Pbudlvc9nwVyGK+8NbyEViNfRwNRnZ2WQc8cBP1KXNk=" // 32 bytes en Base64
	if c, st := cevCall(t, a, map[string]any{"action": "status"}); c != 200 || st["exists"] != false {
		t.Fatalf("status inicial: %v", st)
	}
	if c, st := cevCall(t, a, map[string]any{"action": "init", "masterValue": master, "codeId": "aes256", "variant": "HCV-00003", "label": "AES-256 Key"}); c != 200 || st["locked"] != false {
		t.Fatalf("init: %d %v", c, st)
	}
	c, st := cevCall(t, a, map[string]any{"action": "set", "project": "hashcod", "env": "production", "name": "DATABASE_PASSWORD", "value": "hunter2"})
	if c != 200 {
		t.Fatalf("set: %v", st)
	}
	id := st["record"].(map[string]any)["id"].(string)
	raw, _ := os.ReadFile(filepath.Join(root, "cev", "store.json"))
	if strings.Contains(string(raw), "hunter2") {
		t.Fatal("el valor en claro quedó en store.json")
	}
	// El código maestro generado en memoria se guardó como archivo y desbloquea sin enviarlo de nuevo.
	if c, st := cevCall(t, a, map[string]any{"action": "reveal", "id": id}); c != 200 || st["value"] != "hunter2" {
		t.Fatalf("reveal: %v", st)
	}
	if c, st := cevCall(t, a, map[string]any{"action": "reveal", "id": id, "masterValue": "otro-codigo-de-32-bytes-distinto!!"}); c != 400 || !strings.Contains(st["error"].(string), "maestro") {
		t.Fatalf("master incorrecto aceptado: %v", st)
	}
	if _, st := cevCall(t, a, map[string]any{"action": "tamper", "id": id, "bit": 3}); st["rejected"] != true {
		t.Fatal("alteración no rechazada")
	}
	for _, tool := range []string{"basis", "geometry", "spectrum", "statistics"} {
		c, st := cevCall(t, a, map[string]any{"action": "analyze", "tool": tool, "id": id, "n": 256, "q": []float64{1, 1, 1}, "dq": []float64{0.01, 0.01, 0.01}, "j": 3, "maxLag": 16})
		if c != 200 {
			t.Fatalf("%s: %v", tool, st)
		}
		if py := st["python"].(map[string]any); py["available"] == true && py["verified"] != true {
			t.Fatalf("%s: Python no coincide: %v", tool, py)
		}
	}
	c, v := cevCall(t, a, map[string]any{"action": "verify"})
	if c != 200 || v["allOpen"] != true || v["auditOK"] != true || v["nonceReuse"].(float64) != 0 {
		t.Fatalf("verify: %v", v)
	}
	if c, k := cevCall(t, a, map[string]any{"action": "keys"}); c != 200 || k["unique"] != true {
		t.Fatalf("keys: %v", k)
	}
	if c, _ := cevCall(t, a, map[string]any{"action": "report", "tool": "verify", "report": map[string]any{"ki": "00"}}); c != 400 {
		t.Fatal("informe con claves aceptado")
	}
	if c, r := cevCall(t, a, map[string]any{"action": "report", "tool": "verify", "report": map[string]any{"ok": true}}); c != 200 {
		t.Fatalf("report: %v", r)
	}
	if c, _ := cevCall(t, a, map[string]any{"action": "init", "masterValue": master}); c != 400 {
		t.Fatal("re-init con variables permitido")
	}
}

func resetSession() { cevSession.km, cevSession.fp, cevSession.how = nil, "", "" }

func TestCEVMasterCustody(t *testing.T) {
	resetSession()
	defer resetSession()
	root := t.TempDir()
	core, _ := engine.New(root)
	a := &api{core: core, token: "tk"}
	master := "Pbudlvc9nwVyGK+8NbyEViNfRwNRnZ2WQc8cBP1KXNk="
	// El maestro viene de un archivo del catálogo que luego se REGENERA (el riesgo original).
	src := "codes/catalog/symmetric/aes256.coffee"
	core.WriteFile(src, "module.exports =\n  id: \"aes256\"\n  value: \""+master+"\"\n")
	if c, st := cevCall(t, a, map[string]any{"action": "init", "masterValue": master, "codeId": "aes256", "variant": "HCV-00003", "label": "AES-256 Key", "file": src}); c != 200 {
		t.Fatalf("init: %v", st)
	}
	_, st := cevCall(t, a, map[string]any{"action": "set", "project": "p", "env": "dev", "name": "TOKEN", "value": "s3cr3t"})
	id := st["record"].(map[string]any)["id"].(string)
	cus := st["custody"].(map[string]any)["files"].([]any)
	copyRel := cus[0].(map[string]any)["path"].(string)
	if !strings.HasPrefix(copyRel, "codes/cev/master/") || cus[0].(map[string]any)["readOnly"] != true || cus[1].(map[string]any)["path"] != src {
		t.Fatalf("copia inmutable: %v", cus)
	}
	if err := core.WriteFile(copyRel, "module.exports =\n  value: \"otro\"\n"); err == nil {
		t.Fatal("la copia inmutable se pudo sobrescribir")
	}
	// Se regenera el código del catálogo: el origen cambia, la copia inmutable sigue abriendo la bóveda.
	core.WriteFile(src, "module.exports =\n  id: \"aes256\"\n  value: \"YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXoxMjM0NTY=\"\n")
	resetSession()
	_, st = cevCall(t, a, map[string]any{"action": "status"})
	files := st["custody"].(map[string]any)["files"].([]any)
	if st["locked"] != false || files[1].(map[string]any)["ok"] != false {
		t.Fatalf("tras regenerar el origen: %v", st["custody"])
	}
	// Quitar el maestro exige un kit de recuperación.
	if c, _ := cevCall(t, a, map[string]any{"action": "remove-master", "confirm": "QUITAR"}); c != 400 {
		t.Fatal("permitió quitar el maestro sin kit")
	}
	if c, _ := cevCall(t, a, map[string]any{"action": "recovery-create", "passphrase": "corta"}); c != 400 {
		t.Fatal("frase corta aceptada")
	}
	_, kit := cevCall(t, a, map[string]any{"action": "recovery-create", "passphrase": "violeta tornillo marea cometa"})
	kitRel := kit["saved"].(map[string]any)["path"].(string)
	if c, rm := cevCall(t, a, map[string]any{"action": "remove-master", "confirm": "QUITAR"}); c != 200 || len(rm["removed"].([]any)) != 1 {
		t.Fatalf("remove-master: %v", rm) // solo la copia: el origen ya no contiene este maestro
	}
	if _, err := os.Stat(filepath.Join(root, filepath.FromSlash(copyRel))); err == nil {
		t.Fatal("la copia sigue en disco")
	}
	resetSession()
	if _, st := cevCall(t, a, map[string]any{"action": "status"}); st["locked"] != true {
		t.Fatal("sin maestro ni DPAPI (Linux) debía quedar bloqueada")
	}
	if c, _ := cevCall(t, a, map[string]any{"action": "recovery-unlock", "file": kitRel, "passphrase": "violeta tornillo marea equivocada"}); c != 400 {
		t.Fatal("kit abierto con frase incorrecta")
	}
	if c, st := cevCall(t, a, map[string]any{"action": "recovery-unlock", "file": kitRel, "passphrase": "violeta tornillo marea cometa"}); c != 200 || st["locked"] != false {
		t.Fatalf("recovery-unlock: %v", st)
	}
	if _, st := cevCall(t, a, map[string]any{"action": "reveal", "id": id}); st["value"] != "s3cr3t" {
		t.Fatal("no descifra tras recuperar")
	}
	// Un código explícito incorrecto se rechaza aunque haya sesión abierta.
	if c, _ := cevCall(t, a, map[string]any{"action": "reveal", "id": id, "masterValue": "YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXoxMjM0NTY="}); c != 400 {
		t.Fatal("código incorrecto aceptado con sesión abierta")
	}
	// Verify: Rust en el servidor (wazero) y sin claves en la respuesta.
	c, v := cevCall(t, a, map[string]any{"action": "verify"})
	raw, _ := json.Marshal(v)
	if c != 200 || v["allOpen"] != true || strings.Contains(string(raw), `"ki"`) || strings.Contains(string(raw), `"ka"`) || strings.Contains(string(raw), "cross") {
		t.Fatalf("verify: %s", raw)
	}
	if r0 := v["records"].([]any)[0].(map[string]any); r0["rustOpen"] != true || r0["rustB"] != true {
		t.Fatalf("Rust en servidor: %v", r0)
	}
	// Variables de proyecto en claro → bóveda.
	core.Execute(`ocg variables set API_KEY "abc123xyz"`)
	_, pv := cevCall(t, a, map[string]any{"action": "projectvars"})
	if len(pv["vars"].([]any)) != 1 || strings.Contains(fmt.Sprint(pv), "abc123xyz") {
		t.Fatalf("projectvars: %v", pv)
	}
	if c, mg := cevCall(t, a, map[string]any{"action": "migrate", "name": "API_KEY", "project": "p", "env": "dev"}); c != 200 || len(core.ProjectVars()) != 0 {
		t.Fatalf("migrate: %v", mg)
	}
	plain, _ := os.ReadFile(filepath.Join(root, ".ocg-variables.json"))
	store, _ := os.ReadFile(filepath.Join(root, "cev", "store.json"))
	if strings.Contains(string(plain), "abc123xyz") || strings.Contains(string(store), "abc123xyz") {
		t.Fatal("el valor migrado sigue en claro")
	}
	if c, _ := cevCall(t, a, map[string]any{"action": "lock"}); c != 200 || cevSession.km != nil {
		t.Fatal("lock")
	}
}
