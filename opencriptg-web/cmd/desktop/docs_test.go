package main

import (
	"bytes"
	"encoding/base64"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"opencriptg.local/desktop/internal/store"
)

func TestDocsMarkdown(t *testing.T) {
	a, root := newTestAPI(t)
	db, err := store.Open(filepath.Join(root, ".ocg-keys", "ocg-data.db"), a.dataKey)
	if err != nil {
		t.Fatal(err)
	}
	a.db = db
	defer db.Close()
	b64 := func(s string) string { return base64.StdEncoding.EncodeToString([]byte(s)) }
	html := `<html><head><title>Informe</title></head><body><h1>Informe anual</h1><p>La empresa <b>creció</b> un 20 % durante el año gracias a la nueva plataforma de cifrado local que protege los documentos de los clientes.</p><ul><li>Uno</li><li>Dos</li></ul><table><tr><th>Mes</th><th>Ventas</th></tr><tr><td>Enero</td><td>10</td></tr></table></body></html>`
	c, r := call(t, a, "/api/docs", map[string]any{"action": "convert", "name": "informe.html", "data": b64(html)})
	if c != 200 {
		t.Fatalf("convert: %d %v", c, r)
	}
	md := r["doc"].(map[string]any)["markdown"].(string)
	for _, want := range []string{"# Informe anual", "**creció**", "- Uno", "| Mes | Ventas |"} {
		if !strings.Contains(md, want) {
			t.Fatalf("falta %q en:\n%s", want, md)
		}
	}
	if len(r["matches"].([]any)) != 0 {
		t.Fatal("el primero no debe coincidir con nada")
	}
	// el mismo texto en Markdown: «Mismo texto»
	c, r = call(t, a, "/api/docs", map[string]any{"action": "convert", "name": "informe.md", "data": b64(md)})
	m := r["matches"].([]any)
	if c != 200 || len(m) != 1 || m[0].(map[string]any)["verdict"] != "sametext" {
		t.Fatalf("mismo texto: %v", r["matches"])
	}
	// el mismo archivo otra vez: «Archivo idéntico»
	_, r = call(t, a, "/api/docs", map[string]any{"action": "convert", "name": "copia.html", "data": b64(html)})
	if v := r["matches"].([]any)[0].(map[string]any)["verdict"]; v != "identical" {
		t.Fatalf("idéntico: %v", v)
	}
	// con erratas
	typo := strings.NewReplacer("creció", "crecio", "cifrado", "sifrado", "clientes", "clientez").Replace(md)
	_, r = call(t, a, "/api/docs", map[string]any{"action": "convert", "name": "erratas.md", "data": b64(typo)})
	best := r["matches"].([]any)[0].(map[string]any)
	t.Logf("erratas → %s (A∈B %.2f, letras %.2f)", best["label"], best["aInB"], best["chars"])
	if best["verdict"] == "" || best["verdict"] == "sametext" {
		t.Fatalf("erratas: %v", best)
	}
	// texto distinto: sin coincidencias
	_, r = call(t, a, "/api/docs", map[string]any{"action": "convert", "name": "otro.txt", "data": b64("Receta de arroz con pollo: sofríe la cebolla, añade el pollo troceado, el arroz y el caldo, y cocina veinte minutos a fuego medio.")})
	if len(r["matches"].([]any)) != 0 {
		t.Fatalf("texto distinto con coincidencias: %v", r["matches"])
	}
	// CSV
	_, r = call(t, a, "/api/docs", map[string]any{"action": "convert", "name": "datos.csv", "data": b64("a;b\n1;2\n")})
	if !strings.Contains(r["doc"].(map[string]any)["markdown"].(string), "| a | b |") {
		t.Fatal("csv")
	}
	// lista, búsqueda, comparación, exportación y borrado
	_, r = call(t, a, "/api/docs", map[string]any{"action": "list"})
	if r["total"].(float64) != 6 {
		t.Fatalf("list: %v", r["total"])
	}
	_, r = call(t, a, "/api/docs", map[string]any{"action": "list", "q": "arroz"})
	if len(r["items"].([]any)) != 1 {
		t.Fatal("búsqueda")
	}
	c, r = call(t, a, "/api/docs", map[string]any{"action": "compare", "a": 1, "b": 4})
	if c != 200 || len(r["passages"].([]any)) == 0 {
		t.Fatalf("compare: %v", r)
	}
	if c, r := call(t, a, "/api/docs", map[string]any{"action": "save", "id": 1}); c != 200 {
		t.Fatalf("save: %v", r)
	}
	if b, _ := os.ReadFile(filepath.Join(root, "codes", "markdown", "informe.md")); !bytes.Contains(b, []byte("# Informe anual")) {
		t.Fatal("archivo .md")
	}
	if c, _ := call(t, a, "/api/docs", map[string]any{"action": "delete", "id": 6}); c != 200 {
		t.Fatal("delete")
	}
	_, r = call(t, a, "/api/docs", map[string]any{"action": "list"})
	if r["total"].(float64) != 5 {
		t.Fatalf("tras borrar: %v", r["total"])
	}
	// todo cifrado en disco
	db.Flush()
	raw, _ := os.ReadFile(filepath.Join(root, ".ocg-keys", "ocg-data.db"))
	wal, _ := os.ReadFile(filepath.Join(root, ".ocg-keys", "ocg-data.db-wal"))
	if bytes.Contains(append(raw, wal...), []byte("Informe anual")) {
		t.Fatal("documento en claro en la base")
	}
}
