package main

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/crypto/argon2"

	"opencriptg.local/desktop/internal/engine"
)

// -exec: un comando ocg sin abrir la app (scripts y agentes). Exige el code de acceso del usuario: no se salta el candado.
func TestExecRequiresTheUserAccessCode(t *testing.T) {
	root := t.TempDir()
	core, _ := engine.New(root)
	run := func(cmd, access string, stdin string) (int, string, string) {
		var out, errb bytes.Buffer
		code := runExec(core, cmd, access, strings.NewReader(stdin), &out, &errb)
		return code, out.String(), errb.String()
	}
	// la ayuda no necesita acceso: así un agente descubre los comandos
	if c, out, _ := run("ocg gen --help", "", ""); c != 0 || !strings.Contains(out, "Ejemplos:") {
		t.Fatalf("ayuda sin acceso: %d %q", c, out)
	}
	// sin code de usuario creado todavía (solo el archivo inicial), -exec no abre nada
	if c, _, e := run("ocg hash sha256 abc", "", ""); c != 2 || !strings.Contains(e, "-access") {
		t.Fatalf("sin -access: %d %q", c, e)
	}
	if c, _, e := run("ocg hash sha256 abc", "-", testBoot); c != 2 || !strings.Contains(e, "code de acceso") {
		t.Fatalf("con el archivo inicial y sin code creado: %d %q", c, e)
	}
	// code de usuario
	value := "dXN1YXJpby1jb2RlLWRlLXBydWViYS0wMDAwMDAwMDA="
	salt := make([]byte, 16)
	_, _ = rand.Read(salt)
	rec, _ := json.Marshal(accessRecord{V: 1, KDF: "argon2id", Salt: hex.EncodeToString(salt), Hash: hex.EncodeToString(argon2.IDKey([]byte(userCanon(value)), salt, argonTime, argonMemKiB, argonThr, 32))})
	_ = os.MkdirAll(filepath.Join(root, ".ocg-keys"), 0700)
	_ = os.WriteFile(filepath.Join(root, filepath.FromSlash(lockFile)), rec, 0600)
	file := filepath.Join(t.TempDir(), "acceso.coffee")
	_ = os.WriteFile(file, []byte("module.exports =\n  value: \""+value+"\"\n"), 0600)

	if c, _, e := run("ocg hash sha256 abc", "-", "module.exports =\n  value: \"otro\"\n"); c != 2 || !strings.Contains(e, "no válido") {
		t.Fatalf("code equivocado: %d %q", c, e)
	}
	if c, out, _ := run("ocg hash sha256 abc", file, ""); c != 0 || strings.TrimSpace(out) != "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" {
		t.Fatalf("con el archivo de acceso: %d %q", c, out)
	}
	if c, out, _ := run("ocg gen sha256 demo --json", "-", "  value: \""+value+"\"\n"); c != 0 || !strings.Contains(out, `"path":"codes/hash/demo.coffee"`) {
		t.Fatalf("acceso por la entrada estándar + --json: %d %q", c, out)
	}
	if c, _, e := run("ocg gen", file, ""); c != 1 || !strings.Contains(e, "Ejemplo:") {
		t.Fatalf("un comando que falla sale con 1 y el error va a stderr: %d %q", c, e)
	}
	if c, out, _ := run("ocg gen --json", file, ""); c != 1 || !strings.HasPrefix(out, "{") {
		t.Fatalf("con --json el error también es JSON por stdout: %d %q", c, out)
	}
}
