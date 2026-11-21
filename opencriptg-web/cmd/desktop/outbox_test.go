package main

import (
	"os"
	"path/filepath"
	"testing"

	"opencriptg.local/desktop/internal/engine"
)

// Solo se puede enviar al buzón lo que está en carpetas de resultados: nunca claves, nada fuera del espacio de trabajo ni enlaces.
func TestOutboxOnlyResultFolders(t *testing.T) {
	root := t.TempDir()
	core, err := engine.New(root)
	if err != nil {
		t.Fatal(err)
	}
	a := &api{core: core, token: "tk"}
	write := func(rel, body string) {
		p := filepath.Join(root, filepath.FromSlash(rel))
		_ = os.MkdirAll(filepath.Dir(p), 0o700)
		if err := os.WriteFile(p, []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write("codes/cipherline/obra.svg", "<svg/>")
	write("codes/labels/HC-1.pdf", "%PDF")
	write("codes/aes256.coffee", "code")
	write("codes/keys/secreto.key", "k")
	write(".ocg-keys/access.json", "{}")
	write("codes/cipherline/.oculto", "x")
	outside := filepath.Join(t.TempDir(), "fuera.txt")
	_ = os.WriteFile(outside, []byte("fuera"), 0o600)
	_ = os.Symlink(outside, filepath.Join(root, "codes", "cipherline", "enlace.svg"))

	for _, ok := range []string{"codes/cipherline/obra.svg", "codes/labels/HC-1.pdf", "codes/aes256.coffee"} {
		if _, err := a.outboxResolve(ok); err != nil {
			t.Errorf("%s debería poder enviarse: %v", ok, err)
		}
	}
	for _, bad := range []string{"codes/keys/secreto.key", ".ocg-keys/access.json", "codes/cipherline/.oculto", "codes/cipherline/enlace.svg",
		"codes/cipherline/../../.ocg-keys/access.json", "../fuera.txt", outside, "codes/cipherline", "@descargas/x", "@descargas/../.ocg-keys/access.json", ""} {
		if _, err := a.outboxResolve(bad); err == nil {
			t.Errorf("%q NO debería poder enviarse", bad)
		}
	}
	list := a.outboxList()
	names := map[string]string{}
	for _, it := range list {
		names[it.Path] = it.Tool
	}
	if names["codes/cipherline/obra.svg"] != "CipherLine" || names["codes/labels/HC-1.pdf"] != "Etiquetas" || names["codes/aes256.coffee"] != "Consola · códigos" {
		t.Errorf("lista incompleta o herramienta mal asignada: %v", names)
	}
	for _, bad := range []string{"codes/keys/secreto.key", ".ocg-keys/access.json", "codes/cipherline/.oculto", "codes/cipherline/enlace.svg"} {
		if _, found := names[bad]; found {
			t.Errorf("%s no debería aparecer en la lista", bad)
		}
	}
}
