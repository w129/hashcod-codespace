package shogi

import "testing"

// Números perft publicados de la posición inicial de shogi (30, 900, 25 470, 719 731).
func TestPerftStart(t *testing.T) {
	p, err := ParseSFEN(StartSFEN)
	if err != nil {
		t.Fatal(err)
	}
	want := []int{1, 30, 900, 25470, 719731}
	depth := 4
	if testing.Short() {
		depth = 3
	}
	for d := 1; d <= depth; d++ {
		if got := p.Perft(d); got != want[d] {
			t.Fatalf("perft(%d) = %d, quiero %d", d, got, want[d])
		}
	}
	if p.SFEN() != StartSFEN {
		t.Fatalf("SFEN cambió: %s", p.SFEN())
	}
}

// Posiciones de referencia: la de 593 jugadas legales (récord de drops) y «matsuri» (207 / 28 684 / 4 809 015).
func TestPerftReference(t *testing.T) {
	cases := []struct {
		sfen string
		want []int
	}{
		{"R8/2K1S1SSk/4B4/9/9/9/9/9/1L1L1L3 b RBGSNLP3g3n17p 1", []int{593}},
		{"l6nl/5+P1gk/2np1S3/p1p4Pp/3P2Sp1/1PPb2P1P/P5GS1/R8/LN4bKL w RGgsn5p 1", []int{207, 28684, 4809015}},
	}
	for _, c := range cases {
		p, err := ParseSFEN(c.sfen)
		if err != nil {
			t.Fatal(c.sfen, err)
		}
		for i, w := range c.want {
			if testing.Short() && i >= 2 {
				break
			}
			if got := p.Perft(i + 1); got != w {
				t.Fatalf("%s perft(%d) = %d, quiero %d", c.sfen, i+1, got, w)
			}
		}
		if p.SFEN() != c.sfen {
			t.Fatalf("SFEN ida y vuelta: %s", p.SFEN())
		}
	}
}
