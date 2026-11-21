package engine

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCrInCreatesFolderAndExportsCodes(t *testing.T) {
	e, err := New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	out := filepath.Join(t.TempDir(), "Mis Codes", "OpencriptG")
	r := e.Execute("cr in (" + out + ")")
	if !r.OK || !strings.Contains(r.Output, "creada") {
		t.Fatalf("cr in: %+v", r)
	}
	if st, err := os.Stat(out); err != nil || !st.IsDir() {
		t.Fatal("la carpeta no se creó")
	}
	// ocg gen se copia a la carpeta
	r = e.Execute("ocg gen sha256 primero")
	if !r.OK || !strings.Contains(r.Output, filepath.Join(out, "primero.coffee")) {
		t.Fatalf("gen: %+v", r)
	}
	// código del catálogo: dos generaciones con el mismo id no se sobrescriben
	a, err := e.SaveCode("codes/catalog/symmetric/aes128.coffee", "value: \"A\"", true)
	if err != nil || a != filepath.Join(out, "aes128.coffee") {
		t.Fatalf("export 1: %q %v", a, err)
	}
	b, err := e.SaveCode("codes/catalog/symmetric/aes128.coffee", "value: \"B\"", true)
	if err != nil || b != filepath.Join(out, "aes128_2.coffee") {
		t.Fatalf("export 2: %q %v", b, err)
	}
	// guardar desde el editor actualiza la última copia, no crea otra
	c, err := e.SaveCode("codes/catalog/symmetric/aes128.coffee", "value: \"B2\"", false)
	if err != nil || c != b {
		t.Fatalf("editor save: %q %v", c, err)
	}
	if got, _ := os.ReadFile(b); string(got) != "value: \"B2\"" {
		t.Fatalf("contenido: %q", got)
	}
	// la ruta se recuerda al reiniciar
	e2, _ := New(e.Root)
	if e2.OutDir != out {
		t.Fatalf("no persistió: %q", e2.OutDir)
	}
	if r = e2.Execute("cr in"); !strings.Contains(r.Output, out) {
		t.Fatalf("estado: %+v", r)
	}
	if r = e2.Execute("cr off"); !r.OK || e2.OutDir != "" {
		t.Fatalf("off: %+v", r)
	}
	if x, _ := e2.SaveCode("codes/x/y.coffee", "1", true); x != "" {
		t.Fatal("exportó con la salida desactivada")
	}
}

func TestCrInRejectsBadInput(t *testing.T) {
	e, _ := New(t.TempDir())
	if r := e.Execute("cr in ()"); r.OK && strings.Contains(r.Output, "creada") {
		t.Fatal("aceptó ruta vacía")
	}
	f := filepath.Join(t.TempDir(), "archivo.txt")
	_ = os.WriteFile(f, []byte("x"), 0600)
	if r := e.Execute("cr in (" + f + ")"); r.OK {
		t.Fatal("aceptó un archivo como carpeta")
	}
	if r := e.Execute("cr banana"); r.OK {
		t.Fatal("aceptó subcomando desconocido")
	}
	os.Setenv("OCG_TEST_DIR", t.TempDir())
	if r := e.Execute("cr in (%OCG_TEST_DIR%/sub)"); !r.OK {
		t.Fatalf("no expandió %%VAR%%: %+v", r)
	}
}

func TestSaveVault(t *testing.T) {
	e, _ := New(t.TempDir())
	out := filepath.Join(t.TempDir(), "salida")
	e.Execute("cr in (" + out + ")")
	p1, x1, err := e.SaveVault("encrypted", "informe final.pdf.ocge", []byte{1, 2, 3})
	if err != nil || p1 != "vault/encrypted/informe final.pdf.ocge" || x1 != filepath.Join(out, "informe final.pdf.ocge") {
		t.Fatalf("%q %q %v", p1, x1, err)
	}
	p2, x2, _ := e.SaveVault("encrypted", "informe final.pdf.ocge", []byte{4})
	if p2 != "vault/encrypted/informe final.pdf_2.ocge" || !strings.HasSuffix(x2, "informe final.pdf_2.ocge") {
		t.Fatalf("no evitó sobrescribir: %q %q", p2, x2)
	}
	if p, _, _ := e.SaveVault("encrypted", "../../evil.txt", []byte{1}); !strings.HasPrefix(p, "vault/encrypted/") || strings.Contains(strings.TrimPrefix(p, "vault/encrypted/"), "/") {
		t.Fatalf("escapó de la bóveda: %q", p)
	}
	if _, _, err := e.SaveVault("../x", "a", []byte{1}); err == nil {
		t.Fatal("aceptó carpeta arbitraria")
	}
	if _, _, err := e.SaveVault("blank", "a", make([]byte, MaxVaultBytes+1)); err == nil {
		t.Fatal("aceptó más de 64 MiB")
	}
}
