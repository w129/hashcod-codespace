package shogi

import (
	"math/rand"
	"sort"
	"time"
)

const (
	infScore  = 1 << 20
	mateScore = 1 << 18
	mateBound = mateScore - 1024
	maxPly    = 96
)

// Limits: hasta qué profundidad y durante cuánto tiempo pensar, y cuánto «ruido» añadir a la raíz (los niveles bajos juegan
// jugadas razonables pero no siempre la mejor).
type Limits struct {
	MaxDepth int
	Time     time.Duration
	Noise    int
	Seed     int64
	MateFirst time.Duration // buscar antes un mate forzado (solo jaques) durante este tiempo
}

// Result: la jugada elegida y lo que vio el motor.
type Result struct {
	Move  Move
	Score int
	Depth int
	Nodes int
	PV    []Move
	Mate  int // >0: mate a favor en N jugadas (medias); <0: mate en contra
}

type ttEntry struct {
	key   uint64
	move  Move
	score int32
	depth int8
	flag  int8
}

const (
	ttExact = 1
	ttLower = 2
	ttUpper = 3
	ttSize  = 1 << 18
)

type searcher struct {
	p        *Position
	tt       []ttEntry
	killers  [maxPly][2]Move
	history  [2][15][81]int
	nodes    int
	deadline time.Time
	stopped  bool
	path     []uint64 // claves de la partida y de la línea que se está mirando (para la repetición)
}

func (s *searcher) timeUp() bool {
	if s.stopped {
		return true
	}
	if s.nodes&1023 == 0 && !s.deadline.IsZero() && time.Now().After(s.deadline) {
		s.stopped = true
	}
	return s.stopped
}

func (s *searcher) repeated() bool {
	k := s.p.Key
	n := len(s.path)
	// Misma posición con el mismo bando al turno: cada 2 medias jugadas hacia atrás.
	for i := n - 3; i >= 0; i -= 2 {
		if s.path[i] == k {
			return true
		}
	}
	return false
}

func (s *searcher) moveScore(m Move, ttMove Move, ply int) int {
	if m == ttMove {
		return 1 << 24
	}
	p := s.p
	if !m.IsDrop() {
		if cap := p.Board[m.To]; cap != 0 {
			return 1<<22 + pieceValue[typeOf(cap)]*16 - pieceValue[typeOf(p.Board[m.From])]
		}
		if m.Promote {
			return 1<<21 + pieceValue[typeOf(p.Board[m.From]).Promoted()]
		}
	}
	if ply < maxPly {
		if m == s.killers[ply][0] {
			return 1 << 20
		}
		if m == s.killers[ply][1] {
			return 1<<20 - 1
		}
	}
	t := m.Drop
	if !m.IsDrop() {
		t = typeOf(p.Board[m.From])
	}
	return s.history[p.Side][t][m.To]
}

func (s *searcher) order(moves []Move, ttMove Move, ply int) {
	scores := make([]int, len(moves))
	for i, m := range moves {
		scores[i] = s.moveScore(m, ttMove, ply)
	}
	sort.Sort(byScore{moves, scores})
}

type byScore struct {
	m []Move
	s []int
}

func (b byScore) Len() int           { return len(b.m) }
func (b byScore) Less(i, j int) bool { return b.s[i] > b.s[j] }
func (b byScore) Swap(i, j int)      { b.m[i], b.m[j] = b.m[j], b.m[i]; b.s[i], b.s[j] = b.s[j], b.s[i] }

// captures: solo capturas en el tablero (para la búsqueda de reposo).
func (p *Position) captures(out []Move) []Move {
	all := p.pseudoBoard(out)
	res := all[:0]
	for _, m := range all {
		if p.Board[m.To] != 0 {
			res = append(res, m)
		}
	}
	return res
}

// pseudoBoard: las jugadas de piezas del tablero (sin soltar desde la mano).
func (p *Position) pseudoBoard(out []Move) []Move {
	saved := p.Hand[p.Side]
	p.Hand[p.Side] = [8]int8{}
	out = p.pseudo(out)
	p.Hand[p.Side] = saved
	return out
}

func toTT(score, ply int) int32 {
	if score > mateBound {
		return int32(score + ply)
	}
	if score < -mateBound {
		return int32(score - ply)
	}
	return int32(score)
}

func fromTT(score int32, ply int) int {
	v := int(score)
	if v > mateBound {
		return v - ply
	}
	if v < -mateBound {
		return v + ply
	}
	return v
}

