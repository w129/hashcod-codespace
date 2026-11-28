package shogi

// Movimientos de cada pieza, vistos desde sente (dr negativo = hacia adelante). Para gote se invierte dr: todas las piezas son
// simétricas de izquierda a derecha, así que basta con girar el sentido de avance.
type dir struct{ dr, dc int }

var (
	dN, dS, dE, dW     = dir{-1, 0}, dir{1, 0}, dir{0, 1}, dir{0, -1}
	dNE, dNW, dSE, dSW = dir{-1, 1}, dir{-1, -1}, dir{1, 1}, dir{1, -1}
	goldSteps          = []dir{dNW, dN, dNE, dW, dE, dS}
	allEight           = []dir{dNW, dN, dNE, dW, dE, dSW, dS, dSE}
	orthogonal         = []dir{dN, dS, dE, dW}
	diagonal           = []dir{dNE, dNW, dSE, dSW}
)

var stepDirs = [15][]dir{
	Pawn:      {dN},
	Knight:    {{-2, -1}, {-2, 1}},
	Silver:    {dNW, dN, dNE, dSW, dSE},
	Gold:      goldSteps,
	King:      allEight,
	ProPawn:   goldSteps,
	ProLance:  goldSteps,
	ProKnight: goldSteps,
	ProSilver: goldSteps,
	Horse:     orthogonal,
	Dragon:    diagonal,
}

var slideDirs = [15][]dir{
	Lance:  {dN},
	Bishop: diagonal,
	Rook:   orthogonal,
	Horse:  diagonal,
	Dragon: orthogonal,
}

func orient(d dir, c Color) dir {
	if c == White {
		return dir{-d.dr, d.dc}
	}
	return d
}

func onBoard(r, c int) bool { return r >= 0 && r < 9 && c >= 0 && c < 9 }

// slides dice si el tipo t de color c se desliza en la dirección d (ya orientada).
func slides(t PieceType, c Color, d dir) bool {
	for _, s := range slideDirs[t] {
		if orient(s, c) == d {
			return true
		}
	}
	return false
}

// attackedBy: ¿alguna pieza de «by» ataca la casilla sq?
func (p *Position) attackedBy(sq int, by Color) bool {
	r, c := rankOf(sq), sq%9
	for t := Pawn; t <= Dragon; t++ {
		want := mk(by, t)
		for _, d := range stepDirs[t] {
			o := orient(d, by)
			rr, cc := r-o.dr, c-o.dc
			if onBoard(rr, cc) && p.Board[sqOf(rr, cc)] == want {
				return true
			}
		}
	}
	for _, d := range allEight {
		rr, cc := r-d.dr, c-d.dc
		for onBoard(rr, cc) {
			v := p.Board[sqOf(rr, cc)]
			if v != 0 {
				if colorOf(v) == by && slides(typeOf(v), by, d) {
					return true
				}
				break
			}
			rr, cc = rr-d.dr, cc-d.dc
		}
	}
	return false
}

// InCheck: ¿el bando que mueve está en jaque?
func (p *Position) InCheck() bool { return p.attackedBy(p.KingSq[p.Side], p.Side.Opp()) }

// Move: From = -1 en una pieza soltada desde la mano (Drop dice cuál).
type Move struct {
	From    int8
	To      int8
	Drop    PieceType
	Promote bool
}

func (m Move) IsDrop() bool { return m.From < 0 }

type undo struct {
	captured int8
	key      uint64
	king     [2]int
}

// do hace la jugada (sin comprobar que sea legal) y devuelve lo necesario para deshacerla.
func (p *Position) do(m Move) undo {
	u := undo{key: p.Key, king: p.KingSq}
	me := p.Side
	if m.IsDrop() {
		n := p.Hand[me][m.Drop]
		p.Key ^= zHand[me][m.Drop][n] ^ zHand[me][m.Drop][n-1]
		p.Hand[me][m.Drop] = n - 1
		v := mk(me, m.Drop)
		p.Board[m.To] = v
		p.Key ^= zBoard[m.To][int(v)+14]
	} else {
		v := p.Board[m.From]
		cap := p.Board[m.To]
		u.captured = cap
		p.Key ^= zBoard[m.From][int(v)+14]
		p.Board[m.From] = 0
		if cap != 0 {
			p.Key ^= zBoard[m.To][int(cap)+14]
			bt := typeOf(cap).Base()
			n := p.Hand[me][bt]
			p.Key ^= zHand[me][bt][n] ^ zHand[me][bt][n+1]
			p.Hand[me][bt] = n + 1
		}
		if m.Promote {
			v = mk(me, typeOf(v).Promoted())
		}
		p.Board[m.To] = v
		p.Key ^= zBoard[m.To][int(v)+14]
		if typeOf(v) == King {
			p.KingSq[me] = int(m.To)
		}
	}
	p.Side = me.Opp()
	p.Key ^= zSide
	p.Ply++
	return u
}

func (p *Position) undo(m Move, u undo) {
	p.Side = p.Side.Opp()
	p.Ply--
	me := p.Side
	if m.IsDrop() {
		p.Board[m.To] = 0
		p.Hand[me][m.Drop]++
	} else {
		v := p.Board[m.To]
		if m.Promote {
			v = mk(me, typeOf(v).Base())
		}
		p.Board[m.From] = v
		p.Board[m.To] = u.captured
		if u.captured != 0 {
			p.Hand[me][typeOf(u.captured).Base()]--
		}
	}
	p.Key = u.key
	p.KingSq = u.king
}

