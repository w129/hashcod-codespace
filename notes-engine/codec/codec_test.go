package codec

import (
	"bytes"
	"errors"
	"hash/crc32"
	"testing"
)

func TestRoundTrip(t *testing.T) {
	recs := []Record{{1, []byte(`{"id":"a"}`)}, {2, nil}, {9, bytes.Repeat([]byte("z"), 70000)}}
	seg, err := Encode(recs)
	if err != nil {
		t.Fatal(err)
	}
	got, err := Decode(seg)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 3 || got[0].Type != 1 || string(got[0].Payload) != `{"id":"a"}` || len(got[1].Payload) != 0 || len(got[2].Payload) != 70000 {
		t.Fatalf("no coincide: %+v", got[:2])
	}
}

func TestCRCMatchesGoStdlib(t *testing.T) {
	tab := crc32.MakeTable(crc32.Castagnoli)
	for _, s := range []string{"", "123456789", "notas de hashcod"} {
		if CRC32C([]byte(s)) != crc32.Checksum([]byte(s), tab) {
			t.Fatalf("CRC distinto para %q", s)
		}
	}
}

func TestDamage(t *testing.T) {
	seg, _ := Encode([]Record{{1, []byte("hola")}})
	bad := append([]byte(nil), seg...)
	bad[len(bad)-6] ^= 0xFF
	if _, err := Decode(bad); !errors.Is(err, ErrCRC) {
		t.Fatalf("esperaba ErrCRC, dio %v", err)
	}
	if _, err := Decode(seg[:len(seg)-1]); !errors.Is(err, ErrShort) {
		t.Fatalf("esperaba ErrShort, dio %v", err)
	}
	if _, err := Decode([]byte("XXXX")); !errors.Is(err, ErrMagic) {
		t.Fatalf("esperaba ErrMagic, dio %v", err)
	}
}
