package shogi

import (
	"strings"
	"testing"
	"time"
)

func legalSet(t *testing.T, sfen string) map[string]bool {
	t.Helper()
	p, err := ParseSFEN(sfen)
	if err != nil {
		t.Fatal(err)
	}
	out := map[string]bool{}
	for _, m := range p.LegalMoves() {
		out[m.USI()] = true
	}
	return out
}

func replay(t *testing.T, start string, moves string, end *Ending) *Game {
	t.Helper()
	g, err := Replay(Record{Start: start, Moves: strings.Fields(moves), Ending: end})
	if err != nil {
		t.Fatal(err)
	}
	return g
}

// Rey gote en 1a; el oro de 3b cubre 2a y 2b; la plata de 2c protege 1b.
const uchiSFEN = "8k/6G2/7S1/9/9/9/9/9/4K4 b GP 1"

func TestUchifuzume(t *testing.T) {
	l := legalSet(t, uchiSFEN)
	if l["P*1b"] {
		t.Fatal("P*1b daría mate con un peón soltado: debe ser ilegal (uchifuzume)")
	}
	if !l["G*1b"] {
		t.Fatal("G*1b (mate con oro soltado) debe ser legal")
	}
	g := replay(t, uchiSFEN, "G*1b", nil)
	if st := g.State(); st.Status != "checkmate" || st.Winner != "b" {
		t.Fatalf("G*1b debe ser mate: %+v", st.Status)
	}
	// Sin el oro, el peón soltado da jaque pero no mate: es legal.
	if !legalSet(t, "8k/9/7S1/9/9/9/9/9/4K4 b P 1")["P*1b"] {
		t.Fatal("un peón soltado que da jaque sin mate es legal")
	}
	// Empujar un peón que da mate sí es legal (solo el peón soltado está prohibido).
	g = replay(t, "8k/6G2/7SP/9/9/9/9/9/4K4 b - 1", "1c1b", nil)
	if g.State().Status != "checkmate" {
		t.Fatal("el mate con un peón que avanza es legal")
	}
}

func TestNifuAndDeadSquares(t *testing.T) {
	l := legalSet(t, "4k4/9/9/9/9/9/4P4/9/4K4 b PLN 1")
	if l["P*5e"] {
		t.Fatal("nifu: no se puede soltar un peón en una columna con otro peón propio sin promover")
	}
	if !l["P*4e"] {
		t.Fatal("P*4e debe ser legal")
	}
	for _, bad := range []string{"P*1a", "L*1a", "N*1a", "N*1b"} {
		if l[bad] {
			t.Fatalf("%s dejaría una pieza sin poder moverse", bad)
		}
	}
	if !l["N*1c"] || !l["L*1b"] {
		t.Fatal("N*1c y L*1b son legales")
	}
	// Peón en la penúltima fila: al llegar a la última, promoción obligatoria.
	l = legalSet(t, "k8/4P4/9/9/9/9/9/9/4K4 b - 1")
	if l["5b5a"] || !l["5b5a+"] {
		t.Fatal("un peón que llega a la última fila tiene que promover")
	}
	// Plata que entra en la zona: puede elegir.
	l = legalSet(t, "k8/9/9/4S4/9/9/9/9/4K4 b - 1")
	if !l["5d5c"] || !l["5d5c+"] {
		t.Fatal("la plata que entra en la zona elige si promueve")
	}
}

func TestSennichiteAndPerpetual(t *testing.T) {
	cycle := "5i5h 5a5b 5h5i 5b5a "
	g := replay(t, StartSFEN, strings.Repeat(cycle, 3), nil)
	if st := g.State(); st.Status != "sennichite" || st.Winner != "" {
		t.Fatalf("cuarta repetición sin jaques: tablas, no %s", st.Status)
	}
	if _, err := Replay(Record{Start: StartSFEN, Moves: strings.Fields(strings.Repeat(cycle, 3) + "7g7f")}); err == nil {
		t.Fatal("no se puede jugar después del sennichite")
	}
	g = replay(t, "8k/9/R8/9/9/9/9/9/4K4 b - 1", "9c9a 1a1b 9a9b 1b1a 9b9a 1a1b 9a9b 1b1a 9b9a 1a1b 9a9b 1b1a 9b9a", nil)
	if st := g.State(); st.Status != "perpetual" || st.Winner != "w" {
		t.Fatalf("sente dio jaque en cada jugada de la repetición: pierde. Estado %s, ganador %q", st.Status, st.Winner)
	}
}

func TestDeclaration(t *testing.T) {
	ok := "+P+P+P+P+P+P+P+P1/+R3K3+B/9/9/9/9/9/9/4k4 b 4G4S2N 1"
	p, err := ParseSFEN(ok)
	if err != nil {
		t.Fatal(err)
	}
	if d := p.Declaration(); !d.Allowed || d.Points != 28 || d.PiecesInCamp != 10 {
		t.Fatalf("debe poder declarar con 28 puntos y 10 piezas: %+v", d)
	}
	g := replay(t, ok, "", &Ending{Kind: "declare", By: "b"})
	if st := g.State(); st.Status != "declare" || st.Winner != "b" {
		t.Fatal("la declaración válida gana")
	}
	short := "+P+P+P+P+P+P+P2/+R3K3+B/9/9/9/9/9/9/4k4 b 4G4S2N 1"
	if _, err := Replay(Record{Start: short, Ending: &Ending{Kind: "declare", By: "b"}}); err == nil {
		t.Fatal("con 9 piezas en el campo rival no se puede declarar")
	}
}

