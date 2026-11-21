package cev

import (
	"bytes"
	"encoding/hex"
	"os"
	"testing"
)

func TestRustEngineInProcess(t *testing.T) {
	wasm, err := os.ReadFile("../../web/cev/cev_rust.wasm")
	if err != nil {
		t.Skip("cev_rust.wasm no compilado")
	}
	re, err := NewRustEngine(wasm)
	if err != nil {
		t.Fatal(err)
	}
	// Vector NIST GCM (AES-256, caso 14) y su versión alterada.
	ct, _ := hex.DecodeString("cea7403d4d606b6e074ec5d3baf39d18d0d1c8a799996bf0265b98b5d48ab919")
	if ok, err := re.GCMOpen(make([]byte, 32), make([]byte, 12), nil, ct); err != nil || !ok {
		t.Fatalf("TC14: %v %v", ok, err)
	}
	ct[0] ^= 1
	if ok, _ := re.GCMOpen(make([]byte, 32), make([]byte, 12), nil, ct); ok {
		t.Fatal("alteración no detectada")
	}
	// Registros reales de la bóveda: Rust (wazero) y Go deben coincidir.
	s, km, _ := newVault(t)
	r, _ := s.Set(km, "p", "dev", "SECRET", []byte("valor secreto"))
	ki, ka, _ := Keys(km, r)
	nonce, _ := hex.DecodeString(r.Nonce)
	c, _ := hex.DecodeString(r.CT + r.Tag)
	if ok, _ := re.GCMOpen(ki, nonce, []byte(r.AAD), c); !ok {
		t.Fatal("Rust no abre un registro de Go")
	}
	if ok, _ := re.GCMOpen(ki, nonce, []byte(r.AAD+" "), c); ok {
		t.Fatal("Rust aceptó un AAD distinto")
	}
	nn, _ := hex.DecodeString(r.Nonce)
	ctb, _ := hex.DecodeString(r.CT)
	tg, _ := hex.DecodeString(r.Tag)
	msg := append(append(append([]byte(r.AAD), nn...), ctb...), tg...)
	goB, _ := AnalysisBytes(ka, r, 100)
	rB, err := re.AnalysisBytes(ka, msg, 100)
	if err != nil || !bytes.Equal(goB, rB) {
		t.Fatal("B de Rust ≠ B de Go")
	}
}
