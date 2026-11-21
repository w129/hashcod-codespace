package iad

import (
	"bytes"
	"crypto/aes"
	"encoding/hex"
	"testing"

	"opencriptg.local/desktop/internal/eoc"
)

func fill(n int, s byte) []byte {
	b := make([]byte, n)
	for i := range b {
		b[i] = byte(i)*31 + s
	}
	return b
}

func TestAESKAT(t *testing.T) { // FIPS-197 C.3: la P se apoya en el AES de la biblioteca estándar
	k, _ := hex.DecodeString("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f")
	pt, _ := hex.DecodeString("00112233445566778899aabbccddeeff")
	c, _ := aes.NewCipher(k)
	o := make([]byte, 16)
	c.Encrypt(o, pt)
	if hex.EncodeToString(o) != "8ea2b7ca516745bfeafc49904b496089" {
		t.Fatal("AES-256 KAT")
	}
}

func TestTransportBothWays(t *testing.T) {
	seed := fill(32, 7)
	for m := 1; m <= MaxBlock; m++ {
		a, b := fill(16*m, 1), fill(16*m, 99)
		tr, k, err := Run(seed, a, b, nil)
		if err != nil || !tr.AllOK || !tr.ProbeRT {
			t.Fatalf("m=%d: %v %+v", m, err, tr)
		}
		for i := 0; i < m; i++ {
			if !bytes.Equal(k.E(i, a[16*i:16*i+16]), b[16*i:16*i+16]) || !bytes.Equal(k.D(i, b[16*i:16*i+16]), a[16*i:16*i+16]) {
				t.Fatal("E/D")
			}
		}
		if tr.KBits != 256 || tr.NBits != 128 {
			t.Fatal("n/k")
		}
	}
	if _, _, err := Run(seed, fill(15, 1), fill(15, 2), nil); err == nil {
		t.Fatal("bloque incompleto aceptado")
	}
	// Otra semilla da otra clave (K1 secreta) pero el mismo transporte.
	a, b := fill(16, 1), fill(16, 2)
	_, k1, _ := Run(seed, a, b, nil)
	_, k2, _ := Run(fill(32, 8), a, b, nil)
	if bytes.Equal(k1.K1[0], k2.K1[0]) {
		t.Fatal("K1 no depende de la semilla")
	}
}

func TestCalculus(t *testing.T) {
	seed := fill(32, 3)
	a, b := fill(16, 1), fill(16, 2)
	_, k, _ := Run(seed, a, b, nil)
	c := Analyze(k, seed, a, 64, 5)
	if !c.Parseval || !c.Whitening {
		t.Fatal("Parseval o invariancia del blanqueo")
	}
	if c.SACMean < 0.48 || c.SACMean > 0.52 || len(c.SACGrid) != 32 || len(c.Walsh) != 256 {
		t.Fatalf("SAC %+v", c.SACMean)
	}
	if c.NLMin < 80 || c.NLMax > 120 || c.Delta < 4 || c.Delta%2 != 0 {
		t.Fatalf("NL %d..%d δ %d", c.NLMin, c.NLMax, c.Delta)
	}
}

func TestToyPermutationAndAttack(t *testing.T) {
	toy := NewToy()
	seen := make([]bool, 1<<16)
	for x := 0; x < 1<<16; x++ {
		y := toy.P(uint16(x))
		if seen[y] {
			t.Fatal("P16 no es biyectiva")
		}
		seen[y] = true
	}
	seed, a := fill(32, 5), fill(16, 1)
	one := RunAttack(seed, a, 1)
	if one.Candidates != 1<<16 || !one.Found {
		t.Fatalf("1 par: %d", one.Candidates)
	}
	two := RunAttack(seed, a, 2)
	if !two.Found || two.Candidates > 16 {
		t.Fatalf("2 pares: %d", two.Candidates)
	}
	if four := RunAttack(seed, a, 4); !four.Unique {
		t.Fatalf("4 pares: %d", four.Candidates)
	}
}

func TestCrossVerifyPython(t *testing.T) {
	py := eoc.DetectPython(t.TempDir())
	if !py.Available {
		t.Skip("sin Python")
	}
	seed, a, b := fill(32, 9), fill(32, 1), fill(32, 77)
	tr, k, _ := Run(seed, a, b, nil)
	c := Analyze(k, seed, a[:16], 16, 0)
	at := RunAttack(seed, a, 2)
	v := Verify(py, seed, a, b, tr, k, &c, &at)
	if !v.Verified {
		t.Fatalf("%+v", v)
	}
}
