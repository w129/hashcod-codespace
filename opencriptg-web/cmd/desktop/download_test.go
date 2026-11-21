package main

import (
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"opencriptg.local/desktop/internal/engine"
)

func TestVaultFileOnlyInsideVault(t *testing.T) {
	root := t.TempDir()
	core, err := engine.New(root)
	if err != nil {
		t.Fatal(err)
	}
	a := &api{core: core}
	_ = os.WriteFile(filepath.Join(root, ".ocg-output.json"), []byte("{}"), 0600)
	_ = os.MkdirAll(filepath.Join(root, "vault", "encrypted"), 0700)
	_ = os.WriteFile(filepath.Join(root, "vault", "encrypted", "a.ocge"), []byte("x"), 0600)
	_ = os.MkdirAll(filepath.Join(root, "codes"), 0700)
	_ = os.WriteFile(filepath.Join(root, "codes", "k.coffee"), []byte("x"), 0600)
	for _, bad := range []string{"vault/../.ocg-output.json", `vault\..\.ocg-output.json`, "vault/../codes/k.coffee", "../x", "/etc/passwd", "vault/encrypted", "codes/k.coffee", "", "vault/encrypted/../../codes/k.coffee"} {
		if p, err := a.vaultFile(bad); err == nil {
			t.Fatalf("permitió %q → %q", bad, p)
		}
	}
	if p, err := a.vaultFile("vault/encrypted/a.ocge"); err != nil || filepath.Base(p) != "a.ocge" {
		t.Fatalf("archivo válido rechazado: %v", err)
	}
}

func TestExportToDownloads(t *testing.T) {
	root, dl := t.TempDir(), t.TempDir()
	t.Setenv("OCG_DOWNLOADS_DIR", dl)
	core, _ := engine.New(root)
	a := &api{core: core, token: "tk"}
	rel, _, err := core.SaveVault("encrypted", "Practica_13.3.12_WPA2_Enterprise_Resuelta.pdf.ocge", []byte("cifrado"))
	if err != nil {
		t.Fatal(err)
	}
	h := a.serve()
	call := func(body string) (int, string) {
		req := httptest.NewRequest("POST", "http://127.0.0.1:1/api/export", strings.NewReader(body))
		req.Host = "127.0.0.1:1"
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-OpencriptG-Token", "tk")
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, req)
		return rr.Code, rr.Body.String()
	}
	for i, want := range []string{"Practica_13.3.12_WPA2_Enterprise_Resuelta.pdf.ocge", "Practica_13.3.12_WPA2_Enterprise_Resuelta.pdf_2.ocge"} {
		code, body := call(`{"path":"` + rel + `","name":"Practica_13.3.12_WPA2_Enterprise_Resuelta.pdf.ocge","mode":"downloads"}`)
		if code != 200 || !strings.Contains(body, want) {
			t.Fatalf("copia %d: %d %s", i, code, body)
		}
		if b, _ := os.ReadFile(filepath.Join(dl, want)); string(b) != "cifrado" {
			t.Fatalf("contenido incorrecto en %s: %q (%s)", want, b, body)
		}
	}
	if code, _ := call(`{"path":"vault/../.ocg-output.json","name":"x","mode":"downloads"}`); code != 404 {
		t.Fatalf("exportó fuera de la bóveda: %d", code)
	}
	if code, _ := call(`{"path":"` + rel + `","name":"x","mode":"rm -rf"}`); code != 400 {
		t.Fatalf("modo inválido aceptado: %d", code)
	}
}
