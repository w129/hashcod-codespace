package docmd

import (
	"math"
	"strings"
	"testing"
)

func near(a, b, eps float64) bool { return math.Abs(a-b) < eps }

func TestGramSchmidtAndNovelty(t *testing.T) {
	v1 := Vec{"a": 3, "b": 1}
	v2 := Vec{"a": 2, "b": 2}
	v3 := Vec{"a": 5, "b": 3} // combinación de v1 y v2: se omite
	basis, idx := GramSchmidt([]Vec{v1, v2, v3})
	if len(basis) != 2 || idx[2] != -1 {
		t.Fatalf("base %d idx %v", len(basis), idx)
	}
	if !near(Dot(basis[0], basis[1]), 0, 1e-12) || !near(Norm(basis[0]), 1, 1e-12) || !near(Norm(basis[1]), 1, 1e-12) {
		t.Fatal("la base no es ortonormal")
	}
	// e1 = v1/‖v1‖
	if !near(basis[0]["a"], 3/math.Sqrt(10), 1e-12) {
		t.Fatal("e1")
	}
	nov, sh := Novelty(Vec{"a": 1, "b": 7}, basis)
	if !near(nov, 0, 1e-9) || !near(sh[0]+sh[1], 1, 1e-9) {
		t.Fatalf("vector del plano: novedad %v", nov)
	}
	nov, _ = Novelty(Vec{"c": 1}, basis)
	if !near(nov, 1, 1e-12) {
		t.Fatal("vector ortogonal: novedad 1")
	}
	nov, _ = Novelty(Vec{"a": 1, "c": 1}, basis)
	if !near(nov, 0.5, 1e-9) {
		t.Fatalf("mitad nueva: %v", nov)
	}
}

func TestPageRankAndCosine(t *testing.T) {
	// 0 ↔ 1, 2 → 0: el nodo 0 es el más central
	w := [][]float64{{0, 1, 1}, {1, 0, 0}, {0, 0, 0}}
	r, it := PageRank(w, 0.85, 200)
	s := r[0] + r[1] + r[2]
	if !near(s, 1, 1e-9) || !(r[0] > r[1] && r[1] > r[2]) || it >= 200 {
		t.Fatalf("pagerank %v (%d iter)", r, it)
	}
	if !near(r[2], 0.15/3, 1e-9) {
		t.Fatalf("nodo sin enlaces entrantes: %v", r[2])
	}
	if !near(Cosine(Vec{"x": 1, "y": 1}, Vec{"x": 1}), 1/math.Sqrt2, 1e-12) {
		t.Fatal("coseno")
	}
}

func TestSimHashAndSummary(t *testing.T) {
	a := "La plataforma cifra documentos confidenciales con claves derivadas del código de acceso personal y funciona sin conexión."
	b := strings.Replace(a, "confidenciales", "privados", 1)
	c := "Remoja las habichuelas rojas durante la noche y hiérvelas con canela, clavo dulce y leche de coco."
	sa, sb, sc := SimHash(TermVec(a)), SimHash(TermVec(b)), SimHash(TermVec(c))
	if !(SimHashSim(sa, sb) > SimHashSim(sa, sc)) || SimHashSim(sa, sa) != 1 {
		t.Fatalf("simhash %v %v", SimHashSim(sa, sb), SimHashSim(sa, sc))
	}
	md := "El cifrado protege los datos del usuario. El cifrado usa claves derivadas del código de acceso. Las claves del cifrado nunca salen del equipo del usuario. Hoy hace sol en la playa y comimos helado de fresa."
	sents, keys := Summary(md, IDF([]Vec{TermVec(md)}), 2, 3)
	if len(sents) != 2 || strings.Contains(strings.Join(sents, " "), "helado") || keys[0] != "cifrado" {
		t.Fatalf("resumen %q claves %v", sents, keys)
	}
}
