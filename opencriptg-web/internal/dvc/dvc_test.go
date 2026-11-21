package dvc

import (
	"crypto/rand"
	"encoding/hex"
	"math"
	"testing"

	"opencriptg.local/desktop/internal/eoc"
)

func TestSegment(t *testing.T) {
	v, pad, _ := Segment([]byte{0xab, 0xcd, 0xef}, "word16")
	if pad != 1 || len(v) != 2 || v[0] != 0xabcd || v[1] != 0xef00 {
		t.Fatalf("word16: %v %d", v, pad)
	}
	v, _, _ = Segment([]byte{0xab}, "nibble")
	if v[0] != 0xa || v[1] != 0xb {
		t.Fatal("nibble")
	}
	if _, _, err := Segment(nil, "byte"); err == nil {
		t.Fatal("vacío aceptado")
	}
	if _, _, err := Segment([]byte{1}, "x"); err == nil {
		t.Fatal("segmentación inválida aceptada")
	}
}

func TestBasisModel(t *testing.T) {
	if c := Basis(0, 2, 4); c != [4]float64{1, 0, 1, 0} {
		t.Fatal(c)
	}
	for n := 0.0; n < 256; n++ {
		c := Basis(n, 2, 4)
		if math.Abs(math.Hypot(c[0], c[1])-1) > 1e-15 || math.Abs(2*c[1]/c[0]-n) > 1e-9 {
			t.Fatalf("n=%v", n)
		}
	}
	// det[û v̂ ŵ] = u_x·v_y = a·b/(√(a²+n²)√(b²+n²))
	c := Basis(3, 2, 4)
	if math.Abs(c[0]*c[2]-8/(math.Sqrt(13)*5)) > 1e-15 {
		t.Fatal("det")
	}
}

func TestSelectBasis(t *testing.T) {
	if a, b, _ := SelectBasis([]float64{1, 2, 3}, "canonical", 0, 0); a != 2 || b != 4 {
		t.Fatal("canónica")
	}
	if a, b, _ := SelectBasis([]float64{10, 200, 100}, "adaptive", 0, 0); a != 50 || b != 100 {
		t.Fatalf("adaptativa %v %v", a, b)
	}
	if _, _, err := SelectBasis(nil, "custom", -1, 4); err == nil {
		t.Fatal("base negativa aceptada")
	}
	if _, _, err := SelectBasis(nil, "custom", math.NaN(), 4); err == nil {
		t.Fatal("NaN aceptado")
	}
}

func TestFingerprintStableAndSensitive(t *testing.T) {
	src := []byte("OpencriptG")
	v, _, _ := Segment(src, "byte")
	f1 := FingerprintOf(src, "byte", 2, 4, v, Compute(v, 2, 4))
	f2 := FingerprintOf(src, "byte", 2, 4, v, Compute(v, 2, 4))
	if f1 != f2 || len(f1.ID) != len("DVC1-")+24+5 {
		t.Fatalf("no reproducible: %+v", f1.ID)
	}
	f3 := FingerprintOf(src, "byte", 2, 4.000001, v, Compute(v, 2, 4.000001))
	if f3.ID == f1.ID {
		t.Fatal("la huella no cambió al cambiar la base")
	}
	// Una perturbación de 1 ulp cambia la huella exacta pero no la cuantizada (precisión).
	vec := Compute(v, 2, 4)
	vec[5] = math.Nextafter(vec[5], 2)
	f4 := FingerprintOf(src, "byte", 2, 4, v, vec)
	if f4.ID != f1.ID || f4.Exact == f1.Exact {
		t.Fatal("1 ulp: debía cambiar solo la huella exacta")
	}
}

func TestMerkleOddLevels(t *testing.T) {
	for _, n := range []int{1, 2, 3, 5, 8, 13} {
		src := make([]byte, n)
		rand.Read(src)
		v, _, _ := Segment(src, "byte")
		if f := FingerprintOf(src, "byte", 2, 4, v, Compute(v, 2, 4)); len(f.Merkle) != 64 {
			t.Fatal("merkle")
		}
	}
}

func TestAnalyzeDetectsCollapse(t *testing.T) {
	v := []float64{200, 220, 250, 240, 230, 210, 205, 199}
	an := Analyze(v, Compute(v, 2, 4), 2, 4, "canonical")
	if an.Suggest != "adaptive" || an.CollapseShare < 0.9 {
		t.Fatalf("colapso no detectado: %+v", an.CollapseShare)
	}
	a, b, _ := SelectBasis(v, "adaptive", 0, 0)
	an2 := Analyze(v, Compute(v, a, b), a, b, "adaptive")
	if an2.CollapseShare != 0 || an2.Checks[0].Status != "ok" || an2.Checks[1].Status != "ok" {
		t.Fatalf("adaptativa: %+v", an2.Checks)
	}
}

func TestPythonMatchesGoBitForBit(t *testing.T) {
	py := eoc.DetectPython(t.TempDir())
	if !py.Available {
		t.Skip("sin Python 3")
	}
	for _, seg := range []string{"byte", "nibble", "word16", "word32"} {
		src := make([]byte, 157)
		rand.Read(src)
		v, _, _ := Segment(src, seg)
		for _, mode := range []string{"canonical", "adaptive"} {
			a, b, _ := SelectBasis(v, mode, 0, 0)
			fp := FingerprintOf(src, seg, a, b, v, Compute(v, a, b))
			if c := VerifyPython(py, hex.EncodeToString(src), seg, a, b, fp); !c.Verified {
				t.Fatalf("%s/%s: %+v", seg, mode, c)
			}
		}
	}
}
