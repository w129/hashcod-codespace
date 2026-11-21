package store

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestStore(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "ocg-data.db")
	var key []byte
	keyFn := func() ([]byte, error) {
		if key == nil {
			return nil, errors.New("bloqueado")
		}
		return key, nil
	}
	db, err := Open(p, keyFn)
	if err != nil {
		t.Fatal(err)
	}
	migrated := make(chan bool, 1)
	db.OnKey(func() { migrated <- true })
	// antes del desbloqueo: solo metadatos
	db.Log(Event{TS: time.Now(), Method: "POST", Path: "/api/lock/unlock", Status: 200, Note: map[string]any{"request": "[redactado]"}})
	db.Flush()
	key = bytes.Repeat([]byte{7}, 32)
	secret := "SECRETO-GENERADO-Q7Z9"
	db.Log(Event{TS: time.Now(), Method: "POST", Path: "/api/label", Action: "save", Status: 200, Req: json.RawMessage(`{"action":"save","privateKey":"` + secret + `"}`), Res: json.RawMessage(`{"ok":true}`)})
	db.AddCode(Code{TS: time.Now(), Tool: "Etiquetas", Type: "random_b32c", Label: "Private key", Value: secret})
	db.AddCode(Code{TS: time.Now(), Tool: "Etiquetas", Type: "random_b32c", Label: "Private key", Value: secret}) // duplicado
	db.AddFile(File{TS: time.Now(), Path: "codes/labels/x.svg", Tool: "label", Data: []byte("<svg>" + secret + "</svg>")})
	db.PutLabel("HC-1", map[string]string{"pk": secret})
	db.PutLabel("HC-1", map[string]string{"pk": secret + "2"})
	db.Flush()
	select {
	case <-migrated:
	case <-time.After(2 * time.Second):
		t.Fatal("OnKey no se ejecutó")
	}
	st := db.Stats()
	if st["events"] != 2 || st["codes"] != 1 || st["files"] != 1 || st["labels"] != 1 {
		t.Fatalf("stats %v", st)
	}
	if n, err := db.VerifyChain(); err != nil || n != 2 {
		t.Fatalf("cadena: %d %v", n, err)
	}
	pl, err := db.EventPayload(2)
	if err != nil || pl["req"] == nil {
		t.Fatalf("payload: %v %v", pl, err)
	}
	db.Close()
	for _, f := range []string{p, p + "-wal"} {
		if b, err := os.ReadFile(f); err == nil && bytes.Contains(b, []byte(secret)) {
			t.Fatalf("%s contiene el secreto en claro", f)
		}
	}
	// manipulación: cambiar la acción de un evento rompe la cadena
	db2, err := Open(p, keyFn)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db2.SQL().Exec(`UPDATE events SET action='otra' WHERE id=2`); err != nil {
		t.Fatal(err)
	}
	if _, err := db2.VerifyChain(); err == nil {
		t.Fatal("manipulación no detectada")
	}
	db2.Close()
	// clave equivocada: no descifra
	key = bytes.Repeat([]byte{8}, 32)
	db3, _ := Open(p, keyFn)
	if _, err := db3.EventPayload(2); err == nil {
		t.Fatal("descifró con otra clave")
	}
	db3.Close()
}
