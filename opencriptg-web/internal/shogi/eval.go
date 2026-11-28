package shogi

// Valores de las piezas (en el tablero y en la mano; en la mano valen un poco más porque se pueden soltar en cualquier sitio).
var pieceValue = [15]int{0, 90, 315, 405, 495, 540, 855, 990, 0, 540, 540, 540, 540, 945, 1395}
var handValue = [8]int{0, 100, 350, 450, 550, 600, 950, 1100}

func cheb(a, b int) int {
	dr, dc := rankOf(a)-rankOf(b), a%9-b%9
	if dr < 0 {
		dr = -dr
	}
	if dc < 0 {
		dc = -dc
	}
	if dr > dc {
		return dr
	}
	return dc
}

// Evaluate devuelve la valoración desde el punto de vista del bando que mueve: material, piezas en mano, la guardia del rey
// (oros y platas cerca de él), las piezas rivales que lo rodean y el avance de los peones.
func (p *Position) Evaluate() int {
	var score [2]int
	for sq, v := range p.Board {
		if v == 0 {
			continue
		}
		t, c := typeOf(v), colorOf(v)
		score[c] += pieceValue[t]
		if t == King {
			// Un rey que sale de su campo sin necesidad queda expuesto.
			if adv := 9 - rowsFromEnd(c.Opp(), rankOf(sq)); adv < 7 {
				score[c] -= (7 - adv) * 12
			}
			continue
		}
		own, rival := p.KingSq[c], p.KingSq[c.Opp()]
		switch t {
		case Gold, Silver, ProPawn, ProLance, ProKnight, ProSilver:
			if d := cheb(sq, own); d == 1 {
				score[c] += 38
			} else if d == 2 {
				score[c] += 18
			}
		case Pawn:
			score[c] += (9 - rowsFromEnd(c, rankOf(sq))) * 3
		}
		// Presión sobre el rey rival.
		if t != Pawn {
			if d := cheb(sq, rival); d == 1 {
				score[c] += 45
			} else if d == 2 {
				score[c] += 22
			}
		}
	}
	for c := 0; c < 2; c++ {
		for t := Pawn; t <= Rook; t++ {
			score[c] += int(p.Hand[c][t]) * handValue[t]
		}
	}
	return score[p.Side] - score[p.Side.Opp()]
}
