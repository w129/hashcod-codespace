package eoc

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"math"
	"testing"
)

func TestHKDFRFC5869Case1(t *testing.T) {
	ikm, _ := hex.DecodeString("0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b")
	salt, _ := hex.DecodeString("000102030405060708090a0b0c")
	info, _ := hex.DecodeString("f0f1f2f3f4f5f6f7f8f9")
	prk, okm := hkdf(ikm, salt, info, 42)
	if hex.EncodeToString(prk) != "077709362c2e32df0ddc3f0dc47bba6390b6c73bb50f9c3122ec844ad7c2b3e5" ||
		hex.EncodeToString(okm) != "3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865" {
		t.Fatal("HKDF no coincide con RFC 5869 caso 1")
	}
}

func TestMonobitNISTExample(t *testing.T) {
	// NIST SP 800-22 §2.1.8: ε = 1011010101, P-value = 0.527089
	S := math.Abs(float64(2*6-10)) / math.Sqrt(10)
	if math.Abs(math.Erfc(S/math.Sqrt2)-0.527089) > 1e-6 {
		t.Fatal("monobit")
	}
	a := Analyze(bytes.Repeat([]byte{0}, 32))
	if a.MonobitP > 1e-6 || a.Verdict == "" || a.EntropyPerByte != 0 {
		t.Fatalf("ceros: %+v", a)
	}
}

func TestDecode(t *testing.T) {
	cases := map[string]string{"00ff10ab": "hex", "4d79502e-b218-4d19-bdf1-11f157b3f2e6": "uuid", "EnYNSVi/RtGe99YDoiebkA==": "base64",
		"HASHCOD.X\nSALT=xe_PzUnUYSLnPGHXnMSbYPDfXqs9GgSYtRBH4bPekUQ\nHMAC_SHA256=4633c3a6b5b41f795e6085df3c99714de05081daaaec583b1f81d9c9dc61cbcd": "paquete",
		"key=EnYNSVi/RtGe99YDoiebkA==; iv=AAECAwQFBgcICQoL": "paquete", "hola mundo": "texto"}
	for in, want := range cases {
		if _, enc, _ := Decode(in); enc != want {
			t.Errorf("%q → %s, quería %s", in, enc, want)
		}
	}
}

func TestBitsInverse(t *testing.T) {
	src := make([]byte, 37)
	rand.Read(src)
	ops := []BitOp{{Op: "rotl", N: 13}, {Op: "xor", Mask: "a5f0"}, {Op: "interleave"}, {Op: "not"}, {Op: "swapnibbles"}, {Op: "reverse"}, {Op: "flip", Index: 5}, {Op: "bswap"}, {Op: "rotr", N: 300}}
	r, err := ApplyBits(src, ops)
	if err != nil || !r.Reversible {
		t.Fatal(err)
	}
	out, _ := hex.DecodeString(r.Out)
	back, _ := ApplyBits(out, r.Inverse)
	if back.Out != hex.EncodeToString(src) {
		t.Fatal("la secuencia inversa no recupera el original")
	}
	if r2, _ := ApplyBits(src, []BitOp{{Op: "shl", N: 3}}); r2.Reversible {
		t.Fatal("shl marcado como reversible")
	}
}

func TestMatrixRoundTripAllOrders(t *testing.T) {
	src := make([]byte, 50)
	rand.Read(src)
	for _, o := range []string{"row", "column", "snake", "spiral", "zigzag"} {
		for _, tr := range []string{"none", "transpose", "rot90"} {
			for _, cols := range []int{0, 5, 7, 13} {
				m, err := ToMatrix(src, o, cols, "pkcs7", tr)
				if err != nil || !m.RoundTrip {
					t.Fatalf("%s/%s/%d: %v %+v", o, tr, cols, err, m.RoundTrip)
				}
			}
		}
	}
	id := []byte{1, 0, 0, 0, 1, 0, 0, 0, 1}
	if m, _ := ToMatrix(id, "row", 3, "zero", "none"); m.Det257 != 1 || m.Rank257 != 3 || !m.Invertible {
		t.Fatalf("identidad: %+v", m)
	}
	if m, _ := ToMatrix([]byte{1, 2, 2, 4}, "row", 2, "zero", "none"); m.Det257 != 0 || m.Rank257 != 1 {
		t.Fatalf("singular: %+v", m)
	}
	if m, _ := ToMatrix([]byte{0, 1, 1, 0}, "row", 2, "zero", "none"); m.Det257 != 256 {
		t.Fatalf("det [[0,1],[1,0]] = -1 ≡ 256: %+v", m.Det257)
	}
}

func TestCrossVerifyPython(t *testing.T) {
	p := DetectPython(t.TempDir())
	if !p.Available {
		t.Skip("sin Python 3")
	}
	src := make([]byte, 200)
	rand.Read(src)
	h := hex.EncodeToString(src)
	if v := p.Verify(map[string]any{"tool": "analyze", "src": h}, Analyze(src), []string{"entropyPerByte", "ones", "monobitP", "runs", "runsP", "longestRun", "chi2", "serialCorr", "histogram"}); !v.Verified {
		t.Fatalf("analyze: %+v", v)
	}
	salt := make([]byte, 32)
	rand.Read(salt)
	lr, _ := Logic(src, "aes256", "split", 32, "hex", salt)
	if v := p.Verify(map[string]any{"tool": "logic", "src": h, "salt": hex.EncodeToString(salt), "profile": "split", "codeId": "aes256"}, map[string]any{"prk": lr.PRK, "okm": lr.OKM, "checksum": lr.Checksum}, []string{"prk", "okm", "checksum"}); !v.Verified {
		t.Fatalf("logic: %+v", v)
	}
	ops := []BitOp{{Op: "rotl", N: 9}, {Op: "xor", Mask: "0f"}, {Op: "interleave"}, {Op: "shr", N: 3}, {Op: "flip", Index: 77}}
	br, _ := ApplyBits(src, ops)
	if v := p.Verify(map[string]any{"tool": "bits", "src": h, "ops": ops}, br, []string{"out", "hamming"}); !v.Verified {
		t.Fatalf("bits: %+v", v)
	}
	for _, o := range []string{"row", "spiral", "zigzag", "snake", "column"} {
		mr, _ := ToMatrix(src, o, 0, "pkcs7", "rot90")
		if v := p.Verify(map[string]any{"tool": "matrix", "src": h, "order": o, "cols": 0, "pad": "pkcs7", "transform": "rot90"}, mr, []string{"matrix", "det257", "rank257", "padding"}); !v.Verified {
			t.Fatalf("matrix %s: %+v", o, v)
		}
	}
}
