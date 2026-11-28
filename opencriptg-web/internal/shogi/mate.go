package shogi

import "time"

// MateSearch busca un mate forzado (tsume): el bando que mueve da jaque en cada jugada suya y el rival responde con cualquier
// defensa legal. Profundiza 1, 3, 5… medias jugadas hasta maxPly o hasta que se acabe el tiempo. Devuelve la línea más corta
// encontrada (las respuestas del defensor son las que más alargan el mate dentro de esa profundidad).
func MateSearch(pos *Position, maxPly int, limit time.Duration) ([]Move, bool) {
	p := pos.Clone()
	m := &mater{p: p, deadline: time.Now().Add(limit), proven: map[mateKey]bool{}, refuted: map[mateKey]bool{}}
	for depth := 1; depth <= maxPly; depth += 2 {
		if line, ok := m.attack(depth); ok {
			return line, true
		}
		if m.stopped {
			break
		}
	}
	return nil, false
}

type mateKey struct {
	key   uint64
	depth int
}

type mater struct {
	p        *Position
	deadline time.Time
	nodes    int
	stopped  bool
	proven   map[mateKey]bool
	refuted  map[mateKey]bool
}

func (m *mater) out() bool {
	m.nodes++
	if m.nodes&511 == 0 && time.Now().After(m.deadline) {
		m.stopped = true
	}
	return m.stopped
}

// checks: las jugadas legales que dan jaque, primero capturas y piezas soltadas pegadas al rey.
func (m *mater) checks() []Move {
	p := m.p
	var out []Move
	king := p.KingSq[p.Side.Opp()]
	for _, mv := range p.LegalMoves() {
		if p.GivesCheck(mv) {
			out = append(out, mv)
		}
	}
	// Orden simple: las que caen cerca del rey y las capturas, antes.
	for i := 1; i < len(out); i++ {
		for j := i; j > 0 && mateOrder(p, out[j], king) > mateOrder(p, out[j-1], king); j-- {
			out[j], out[j-1] = out[j-1], out[j]
		}
	}
	return out
}

func mateOrder(p *Position, mv Move, king int) int {
	s := 10 - cheb(int(mv.To), king)
	if !mv.IsDrop() && p.Board[mv.To] != 0 {
		s += 6
	}
	if mv.Promote {
		s += 3
	}
	return s
}

func (m *mater) attack(depth int) ([]Move, bool) {
	if m.out() || depth <= 0 {
		return nil, false
	}
	k := mateKey{m.p.Key, depth}
	if m.refuted[k] {
		return nil, false
	}
	for _, mv := range m.checks() {
		u := m.p.do(mv)
		line, ok := m.defend(depth - 1)
		m.p.undo(mv, u)
		if m.stopped {
			return nil, false
		}
		if ok {
			return append([]Move{mv}, line...), true
		}
	}
	m.refuted[k] = true
	return nil, false
}

// defend: el defensor (en jaque) pierde si todas sus respuestas llevan a mate dentro de depth.
func (m *mater) defend(depth int) ([]Move, bool) {
	if m.out() {
		return nil, false
	}
	moves := m.p.LegalMoves()
	if len(moves) == 0 {
		return nil, true
	}
	if depth <= 0 {
		return nil, false
	}
	var longest []Move
	for _, mv := range moves {
		u := m.p.do(mv)
		line, ok := m.attack(depth - 1)
		m.p.undo(mv, u)
		if !ok {
			return nil, false
		}
		if longest == nil || len(line)+1 > len(longest) {
			longest = append([]Move{mv}, line...)
		}
	}
	return longest, true
}
