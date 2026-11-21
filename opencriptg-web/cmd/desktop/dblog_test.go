package main

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
	"time"

	"opencriptg.local/desktop/internal/store"
)

func TestInternalDB(t *testing.T) {
	a, root := newTestAPI(t)
	// historial previo a la base: debe migrarse
	old := "VIEJO-CODIGO-MIGRADO-55"
	if c, _ := call(t, a, "/api/history", map[string]any{"action": "add", "items": []map[string]any{{"tool": "Lotes", "label": "AES", "value": old}}}); c != 200 {
		t.Fatal("history")
	}
	db, err := store.Open(filepath.Join(root, ".ocg-keys", "ocg-data.db"), a.dataKey)
	if err != nil {
		t.Fatal(err)
	}
	a.db = db
	db.OnKey(a.dbMigrate)
	secret := "SECRETO-NUEVO-77Q"
	call(t, a, "/api/history", map[string]any{"action": "add", "items": []map[string]any{{"tool": "Lotes", "label": "Token", "value": secret}}})
	pk := "PK7S28DE4XJ1EYAD18NQ"
	c, r := call(t, a, "/api/label", map[string]any{"action": "save", "label": map[string]any{"tracking": "830164552019473826519047", "trackingType": "pwd_numeric", "privateKey": pk, "keyType": "random_b32c",
		"dni": "402-1234567-8", "fileSize": "2 MB", "route": "NIST", "city": "Dilithium-5", "category": "Maximum", "pcs": "10/10", "qty": "256", "gw": "GC 9", "st": "DIL5"}, "assetCode": "ASSET-CODE-SECRET-1"})
	if c != 200 {
		t.Fatalf("label save: %d %v", c, r)
	}
	call(t, a, "/api/label", map[string]any{"action": "preview", "label": map[string]any{"tracking": "1234", "privateKey": "ABCD"}})
	call(t, a, "/api/cev", map[string]any{"action": "recovery", "passphrase": "frase-de-recuperacion-xyz"})
	if c, _ := call(t, a, "/api/db", map[string]any{"action": "list"}); c != 404 && c != 405 {
		t.Fatalf("la base no debe tener ruta en la API (%d)", c)
	}
	time.Sleep(200 * time.Millisecond)
	db.Flush()
	st := db.Stats()
	t.Logf("stats %v", st)
	if st["events"] < 5 || st["codes"] < 5 || st["labels"] != 1 || st["files"] < 3 {
		t.Fatalf("faltan registros: %v", st)
	}
	if n, err := db.VerifyChain(); err != nil || n != st["events"] {
		t.Fatalf("cadena %d %v", n, err)
	}
	// la vista previa guarda solo la huella de su respuesta
	var id int64
	db.SQL().QueryRow(`SELECT id FROM events WHERE action='preview'`).Scan(&id)
	pl, err := db.EventPayload(id)
	if err != nil || pl["res"] != nil || pl["note"].(map[string]any)["responseSHA256"] == nil {
		t.Fatalf("preview: %v %v", pl, err)
	}
	// la frase de recuperación se redacta
	db.SQL().QueryRow(`SELECT id FROM events WHERE path='/api/cev'`).Scan(&id)
	pl, _ = db.EventPayload(id)
	if req := pl["req"].(map[string]any); req["passphrase"] != "[redactado]" {
		t.Fatalf("passphrase sin redactar: %v", req)
	}
	// buscador: la private key aparece como código, etiqueta, operación y dentro de archivos
	c, r = call(t, a, "/api/dbsearch", map[string]any{"action": "search", "q": pk})
	if c != 200 {
		t.Fatalf("search: %d %v", c, r)
	}
	kinds := r["kinds"].(map[string]any)
	for _, k := range []string{"code", "label", "event", "file"} {
		if kinds[k] == nil {
			t.Fatalf("la búsqueda no encontró %s: %v", k, kinds)
		}
	}
	for _, it := range r["items"].([]any) {
		m := it.(map[string]any)
		c, d := call(t, a, "/api/dbsearch", map[string]any{"action": "get", "kind": m["kind"], "id": m["id"]})
		if c != 200 {
			t.Fatalf("get %v: %d %v", m, c, d)
		}
		if m["kind"] == "label" && (d["valid"] != true || d["preview"] == nil) {
			t.Fatalf("detalle de etiqueta: %v", d["valid"])
		}
		if m["kind"] == "code" && d["value"] != pk {
			t.Fatalf("detalle de código: %v", d["value"])
		}
	}
	c, r = call(t, a, "/api/dbsearch", map[string]any{"action": "search", "q": "dilithium", "kind": "file"})
	if c != 200 || r["total"].(float64) < 1 {
		t.Fatalf("filtro archivos: %v", r)
	}
	c, r = call(t, a, "/api/dbsearch", map[string]any{"action": "search", "q": "frase-de-recuperacion"})
	if r["total"].(float64) != 0 {
		t.Fatal("la frase redactada no debe encontrarse")
	}
	c, r = call(t, a, "/api/dbsearch", map[string]any{"action": "stats"})
	if c != 200 || r["chainOk"] != true {
		t.Fatalf("stats: %v", r)
	}
	db.Close()
	for _, f := range []string{"ocg-data.db", "ocg-data.db-wal"} {
		b, _ := os.ReadFile(filepath.Join(root, ".ocg-keys", f))
		for _, s := range []string{old, secret, pk, "ASSET-CODE-SECRET-1", "frase-de-recuperacion"} {
			if bytes.Contains(b, []byte(s)) {
				t.Fatalf("%s contiene %q en claro", f, s)
			}
		}
	}
	// el explorador de archivos no muestra la base
	files, _ := a.core.ListFiles()
	for _, f := range files {
		if filepath.Base(f.Path) == "ocg-data.db" {
			t.Fatal("la base aparece en el explorador")
		}
	}
}
