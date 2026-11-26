package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"golang.org/x/crypto/argon2"

	"opencriptg.local/desktop/internal/engine"
)

func lockReq(t *testing.T, a *api, method, p string, body any) (int, map[string]any) {
	t.Helper()
	var rd *strings.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = strings.NewReader(string(b))
	} else {
		rd = strings.NewReader("")
	}
	req := httptest.NewRequest(method, "http://127.0.0.1:1"+p, rd)
	req.Host = "127.0.0.1:1"
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-OpencriptG-Token", "tk")
	rr := httptest.NewRecorder()
	a.serve().ServeHTTP(rr, req)
	var out map[string]any
	_ = json.Unmarshal(rr.Body.Bytes(), &out)
	return rr.Code, out
}

const testBoot = "module.exports =\n  value: \"dGVzdC12YWx1ZS1ub3QtcmVhbC0wMDAwMDAwMDAwMDA=\"\n  derivativeValue: \"ZGVyaXY=\"\n  exprHash: \"abc123\"\n"

func TestLockFlow(t *testing.T) {
	root := t.TempDir()
	dl := t.TempDir() // si otra prueba ya fijó Descargas, se usa aquella
	t.Setenv("OCG_DOWNLOADS_DIR", dl)
	core, _ := engine.New(root)
	g := newLockGate(root)
	salt := make([]byte, 16)
	_, _ = rand.Read(salt)
	g.saltHex, g.hashHex = hex.EncodeToString(salt), hex.EncodeToString(argon2.IDKey([]byte(bootCanon(testBoot)), salt, argonTime, argonMemKiB, argonThr, 32))
	a := &api{core: core, token: "tk", lock: g}
	for _, p := range []string{"/api/files", "/api/health", "/api//files", "/api/eoc", "/API/files"} {
		if c, _ := lockReq(t, a, "GET", p, nil); c != 423 && c != 301 && c != 404 {
			t.Fatalf("%s accesible bloqueado: %d", p, c)
		}
	}
	if c, _ := lockReq(t, a, "GET", "/api/files", nil); c != 423 {
		t.Fatal("API sin bloqueo")
	}
	if _, st := lockReq(t, a, "GET", "/api/lock/status", nil); st["stage"] != "locked" {
		t.Fatalf("estado %v", st)
	}
	if c, _ := lockReq(t, a, "POST", "/api/lock/unlock", map[string]string{"text": strings.Replace(testBoot, "abc123", "abc124", 1)}); c != 401 {
		t.Fatal("archivo alterado aceptado")
	}
	if _, r := lockReq(t, a, "POST", "/api/lock/unlock", map[string]string{"text": testBoot}); !strings.Contains(r["error"].(string), "espera") {
		t.Fatalf("sin espera tras fallo: %v", r)
	}
	g.until = time.Time{}
	if c, r := lockReq(t, a, "POST", "/api/lock/create", map[string]string{"value": "x", "mode": "downloads"}); c != 403 {
		t.Fatalf("crear sin autorización: %d %v", c, r)
	}
	if c, r := lockReq(t, a, "POST", "/api/lock/unlock", map[string]string{"text": strings.ReplaceAll(testBoot, "\n", "\r\n")}); c != 200 || r["stage"] != "create" {
		t.Fatalf("acceso inicial (CRLF): %d %v", c, r)
	}
	if c, _ := lockReq(t, a, "GET", "/api/files", nil); c != 423 {
		t.Fatal("abierto antes de crear el code")
	}
	if c, _ := lockReq(t, a, "POST", "/api/lock/create", map[string]string{"value": "abcd", "mode": "downloads"}); c != 400 {
		t.Fatal("code débil aceptado")
	}
	code := "Pbudlvc9nwVyGK+8NbyEViNfRwNRnZ2WQc8cBP1KXNk="
	c, r := lockReq(t, a, "POST", "/api/lock/create", map[string]string{"value": code, "codeId": "aes256", "label": "AES-256 Key", "mode": "downloads"})
	if c != 200 || r["saved"] == nil {
		t.Fatalf("crear: %d %v", c, r)
	}
	saved, _ := os.ReadFile(r["saved"].(string))
	if !strings.Contains(string(saved), code) { // downloadsDir se fija una vez por proceso
		t.Fatal("archivo de acceso incorrecto")
	}
	rec, _ := os.ReadFile(filepath.Join(root, ".ocg-keys", "access.json"))
	if strings.Contains(string(rec), code) {
		t.Fatal("el code quedó en claro en access.json")
	}
	if c, _ := lockReq(t, a, "GET", "/api/files", nil); c != 200 {
		t.Fatal("no se abrió tras crear el code")
	}
	if c, r := lockReq(t, a, "POST", "/api/history", map[string]any{"action": "add", "items": []map[string]string{{"tool": "t", "value": "valor-del-historial"}}}); c != 200 {
		t.Fatalf("historial con el code: %d %v", c, r)
	}
	if c, _ := lockReq(t, a, "POST", "/api/save", map[string]string{"path": ".ocg-keys/access.json", "text": "{}"}); c == 200 {
		t.Fatal("se pudo sobrescribir access.json")
	}
	// Reinicio: el archivo inicial ya no vale; el code del usuario sí.
	g2 := newLockGate(root)
	g2.saltHex, g2.hashHex = g.saltHex, g.hashHex
	a2 := &api{core: core, token: "tk", lock: g2}
	if c, _ := lockReq(t, a2, "POST", "/api/lock/unlock", map[string]string{"text": testBoot}); c != 401 {
		t.Fatal("el acceso inicial sigue valiendo")
	}
	g2.until = time.Time{}
	if c, r := lockReq(t, a2, "POST", "/api/lock/unlock", map[string]string{"text": string(saved)}); c != 200 || r["stage"] != "open" {
		t.Fatalf("code de usuario: %d %v", c, r)
	}
	// La clave de datos se vuelve a derivar del code: el historial cifrado sigue legible tras reiniciar.
	if _, r := lockReq(t, a2, "POST", "/api/history", map[string]any{"action": "list"}); len(r["items"].([]any)) != 1 {
		t.Fatalf("historial tras reiniciar: %v", r)
	}
}