// pseudo genera todas las jugadas que respetan el movimiento de cada pieza, la promoción, nifu y las filas prohibidas de las
// piezas soltadas, sin mirar todavía si dejan al propio rey en jaque.
func (p *Position) pseudo(out []Move) []Move {
	me := p.Side
	for sq := 0; sq < 81; sq++ {
		v := p.Board[sq]
		if v == 0 || colorOf(v) != me {
			continue
		}
		t := typeOf(v)
		r, c := rankOf(sq), sq%9
		add := func(to int) {
			tr := rankOf(to)
			canPro := t.CanPromote() && (inZone(me, r) || inZone(me, tr))
			must := false
			switch t {
			case Pawn, Lance:
				must = rowsFromEnd(me, tr) == 1
			case Knight:
				must = rowsFromEnd(me, tr) <= 2
			}
			if canPro {
				out = append(out, Move{From: int8(sq), To: int8(to), Promote: true})
			}
			if !must {
				out = append(out, Move{From: int8(sq), To: int8(to)})
			}
		}
		for _, d := range stepDirs[t] {
			o := orient(d, me)
			rr, cc := r+o.dr, c+o.dc
			if !onBoard(rr, cc) {
				continue
			}
			to := sqOf(rr, cc)
			if w := p.Board[to]; w == 0 || colorOf(w) != me {
				add(to)
			}
		}
		for _, d := range slideDirs[t] {
			o := orient(d, me)
			rr, cc := r+o.dr, c+o.dc
			for onBoard(rr, cc) {
				to := sqOf(rr, cc)
				w := p.Board[to]
				if w != 0 && colorOf(w) == me {
					break
				}
				add(to)
				if w != 0 {
					break
				}
				rr, cc = rr+o.dr, cc+o.dc
			}
		}
	}
	var pawnFile [9]bool
	if p.Hand[me][Pawn] > 0 {
		own := mk(me, Pawn)
		for sq := 0; sq < 81; sq++ {
			if p.Board[sq] == own {
				pawnFile[sq%9] = true
			}
		}
	}
	for t := Pawn; t <= Rook; t++ {
		if p.Hand[me][t] == 0 {
			continue
		}
		for sq := 0; sq < 81; sq++ {
			if p.Board[sq] != 0 {
				continue
			}
			left := rowsFromEnd(me, rankOf(sq))
			if (t == Pawn || t == Lance) && left == 1 || t == Knight && left <= 2 || t == Pawn && pawnFile[sq%9] {
				continue
			}
			out = append(out, Move{From: -1, To: int8(sq), Drop: t})
		}
	}
	return out
}

// legalAfterDo: con la jugada ya hecha, ¿quedó el rey de quien movió fuera de jaque? (y, en un peón soltado que da mate, uchifuzume)
func (p *Position) legalAfterDo(m Move) bool {
	mover := p.Side.Opp()
	if p.attackedBy(p.KingSq[mover], p.Side) {
		return false
	}
	if m.IsDrop() && m.Drop == Pawn {
		// Uchifuzume: un peón soltado no puede dar jaque mate. Solo puede dar jaque si queda justo delante del rey rival.
		ahead := int(m.To) - 9
		if mover == White {
			ahead = int(m.To) + 9
		}
		if ahead == p.KingSq[p.Side] && !p.hasLegalMove() {
			return false
		}
	}
	return true
}

// LegalMoves devuelve todas las jugadas legales del bando que mueve.
func (p *Position) LegalMoves() []Move {
	cand := p.pseudo(make([]Move, 0, 160))
	out := cand[:0]
	for _, m := range cand {
		u := p.do(m)
		ok := p.legalAfterDo(m)
		p.undo(m, u)
		if ok {
			out = append(out, m)
		}
	}
	return out
}

// hasLegalMove: ¿le queda alguna jugada legal al bando que mueve? (para el mate y el uchifuzume, sin generar la lista entera)
func (p *Position) hasLegalMove() bool {
	cand := p.pseudo(make([]Move, 0, 160))
	for _, m := range cand {
		u := p.do(m)
		ok := !p.attackedBy(p.KingSq[p.Side.Opp()], p.Side)
		if ok && m.IsDrop() && m.Drop == Pawn {
			ok = p.legalAfterDo(m)
		}
		p.undo(m, u)
		if ok {
			return true
		}
	}
	return false
}

// IsLegal comprueba una jugada concreta.
func (p *Position) IsLegal(m Move) bool {
	for _, l := range p.LegalMoves() {
		if l == m {
			return true
		}
	}
	return false
}

// GivesCheck: ¿la jugada deja en jaque al rival?
func (p *Position) GivesCheck(m Move) bool {
	u := p.do(m)
	chk := p.InCheck()
	p.undo(m, u)
	return chk
}

// Perft cuenta las posiciones a una profundidad (para comprobar el generador con los números conocidos).
func (p *Position) Perft(depth int) int {
	if depth == 0 {
		return 1
	}
	moves := p.LegalMoves()
	if depth == 1 {
		return len(moves)
	}
	n := 0
	for _, m := range moves {
		u := p.do(m)
		n += p.Perft(depth - 1)
		p.undo(m, u)
	}
	return n
}