func (s *searcher) quiesce(alpha, beta, ply, qdepth int) int {
	s.nodes++
	if s.timeUp() {
		return 0
	}
	p := s.p
	inCheck := p.InCheck()
	if !inCheck {
		stand := p.Evaluate()
		if stand >= beta {
			return stand
		}
		if stand > alpha {
			alpha = stand
		}
		if qdepth >= 8 || ply >= maxPly-1 {
			return stand
		}
	} else if qdepth >= 8 || ply >= maxPly-1 {
		return p.Evaluate()
	}
	var moves []Move
	if inCheck {
		moves = p.pseudo(make([]Move, 0, 160))
	} else {
		moves = p.captures(make([]Move, 0, 64))
	}
	s.order(moves, Move{From: -2}, ply)
	legal := 0
	for _, m := range moves {
		u := p.do(m)
		if !p.legalAfterDo(m) {
			p.undo(m, u)
			continue
		}
		legal++
		sc := -s.quiesce(-beta, -alpha, ply+1, qdepth+1)
		p.undo(m, u)
		if s.stopped {
			return 0
		}
		if sc >= beta {
			return sc
		}
		if sc > alpha {
			alpha = sc
		}
	}
	if inCheck && legal == 0 {
		return -mateScore + ply
	}
	return alpha
}

func (s *searcher) negamax(depth, alpha, beta, ply int, allowNull bool) int {
	p := s.p
	if ply > 0 {
		s.nodes++
		if s.timeUp() {
			return 0
		}
		if s.repeated() {
			return 0
		}
	}
	inCheck := p.InCheck()
	if inCheck && ply < maxPly-8 {
		depth++
	}
	if depth <= 0 {
		return s.quiesce(alpha, beta, ply, 0)
	}
	if ply >= maxPly-1 {
		return p.Evaluate()
	}
	origAlpha := alpha
	e := &s.tt[p.Key&(ttSize-1)]
	ttMove := Move{From: -2}
	if e.key == p.Key {
		ttMove = e.move
		if ply > 0 && int(e.depth) >= depth {
			v := fromTT(e.score, ply)
			switch {
			case e.flag == ttExact:
				return v
			case e.flag == ttLower && v >= beta:
				return v
			case e.flag == ttUpper && v <= alpha:
				return v
			}
		}
	}
	// Movimiento nulo: si incluso pasando el turno sigo por encima de beta, esta rama no hace falta mirarla entera.
	if allowNull && !inCheck && depth >= 3 && ply > 0 && beta < mateBound && p.Evaluate() >= beta {
		p.Side = p.Side.Opp()
		p.Key ^= zSide
		s.path = append(s.path, p.Key)
		v := -s.negamax(depth-3, -beta, -beta+1, ply+1, false)
		s.path = s.path[:len(s.path)-1]
		p.Side = p.Side.Opp()
		p.Key ^= zSide
		if s.stopped {
			return 0
		}
		if v >= beta && v < mateBound {
			return v
		}
	}
	moves := p.pseudo(make([]Move, 0, 192))
	s.order(moves, ttMove, ply)
	best, bestMove, legal := -infScore, Move{From: -2}, 0
	for _, m := range moves {
		quiet := m.IsDrop() || (p.Board[m.To] == 0 && !m.Promote)
		u := p.do(m)
		if !p.legalAfterDo(m) {
			p.undo(m, u)
			continue
		}
		legal++
		s.path = append(s.path, p.Key)
		var v int
		if legal == 1 {
			v = -s.negamax(depth-1, -beta, -alpha, ply+1, true)
		} else {
			r := 0
			if depth >= 3 && legal > 4 && quiet && !inCheck && !p.InCheck() {
				r = 1
				if legal > 12 && depth >= 5 {
					r = 2
				}
			}
			v = -s.negamax(depth-1-r, -alpha-1, -alpha, ply+1, true)
			if v > alpha && (r > 0 || v < beta) {
				v = -s.negamax(depth-1, -beta, -alpha, ply+1, true)
			}
		}
		s.path = s.path[:len(s.path)-1]
		p.undo(m, u)
		if s.stopped {
			return 0
		}
		if v > best {
			best, bestMove = v, m
		}
		if v > alpha {
			alpha = v
		}
		if alpha >= beta {
			if quiet && ply < maxPly {
				if s.killers[ply][0] != m {
					s.killers[ply][1] = s.killers[ply][0]
					s.killers[ply][0] = m
				}
				t := m.Drop
				if !m.IsDrop() {
					t = typeOf(p.Board[m.From])
				}
				s.history[p.Side][t][m.To] += depth * depth
			}
			break
		}
	}
	if legal == 0 {
		// En shogi, quedarse sin jugadas legales es perder (con o sin jaque).
		return -mateScore + ply
	}
	flag := int8(ttExact)
	if best <= origAlpha {
		flag = ttUpper
	} else if best >= beta {
		flag = ttLower
	}
	*e = ttEntry{key: p.Key, move: bestMove, score: toTT(best, ply), depth: int8(depth), flag: flag}
	return best
}