func TestEmbeddedBootVerifier(t *testing.T) { // con OCG_BOOT_FILE apuntando al archivo de acceso inicial real
	p := os.Getenv("OCG_BOOT_FILE")
	if p == "" {
		t.Skip()
	}
	b, _ := os.ReadFile(p)
	if !kdfMatch(bootCanon(string(b)), bootSaltHex, bootHashHex) {
		t.Fatal("la huella embebida no coincide con el archivo")
	}
}

// Intentos en paralelo: la espera entre fallos tiene que valer también para ellos. Antes, todos pasaban la comprobación de la
// espera a la vez y cada uno calculaba su Argon2id (64 MiB): fuerza bruta sin freno y memoria del servidor agotable.
func TestLockConcurrentAttemptsAreThrottled(t *testing.T) {
	g := newLockGate(t.TempDir())
	salt := make([]byte, 16)
	_, _ = rand.Read(salt)
	g.saltHex, g.hashHex = hex.EncodeToString(salt), hex.EncodeToString(argon2.IDKey([]byte(bootCanon(testBoot)), salt, argonTime, argonMemKiB, argonThr, 32))
	wrong := strings.Replace(testBoot, "dGVzdC12", "eGVzdC12", 1)
	const n = 8
	errs := make(chan error, n)
	start := make(chan struct{})
	for i := 0; i < n; i++ {
		go func() { <-start; _, err := g.unlock(wrong); errs <- err }()
	}
	close(start)
	invalid := 0
	for i := 0; i < n; i++ {
		if err := <-errs; err != nil && strings.Contains(err.Error(), "no válido") {
			invalid++
		}
	}
	if invalid != 1 {
		t.Fatalf("%d de %d intentos simultáneos llegaron a comprobar el code (debe ser 1: los demás esperan)", invalid, n)
	}
}