func TestResignAndNotation(t *testing.T) {
	g := replay(t, StartSFEN, "7g7f 3c3d 8h2b+ 3a2b B*4e", &Ending{Kind: "resign", By: "w"})
	st := g.State()
	if st.Status != "resign" || st.Winner != "b" {
		t.Fatal("abandona gote: gana sente")
	}
	wantKIF := []string{"７六歩(77)", "３四歩(33)", "２二角成(88)", "同　銀(31)", "４五角打"}
	wantWest := []string{"P-7f", "P-3d", "Bx2b+", "Sx2b", "B*4e"}
	for i, h := range st.History {
		if h.KIF != wantKIF[i] || h.Western != wantWest[i] {
			t.Fatalf("jugada %d: %s / %s", i+1, h.KIF, h.Western)
		}
	}
	if st.History[2].Capture != "B" || st.History[3].Capture != "B" {
		t.Fatal("las capturas guardan el tipo base de la pieza capturada")
	}
	kif := g.KIF(KIFMeta{Sente: "Tú", Gote: "Hashcod IA", StartedAt: 1764288000000, Times: []int64{1764288003000, 1764288005000, 1764288010000, 1764288011000, 1764288020000}})
	for _, want := range []string{"手合割：平手", "先手：Tú", "   1 ７六歩(77)   ( 0:03/00:00:03)", "   4 同　銀(31)", "   6 投了", "まで5手で先手の勝ち"} {
		if !strings.Contains(kif, want) {
			t.Fatalf("falta %q en el KIF:\n%s", want, kif)
		}
	}
	if _, err := Replay(Record{Start: StartSFEN, Moves: []string{"7g7e"}}); err == nil {
		t.Fatal("una jugada ilegal se rechaza")
	}
}

func TestEngineFindsMate(t *testing.T) {
	p, _ := ParseSFEN(uchiSFEN)
	// Hay dos mates en 1 (G*1b y 2c2b+); P*1b no vale (uchifuzume).
	mates := func(m Move) bool {
		g, err := Replay(Record{Start: uchiSFEN, Moves: []string{m.USI()}})
		return err == nil && g.State().Status == "checkmate" && m.USI() != "P*1b"
	}
	line, ok := MateSearch(p, 5, 2*time.Second)
	if !ok || len(line) != 1 || !mates(line[0]) {
		t.Fatalf("el buscador de mates debe encontrar un mate en 1: %v %v", ok, line)
	}
	r, ok := Search(p, nil, Limits{MaxDepth: 4, Time: 2 * time.Second})
	if !ok || r.Mate != 1 || !mates(r.Move) {
		t.Fatalf("la búsqueda debe ver el mate en 1: %s mate=%d", r.Move.USI(), r.Mate)
	}
	// Mate en 3 (tsume) comprobado a mano: R*1b (protegida por el peón), el rey solo puede ir a 2a, S*3b es mate.
	const tsume3 = "8k/9/8P/9/9/9/9/9/4K4 b RS 1"
	p3, _ := ParseSFEN(tsume3)
	if _, ok := MateSearch(p3, 1, time.Second); ok {
		t.Fatal("esta posición no tiene mate en 1")
	}
	line3, ok := MateSearch(p3, 7, 3*time.Second)
	if !ok || len(line3) != 3 || line3[0].USI() != "R*1b" {
		t.Fatalf("mate en 3 esperado (R*1b …): %v", usiList(line3))
	}
	if g, err := Replay(Record{Start: tsume3, Moves: usiList(line3)}); err != nil || g.State().Status != "checkmate" {
		t.Fatalf("la línea %v debe terminar en mate", usiList(line3))
	}
	if r, ok := Search(p3, nil, Level(4, 1)); !ok || r.Move.USI() != "R*1b" || r.Mate != 3 {
		t.Fatalf("el nivel 4 debe jugar el mate en 3: %s mate=%d", r.Move.USI(), r.Mate)
	}
	// Cada nivel devuelve una jugada legal desde la salida.
	start, _ := ParseSFEN(StartSFEN)
	legal := map[Move]bool{}
	for _, m := range start.LegalMoves() {
		legal[m] = true
	}
	for lvl := 1; lvl <= 3; lvl++ {
		r, ok := Search(start, nil, Level(lvl, 7))
		if !ok || !legal[r.Move] {
			t.Fatalf("nivel %d: jugada no legal %s", lvl, r.Move.USI())
		}
	}
}

// La IA no regala material simple: con una torre colgando, la captura.
func TestEngineTakesHangingRook(t *testing.T) {
	p2, _ := ParseSFEN("4k4/9/9/9/4r4/9/9/9/B3K4 b - 1")
	r, ok := Search(p2, nil, Limits{MaxDepth: 4, Time: 2 * time.Second})
	if !ok || r.Move.USI() != "9i5e" && r.Move.USI() != "9i5e+" {
		t.Fatalf("el alfil debe capturar la torre de 5e: %s", r.Move.USI())
	}
}

func usiList(ms []Move) []string {
	out := make([]string, len(ms))
	for i, m := range ms {
		out[i] = m.USI()
	}
	return out
}