func (s *searcher) pv(first Move, max int) []Move {
	line := []Move{first}
	var undos []undo
	p := s.p
	undos = append(undos, p.do(first))
	seen := map[uint64]bool{p.Key: true}
	for len(line) < max {
		e := s.tt[p.Key&(ttSize-1)]
		if e.key != p.Key || e.move.From == -2 || !p.IsLegal(e.move) {
			break
		}
		line = append(line, e.move)
		undos = append(undos, p.do(e.move))
		if seen[p.Key] {
			break
		}
		seen[p.Key] = true
	}
	for i := len(line) - 1; i >= 0; i-- {
		p.undo(line[i], undos[i])
	}
	return line
}

// Search elige la mejor jugada. history son las claves de las posiciones anteriores de la partida (para no repetir sin querer).
func Search(pos *Position, history []uint64, lim Limits) (Result, bool) {
	p := pos.Clone()
	root := p.LegalMoves()
	if len(root) == 0 {
		return Result{}, false
	}
	start := time.Now()
	if lim.MateFirst > 0 {
		if line, ok := MateSearch(p, 9, lim.MateFirst); ok {
			return Result{Move: line[0], Score: mateScore - len(line), Depth: len(line), PV: line, Mate: len(line)}, true
		}
	}
	s := &searcher{p: p, tt: make([]ttEntry, ttSize)}
	s.path = append(append([]uint64{}, history...), p.Key)
	if lim.Time > 0 {
		s.deadline = start.Add(lim.Time)
	}
	if lim.MaxDepth <= 0 {
		lim.MaxDepth = 64
	}
	rng := rand.New(rand.NewSource(lim.Seed))
	best := Result{Move: root[0]}
	if lim.Noise > 0 {
		// Niveles bajos: cada jugada de la raíz se valora con su ventana completa y se le suma ruido.
		depth := lim.MaxDepth
		bestV := -infScore
		for _, m := range root {
			u := p.do(m)
			s.path = append(s.path, p.Key)
			v := -s.negamax(depth-1, -infScore, infScore, 1, true)
			s.path = s.path[:len(s.path)-1]
			p.undo(m, u)
			if v < mateBound && v > -mateBound {
				v += rng.Intn(2*lim.Noise+1) - lim.Noise
			}
			if v > bestV {
				bestV = v
				best = Result{Move: m, Score: v, Depth: depth}
			}
		}
		best.Nodes = s.nodes
		best.PV = []Move{best.Move}
		return finishResult(best), true
	}
	for depth := 1; depth <= lim.MaxDepth; depth++ {
		alpha, beta := -infScore, infScore
		v := s.negamax(depth, alpha, beta, 0, false)
		if s.stopped && depth > 1 {
			break
		}
		e := s.tt[p.Key&(ttSize-1)]
		if e.key == p.Key && p.IsLegal(e.move) {
			best = Result{Move: e.move, Score: v, Depth: depth, Nodes: s.nodes, PV: s.pv(e.move, 12)}
		}
		if v > mateBound || v < -mateBound {
			break
		}
		// No empezar otra iteración si ya se gastó más de la mitad del tiempo: casi seguro no acabaría.
		if lim.Time > 0 && time.Since(start) > lim.Time/2 {
			break
		}
	}
	best.Nodes = s.nodes
	return finishResult(best), true
}

func finishResult(r Result) Result {
	if r.Score > mateBound {
		r.Mate = mateScore - r.Score
	} else if r.Score < -mateBound {
		r.Mate = -(mateScore + r.Score)
	}
	return r
}

// Level devuelve los límites de cada nivel de la IA (1 principiante … 5 maestro).
func Level(n int, seed int64) Limits {
	switch n {
	case 1:
		return Limits{MaxDepth: 1, Noise: 260, Seed: seed}
	case 2:
		return Limits{MaxDepth: 2, Noise: 90, Seed: seed, Time: 2 * time.Second}
	case 3:
		return Limits{MaxDepth: 5, Time: 1500 * time.Millisecond, Seed: seed}
	case 4:
		return Limits{MaxDepth: 10, Time: 3500 * time.Millisecond, Seed: seed, MateFirst: 400 * time.Millisecond}
	default:
		return Limits{MaxDepth: 24, Time: 7 * time.Second, Seed: seed, MateFirst: 1200 * time.Millisecond}
	}
}
