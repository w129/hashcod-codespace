package sealed

import (
	"bytes"
	"path/filepath"
	"testing"
)

func TestSealRoundTrip(t *testing.T) {
	k := bytes.Repeat([]byte{7}, 32)
	b, err := Seal(k, "history", []byte(`{"a":1}`))
	if err != nil {
		t.Fatal(err)
	}
	if p, err := Open(k, "history", b); err != nil || string(p) != `{"a":1}` {
		t.Fatal(err)
	}
	if _, err := Open(k, "notes", b); err == nil {
		t.Fatal("AAD distinto aceptado")
	}
	b[len(b)-1] ^= 1
	if _, err := Open(k, "history", b); err == nil {
		t.Fatal("alteración aceptada")
	}
	if _, err := Open(bytes.Repeat([]byte{8}, 32), "history", b); err == nil {
		t.Fatal("otra clave aceptada")
	}
	p := filepath.Join(t.TempDir(), "x", "h.ocgs")
	if err := Save(k, "history", p, map[string]int{"n": 3}); err != nil {
		t.Fatal(err)
	}
	var v map[string]int
	if ok, err := Load(k, "history", p, &v); !ok || err != nil || v["n"] != 3 {
		t.Fatal(ok, err)
	}
}
