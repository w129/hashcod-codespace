package vb

import (
	"errors"
	"math/big"
	"testing"

	"opencriptg.local/desktop/internal/eoc"
)

func TestShort(t *testing.T) {
	_, err := Run(make([]byte, 19), big.NewInt(3), 1)
	var es ErrShort
	if !errors.As(err, &es) || es.Have != 19 {
		t.Fatalf("%v", err)
	}
}

func TestSplitSizes(t *testing.T) {
	for _, L := range []int{20, 32, 64, 99, 400} {
		p, _, err := Split(make([]byte, L))
		if err != nil || len(p) != 20 {
			t.Fatal(err)
		}
		sum := 0
		for _, x := range p {
			sum += x.Len
			if x.Len < L/20 || x.Len > L/20+1 {
				t.Fatalf("L=%d tamaño %d", L, x.Len)
			}
		}
		if sum != L {
			t.Fatalf("L=%d cubre %d", L, sum)
		}
	}
}

func TestKnownPolynomial(t *testing.T) { // k_i = i, m = 1 → P(1) = 211, P'(1) = 1350, P''(1) = 380 + Σ (20−i)(19−i)·i
	src := make([]byte, 20)
	for i := range src {
		src[i] = byte(i + 1)
	}
	r, err := Run(src, big.NewInt(1), 1)
	if err != nil || r.C != "00000000000000000000000000000000000000000000000000000000000000d3" || r.CD != "0000000000000000000000000000000000000000000000000000000000000546" {
		t.Fatalf("%v %s %s", err, r.C, r.CD)
	}
	want2 := 380
	for i := 1; i <= 20; i++ {
		want2 += (20 - i) * (19 - i) * i
	}
	r2, _ := Run(src, big.NewInt(1), 2)
	if v, _ := new(big.Int).SetString(r2.CD, 16); v.Int64() != int64(want2) {
		t.Fatalf("P'' %d vs %d", v.Int64(), want2)
	}
}

func TestChecksRandom(t *testing.T) {
	src := make([]byte, 64)
	for i := range src {
		src[i] = byte(i*73 + 11)
	}
	for o := 1; o <= 3; o++ {
		r, err := Run(src, DefaultM(src), o)
		c := r.Checks
		if err != nil || !c.HornerEqSum || !c.DerivEqSum || !c.TaylorShift || !c.DegreeOK || !c.AllPartsUsed || len(r.Rounds) != 20 || len(r.Deriv) != 21-o {
			t.Fatalf("orden %d: %v %+v %d", o, err, c, len(r.Deriv))
		}
	}
	if _, err := ParseM("0x10"); err != nil {
		t.Fatal(err)
	}
	if _, err := ParseM("abc!"); err == nil {
		t.Fatal("m inválido aceptado")
	}
}

func TestCrossVerifyPython(t *testing.T) {
	py := eoc.DetectPython(t.TempDir())
	if !py.Available {
		t.Skip("sin Python")
	}
	src := make([]byte, 77)
	for i := range src {
		src[i] = byte(i*151 + 3)
	}
	for o := 1; o <= 3; o++ {
		r, _ := Run(src, DefaultM(src), o)
		if v := Verify(py, src, r); !v.Verified {
			t.Fatalf("orden %d: %+v", o, v)
		}
	}
}
