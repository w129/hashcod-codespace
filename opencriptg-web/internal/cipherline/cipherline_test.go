package cipherline

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"math"
	"os"
	"strings"
	"testing"

	"opencriptg.local/desktop/internal/eoc"
)

func newArt(code string, id string) *Art {
	kd := DeriveKD([]byte(code))
	return &Art{P: Params{ArtID: id, Version: 1, Bases: [3]float64{2, 4, 16}, Eps: 0.6, W: 600, H: 800}, KD: kd}
}

func TestVHatAndDeltaBound(t *testing.T) {
	kd := DeriveKD([]byte("x"))
	for i := uint64(1); i < 500; i++ {
		d := StrokeHMAC(kd, "A", 1, i)
		v := VHat(d, [3]float64{2, 4, 16})
		if n := math.Sqrt(v[0]*v[0] + v[1]*v[1] + v[2]*v[2]); math.Abs(n-1) > 1e-12 {
			t.Fatal("‖V̂‖ ≠ 1")
		}
		for k := 0; k <= 200; k++ {
			tt := float64(k) / 200
			if math.Abs(Delta(tt, 0.6, v, phases(d), [3]float64{2, 4, 16})) > 0.6*math.Sqrt(3)+1e-12 {
				t.Fatal("|δ| > ε√3")
			}
		}
		if Delta(0, 0.6, v, phases(d), [3]float64{2, 4, 16}) != 0 || math.Abs(Delta(1, 0.6, v, phases(d), [3]float64{2, 4, 16})) > 1e-12 {
			t.Fatal("δ no se anula en los extremos")
		}
	}
}

func TestScenesDeterministicAndVerifiable(t *testing.T) {
	seed := bytes.Repeat([]byte{9}, 32)
	for _, kind := range []string{"puente", "templo", "lago"} {
		a := newArt("codigo-1", "OBRA-"+kind)
		a.Scene(kind)
		a.Finalize()
		b := newArt("codigo-1", "OBRA-"+kind)
		b.Scene(kind)
		b.Finalize()
		if len(a.Strokes) < 800 || a.SVG() != b.SVG() {
			t.Fatalf("%s: %d trazos o no determinista", kind, len(a.Strokes))
		}
		c := newArt("codigo-2", "OBRA-"+kind)
		c.Scene(kind)
		c.Finalize()
		if c.Root == a.Root {
			t.Fatal("otro código da la misma obra")
		}
		m := a.BuildManifest(kind, a.KD, seed)
		r, err := Verify(a.SVG(), m, a.KD)
		if err != nil || !r.SignatureOK || !r.RootOK || r.OK != len(a.Strokes) || len(r.Problems) != 0 || r.Reproducible == nil || !*r.Reproducible {
			t.Fatalf("%s: %v %+v", kind, err, r)
		}
		// Alterar un trazo
		svg := a.SVG()
		s5 := a.Strokes[4]
		bad := strings.Replace(svg, `d="`+s5.Path+`"`, `d="`+strings.Replace(s5.Path, "C", "C1 ", 1)+`"`, 1)
		r, _ = Verify(bad, m, nil)
		if r.RootOK || len(r.Problems) != 1 || r.Problems[0].ID != s5.ID || r.Problems[0].Status != "alterado" {
			t.Fatalf("alteración no detectada: %+v", r.Problems)
		}
		// Firma alterada
		m2 := m
		m2.MerkleRoot = strings.Repeat("0", 64)
		if r, _ := Verify(svg, m2, nil); r.SignatureOK || r.RootOK {
			t.Fatal("manifiesto alterado aceptado")
		}
		// Código equivocado: no reproduce la geometría
		if r, _ := Verify(svg, m, DeriveKD([]byte("otro"))); r.Reproducible == nil || *r.Reproducible {
			t.Fatal("geometría reproducida con otro código")
		}
	}
}

func TestPDF(t *testing.T) {
	a := newArt("c", "PDF")
	a.Scene("lago")
	a.Finalize()
	p := a.PDF()
	if !bytes.HasPrefix(p, []byte("%PDF-1.4")) || !bytes.Contains(p, []byte("xref")) || !bytes.HasSuffix(p, []byte("%%EOF\n")) {
		t.Fatal("PDF mal formado")
	}
}

func TestEngraveReference(t *testing.T) {
	img := image.NewRGBA(image.Rect(0, 0, 200, 150))
	for y := 0; y < 150; y++ {
		for x := 0; x < 200; x++ {
			v := uint8(255 * x / 200)
			if (x-100)*(x-100)+(y-75)*(y-75) < 40*40 {
				v = 20
			}
			img.Set(x, y, color.RGBA{v, v, v, 255})
		}
	}
	var buf bytes.Buffer
	png.Encode(&buf, img)
	l, H, err := LoadReference(buf.Bytes(), 600, 900)
	if err != nil || math.Abs(H-450) > 1 {
		t.Fatal(err, H)
	}
	a := newArt("c", "REF")
	a.P.H = H
	a.Engrave(l, 1, 0)
	a.Finalize()
	cnt := map[string]int{}
	for _, s := range a.Strokes {
		cnt[s.Layer]++
	}
	if cnt["contorno"] == 0 || cnt["trama-1"] == 0 || cnt["trama-3"] == 0 {
		t.Fatalf("capas: %v", cnt)
	}
	if _, _, err := LoadReference([]byte("no es imagen"), 600, 900); err == nil {
		t.Fatal("imagen no válida aceptada")
	}
}

func TestCrossVerify(t *testing.T) {
	a := newArt("cruz", "CROSS")
	a.Scene("puente")
	a.Finalize()
	wasm, err := os.ReadFile("../../web/cipherline/cipherline_rust.wasm")
	if err != nil {
		t.Fatal(err)
	}
	re, err := NewRustEngine(wasm)
	if err != nil {
		t.Fatal(err)
	}
	if c := re.Check(a); !c.Verified {
		t.Fatalf("Rust: %+v", c)
	}
	py := eoc.DetectPython(t.TempDir())
	if !py.Available {
		t.Skip("sin Python")
	}
	if c := VerifyPython(py, a); !c.Verified {
		t.Fatalf("Python: %+v", c)
	}
}

func TestVTracer(t *testing.T) {
	wasm, err := os.ReadFile("../../web/cipherline/vtracer_wasm.wasm")
	if err != nil {
		t.Fatal(err)
	}
	vt, err := NewVTracer(wasm)
	if err != nil {
		t.Fatal(err)
	}
	g := &Grid{W: 120, H: 90, S: 0.2, V: make([]float64, 120*90)}
	for y := 0; y < 90; y++ {
		for x := 0; x < 120; x++ {
			g.V[y*120+x] = 1
			if (x-60)*(x-60)+(y-45)*(y-45) < 30*30 {
				g.V[y*120+x] = 0
			}
		}
	}
	svg, err := vt.Trace(g, 4)
	if err != nil || !strings.Contains(svg, "<path") {
		t.Fatalf("%v %q", err, svg)
	}
	a := newArt("c", "VT")
	if n := a.AddVTracer(svg, g.S, 0.6); n < 3 {
		t.Fatalf("VTracer dio %d trazos:\n%s", n, svg)
	}
	a.Finalize()
}
