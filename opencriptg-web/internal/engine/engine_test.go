package engine

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func newTestEngine(t *testing.T) *Engine {
	t.Helper()
	e, err := New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return e
}
func TestHashKnownVector(t *testing.T) {
	e := newTestEngine(t)
	r := e.Execute(`ocg hash sha256 "abc"`)
	want := "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
	if !r.OK || r.Output != want {
		t.Fatalf("got %#v", r)
	}
}
func TestGenerateCoffeeScriptAndRun(t *testing.T) {
	e := newTestEngine(t)
	r := e.Execute("ocg gen sha512 demo")
	if !r.OK || !r.Changed || r.Path != "codes/hash/demo.coffee" {
		t.Fatalf("gen=%+v", r)
	}
	content, err := e.ReadFile(r.Path)
	if err != nil || !strings.Contains(content, "crypto.createHash('sha512')") {
		t.Fatalf("not CoffeeScript: %s %v", content, err)
	}
	r = e.Execute("ocg run codes/hash/demo.coffee")
	if !r.OK || !strings.Contains(r.Output, "SHA-512") {
		t.Fatalf("run=%+v", r)
	}
	if e.Execute("ocg gen sha512 demo").OK {
		t.Fatal("overwrote existing file")
	}
}
func TestSigningAndTamperDetection(t *testing.T) {
	e := newTestEngine(t)
	if !e.Execute("ocg gen sha256 demo").OK {
		t.Fatal("gen")
	}
	if !e.Execute("ocg keygen ed25519").OK {
		t.Fatal("keygen")
	}
	p := "codes/hash/demo.coffee"
	if !e.Execute("ocg sign " + p).OK {
		t.Fatal("sign")
	}
	if !e.Execute("ocg verify-signature " + p).OK {
		t.Fatal("verify")
	}
	if !e.Execute("ocg seal " + p).OK {
		t.Fatal("seal")
	}
	if !e.Execute("ocg verify " + p).OK {
		t.Fatal("hash verify")
	}
	f, err := e.securePath(p)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(f, []byte("malicious content"), 0600); err != nil {
		t.Fatal(err)
	}
	if e.Execute("ocg verify-signature " + p).OK {
		t.Fatal("tampering passed signature verification")
	}
	if e.Execute("ocg verify " + p).OK {
		t.Fatal("tampering passed digest verification")
	}
}
func TestFileAndPathHardening(t *testing.T) {
	e := newTestEngine(t)
	if _, err := e.ReadFile("../../etc/passwd"); err == nil {
		t.Fatal("path traversal")
	}
	if err := e.WriteFile("../../outside.coffee", "bad"); err == nil {
		t.Fatal("write path traversal")
	}
	if err := e.WriteFile("codes/run.exe", "bad"); err == nil {
		t.Fatal("unexpected executable")
	}
	target := t.TempDir()
	if err := os.Symlink(target, filepath.Join(e.Root, "codes", "escape")); err == nil {
		if err := e.WriteFile("codes/escape/out.coffee", "bad"); err == nil {
			t.Fatal("symlink escape")
		}
	}
	if e.Execute("rm -rf .").OK {
		t.Fatal("arbitrary shell execution")
	}
}
func TestVariablesPersisted(t *testing.T) {
	e := newTestEngine(t)
	r := e.Execute(`ocg variables set TEST "hello world"`)
	if !r.OK {
		t.Fatal(r)
	}
	e2, err := New(e.Root)
	if err != nil {
		t.Fatal(err)
	}
	r = e2.Execute("ocg variables get TEST")
	if !r.OK || r.Output != "hello world" {
		t.Fatalf("not persisted: %+v", r)
	}
}
func TestPendingNotClaimedAsReady(t *testing.T) {
	e := newTestEngine(t)
	if e.Execute("ocg gen ascon broken").OK {
		t.Fatal("unimplemented crypto marked supported")
	}
	if !e.Execute("ocg test").OK {
		t.Fatal("selftest failed")
	}
}

func TestAllReadyPresetsAndCommands(t *testing.T) {
	e := newTestEngine(t)
	for _, name := range []string{"sha256", "sha512", "hmac-sha256", "aes256-gcm", "ed25519", "uuidv4", "token"} {
		r := e.Execute("ocg gen " + name + " example_" + strings.ReplaceAll(name, "-", "_"))
		if !r.OK {
			t.Fatalf("%s generate: %+v", name, r)
		}
		if !strings.Contains(r.Path, ".coffee") {
			t.Fatalf("not coffee path %s", r.Path)
		}
		r = e.Execute("ocg run " + r.Path)
		if !r.OK {
			t.Fatalf("%s run: %+v", name, r)
		}
	}
	for _, cmd := range []string{"version", "status", "ocg status", "ocg catalog", "ocg catalog sha", "ocg list", "ocg hash sha512 abc", "ocg token 32", "ocg uuid", "ocg count codes/hash/example_sha256.coffee", "ocg variables list", "ocg variables set HELLO world", "ocg variables get HELLO", "ocg test", "clear", "cls"} {
		r := e.Execute(cmd)
		if !r.OK {
			t.Fatalf("%s: %+v", cmd, r)
		}
	}
}
func TestBadInputsAndPrivateKeyProtection(t *testing.T) {
	e := newTestEngine(t)
	bad := []string{"ocg gen", "ocg gen doesn't-exist name", "ocg gen aes256-gcm invalid%name", "ocg token 0", "ocg token 5000", "ocg hash md5 text", "ocg hash sha256", "ocg open", "ocg open codes/not-exist.coffee", "ocg run", "ocg run codes/not-exist.coffee", "ocg sign", "ocg verify", "ocg verify-signature", "ocg count", "ocg variables", "ocg variables get", "ocg variables set 123 INVALID", "ocg help " + strings.Repeat("x", 9000), "ocg unknown", `ocg hash sha256 "unclosed`}
	for _, command := range bad {
		r := e.Execute(command)
		if r.OK {
			t.Errorf("should reject: %q %+v", command, r)
		}
	}
	if !e.Execute("ocg keygen ed25519").OK {
		t.Fatal("initial keygen")
	}
	if e.Execute("ocg keygen ed25519").OK {
		t.Fatal("private key overwritten")
	}
	if _, err := e.ReadFile(".ocg-keys/ed25519-private.key"); err == nil {
		t.Fatal("private key readable through API")
	}
}
func TestKotlinJVMBranchWhenAvailable(t *testing.T) {
	e := newTestEngine(t)
	jar := "../../runtime/opencriptg-kotlin-core.jar"
	if _, err := os.Stat(jar); err != nil {
		t.Skip("no kotlin jar")
	}
	e.KotlinJar = jar
	for _, cmd := range []string{"ocg hash sha256 abc", "ocg hash sha512 abc", "ocg token 16", "ocg uuid", "ocg test", "status"} {
		r := e.Execute(cmd)
		if !r.OK {
			t.Fatalf("kotlin failed: %s: %+v", cmd, r)
		}
	}
}
