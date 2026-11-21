package cipherline

import "testing"

func TestFromDesign(t *testing.T) {
	sq := func(x, y, s float64) [][8]float64 {
		l := func(a, b, c, d float64) [8]float64 {
			return [8]float64{a, b, a + (c-a)/3, b + (d-b)/3, a + 2*(c-a)/3, b + 2*(d-b)/3, c, d}
		}
		return [][8]float64{l(x, y, x+s, y), l(x+s, y, x+s, y+s), l(x+s, y+s, x, y+s), l(x, y+s, x, y)}
	}
	d := &Design{Height: 600, Paths: []DesignPath{
		{Cubics: sq(50, 50, 200), Closed: true, Fill: true, Tone: 0.1},
		{Cubics: sq(300, 300, 150), Closed: true, Fill: true, Tone: 0.7, Stroke: true, Width: 2},
		{Cubics: [][8]float64{{10, 500, 100, 450, 200, 550, 300, 500}}, Stroke: true, Width: 1.5},
	}}
	mk := func() *Art {
		a := &Art{P: Params{ArtID: "CL-TEST-VEC", Version: 1, Bases: [3]float64{2, 4, 16}, Eps: 0.5, W: 600, H: 600}, KD: DeriveKD([]byte("codigo-de-prueba-0123456789abcdef"))}
		if err := a.FromDesign(d, 1, 0); err != nil {
			t.Fatal(err)
		}
		a.Finalize()
		return a
	}
	a, b := mk(), mk()
	if len(a.Strokes) < 50 {
		t.Fatalf("pocos trazos: %d", len(a.Strokes))
	}
	if a.Root != b.Root {
		t.Fatal("no es reproducible: misma entrada y código, raíz de Merkle distinta")
	}
	layers := map[string]int{}
	for _, s := range a.Strokes {
		layers[s.Layer]++
	}
	if layers["contorno"] == 0 || layers["trama-1"] == 0 || layers["trama-2"] == 0 {
		t.Fatalf("capas: %v", layers)
	}
	if err := (&Art{KD: a.KD}).FromDesign(&Design{}, 1, 0); err == nil {
		t.Fatal("diseño vacío aceptado")
	}
}
