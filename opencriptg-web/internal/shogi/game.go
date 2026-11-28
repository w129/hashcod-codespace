package shogi

import (
	"errors"
	"fmt"
	"strings"
	"time"
)

// Salidas con ventaja (komaochi): quien da la ventaja (uwate) es gote, le faltan piezas y mueve primero.
var Handicaps = []struct {
	Key, Name, KIF, SFEN string
}{
	{"even", "Sin ventaja", "平手", StartSFEN},
	{"lance", "Sin lancero", "香落ち", "lnsgkgsn1/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1"},
	{"bishop", "Sin alfil", "角落ち", "lnsgkgsnl/1r7/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1"},
	{"rook", "Sin torre", "飛車落ち", "lnsgkgsnl/7b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1"},
	{"rook-lance", "Sin torre ni lancero", "飛香落ち", "lnsgkgsn1/7b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1"},
	{"two", "Sin torre ni alfil", "二枚落ち", "lnsgkgsnl/9/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1"},
	{"four", "Cuatro piezas", "四枚落ち", "1nsgkgsn1/9/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1"},
	{"six", "Seis piezas", "六枚落ち", "2sgkgs2/9/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1"},
}

// MaxMoves: límite de jugadas (regla de las partidas entre programas); al llegar, tablas.
const MaxMoves = 512

// Ending: cómo terminó una partida por decisión de un jugador (abandono o declaración de entrada de rey).
type Ending struct {
	Kind string `json:"kind"` // "resign" | "declare"
	By   string `json:"by"`   // "b" | "w"
}

// Record: la partida tal como se guarda: la posición inicial, las jugadas USI y, si la hay, la decisión que la terminó.
type Record struct {
	Start  string   `json:"start"`
	Moves  []string `json:"moves"`
	Ending *Ending  `json:"ending,omitempty"`
}

// HistoryItem: una jugada ya hecha, en las tres notaciones.
type HistoryItem struct {
	USI     string `json:"usi"`
	KIF     string `json:"kif"`
	Western string `json:"western"`
	Side    string `json:"side"`
	Check   bool   `json:"check"`
	Capture string `json:"capture,omitempty"`
	From    int    `json:"from"`
	To      int    `json:"to"`
}

// DeclareInfo: cómo va el bando que mueve respecto a la declaración de entrada de rey (regla de 27 puntos).
type DeclareInfo struct {
	Allowed     bool `json:"allowed"`
	KingInCamp  bool `json:"kingInCamp"`
	PiecesInCamp int `json:"piecesInCamp"`
	Points      int  `json:"points"`
	Need        int  `json:"need"`
}

// State: todo lo que la interfaz necesita para dibujar y jugar.
type State struct {
	Start   string           `json:"start"`
	SFEN    string           `json:"sfen"`
	Side    string           `json:"side"`
	Moves   int              `json:"moves"`
	Board   [81]string       `json:"board"`
	Hands   map[string][]int `json:"hands"` // por bando: [P, L, N, S, G, B, R]
	Legal   []string         `json:"legal"`
	Check   bool             `json:"check"`
	History []HistoryItem    `json:"history"`
	Status  string           `json:"status"` // playing | checkmate | nomoves | sennichite | perpetual | declare | resign | maxmoves
	Winner  string           `json:"winner"` // "b" | "w" | "" (tablas o en juego)
	Reason  string           `json:"reason"`
	Declare DeclareInfo      `json:"declare"`
	Repeats int              `json:"repeats"` // veces que ya apareció la posición actual (para avisar antes del sennichite)
}

// Game: una partida rehecha jugada a jugada.
type Game struct {
	Rec     Record
	Pos     *Position
	Keys    []uint64
	checks  []bool
	history []HistoryItem
	status  string
	winner  string
	reason  string
	repeats int
}

func sideName(c Color) string {
	if c == Black {
		return "sente (▲)"
	}
	return "gote (△)"
}

// Replay rehace la partida comprobando cada jugada. Una jugada ilegal o una jugada después del final es un error.
func Replay(rec Record) (*Game, error) {
	if rec.Start == "" {
		rec.Start = StartSFEN
	}
	p, err := ParseSFEN(rec.Start)
	if err != nil {
		return nil, err
	}
	p.Ply = 1
	g := &Game{Rec: rec, Pos: p, Keys: []uint64{p.Key}, checks: []bool{p.InCheck()}, status: "playing"}
	g.Rec.Start = p.SFEN()
	count := map[uint64]int{p.Key: 1}
	prevTo := -1
	for i, s := range rec.Moves {
		if g.status != "playing" {
			return nil, fmt.Errorf("la jugada %d llega después del final de la partida", i+1)
		}
		m, err := ParseUSI(s)
		if err != nil {
			return nil, err
		}
		legal := p.LegalMoves()
		ok := false
		for _, l := range legal {
			if l == m {
				ok = true
				break
			}
		}
		if !ok {
			return nil, fmt.Errorf("la jugada %d (%s) no es legal", i+1, s)
		}
		item := HistoryItem{USI: m.USI(), KIF: p.KIF(m, prevTo), Western: p.Western(m, legal), Side: p.Side.String(), From: int(m.From), To: int(m.To)}
		if !m.IsDrop() && p.Board[m.To] != 0 {
			item.Capture = string(sfenLetter[typeOf(p.Board[m.To]).Base()])
		}
		p.do(m)
		item.Check = p.InCheck()
		g.history = append(g.history, item)
		g.Keys = append(g.Keys, p.Key)
		g.checks = append(g.checks, item.Check)
		prevTo = int(m.To)
		count[p.Key]++
		if count[p.Key] >= 4 {
			g.sennichite(p.Key)
		} else if len(g.history) >= MaxMoves {
			g.status, g.reason = "maxmoves", fmt.Sprintf("Tablas: se llegó al límite de %d jugadas.", MaxMoves)
		}
	}
	g.repeats = count[p.Key]
	if g.status == "playing" && rec.Ending != nil {
		by := Black
		if rec.Ending.By == "w" {
			by = White
		}
		switch rec.Ending.Kind {
		case "resign":
			g.status, g.winner = "resign", by.Opp().String()
			g.reason = fmt.Sprintf("Abandona %s: gana %s.", sideName(by), sideName(by.Opp()))
		case "declare":
			info := p.Declaration()
			if by != p.Side || !info.Allowed {
				return nil, errors.New("la declaración de entrada de rey no cumple las condiciones")
			}
			g.status, g.winner = "declare", by.String()
			g.reason = fmt.Sprintf("Gana %s por entrada de rey: %d puntos con el rey en el campo rival.", sideName(by), info.Points)
		default:
			return nil, errors.New("final de partida desconocido")
		}
	}
	if g.status == "playing" && !p.hasLegalMove() {
		g.winner = p.Side.Opp().String()
		if p.InCheck() {
			g.status = "checkmate"
			g.reason = fmt.Sprintf("¡Jaque mate! Gana %s.", sideName(p.Side.Opp()))
			if n := len(rec.Moves); n > 0 && strings.HasPrefix(rec.Moves[n-1], "P*") {
				// No puede pasar: un peón soltado que da mate es ilegal y no llega aquí.
				return nil, errors.New("mate con peón soltado (uchifuzume)")
			}
		} else {
			g.status = "nomoves"
			g.reason = fmt.Sprintf("%s no tiene jugadas legales: gana %s.", strings.ToUpper(sideName(p.Side)[:1])+sideName(p.Side)[1:], sideName(p.Side.Opp()))
		}
	}
	return g, nil
}

// sennichite: la misma posición por cuarta vez. Tablas, salvo que un bando haya dado jaque en todas sus jugadas desde la
// primera vez: ese bando pierde (jaque perpetuo).
func (g *Game) sennichite(key uint64) {
	first := -1
	for i, k := range g.Keys {
		if k == key {
			first = i
			break
		}
	}
	n := len(g.Keys) - 1
	perpetual := [2]bool{true, true}
	any := [2]bool{}
	for i := first + 1; i <= n; i++ {
		// La posición i la dejó quien movió en la jugada i: el bando contrario al que mueve en ella.
		mover := Black
		if (i%2 == 1) == (g.firstSide() == White) {
			mover = White
		}
		any[mover] = true
		if !g.checks[i] {
			perpetual[mover] = false
		}
	}
	for c := Black; c <= White; c++ {
		if any[c] && perpetual[c] {
			g.status, g.winner = "perpetual", c.Opp().String()
			g.reason = fmt.Sprintf("Jaque perpetuo: %s repitió la posición dando jaque cada vez y pierde.", sideName(c))
			return
		}
	}
	g.status, g.reason = "sennichite", "Tablas por repetición (sennichite): la misma posición apareció cuatro veces."
}

func (g *Game) firstSide() Color {
	if strings.Contains(" "+g.Rec.Start+" ", " w ") {
		return White
	}
	return Black
}

// Declaration: ¿puede declarar el bando que mueve? (regla de 27 puntos de las partidas entre programas: rey en el campo rival,
// al menos 10 piezas propias allí, sin estar en jaque, y 28 puntos sente o 27 gote, contando 5 por torre y alfil y 1 por las
// demás, en el campo rival y en la mano).
func (p *Position) Declaration() DeclareInfo {
	me := p.Side
	info := DeclareInfo{Need: 28}
	if me == White {
		info.Need = 27
	}
	info.KingInCamp = inZone(me, rankOf(p.KingSq[me]))
	for sq, v := range p.Board {
		if v == 0 || colorOf(v) != me || typeOf(v) == King || !inZone(me, rankOf(sq)) {
			continue
		}
		info.PiecesInCamp++
		if b := typeOf(v).Base(); b == Bishop || b == Rook {
			info.Points += 5
		} else {
			info.Points++
		}
	}
	for t := Pawn; t <= Rook; t++ {
		w := 1
		if t == Bishop || t == Rook {
			w = 5
		}
		info.Points += int(p.Hand[me][t]) * w
	}
	info.Allowed = info.KingInCamp && info.PiecesInCamp >= 10 && info.Points >= info.Need && !p.InCheck()
	return info
}

// State arma lo que ve la interfaz.
func (g *Game) State() State {
	p := g.Pos
	st := State{Start: g.Rec.Start, SFEN: p.SFEN(), Side: p.Side.String(), Moves: len(g.history), History: g.history,
		Status: g.status, Winner: g.winner, Reason: g.reason, Check: p.InCheck(), Repeats: g.repeats, Legal: []string{}}
	if st.History == nil {
		st.History = []HistoryItem{}
	}
	for sq, v := range p.Board {
		if v == 0 {
			continue
		}
		t := typeOf(v)
		s := string(sfenLetter[t])
		if colorOf(v) == White {
			s = strings.ToLower(s)
		}
		if t.IsPromoted() {
			s = "+" + s
		}
		st.Board[sq] = s
	}
	st.Hands = map[string][]int{"b": make([]int, 7), "w": make([]int, 7)}
	for c := Black; c <= White; c++ {
		for t := Pawn; t <= Rook; t++ {
			st.Hands[c.String()][t-1] = int(p.Hand[c][t])
		}
	}
	if g.status == "playing" {
		for _, m := range p.LegalMoves() {
			st.Legal = append(st.Legal, m.USI())
		}
		st.Declare = p.Declaration()
	}
	return st
}

// KIFMeta: datos para la cabecera del archivo KIF.
type KIFMeta struct {
	Sente     string  `json:"sente"`
	Gote      string  `json:"gote"`
	StartedAt int64   `json:"startedAt"` // ms
	Times     []int64 `json:"times"`     // ms de cada jugada
}

// KIF escribe la partida completa como archivo KIF (lo abren los programas de shogi habituales).
func (g *Game) KIF(meta KIFMeta) string {
	var b strings.Builder
	b.WriteString("#KIF version=2.0 encoding=UTF-8\n")
	b.WriteString("# Hashcod Codespace · Shogi (将棋)\n")
	if meta.StartedAt > 0 {
		b.WriteString("開始日時：" + time.UnixMilli(meta.StartedAt).UTC().Format("2006/01/02 15:04:05") + "\n")
	}
	handicap := ""
	for _, h := range Handicaps {
		if h.SFEN == g.Rec.Start {
			handicap = h.KIF
		}
	}
	senteLabel, goteLabel := "先手", "後手"
	if handicap == "" {
		b.WriteString("# 開始局面 SFEN: " + g.Rec.Start + "\n")
	} else {
		b.WriteString("手合割：" + handicap + "\n")
		if handicap != "平手" {
			senteLabel, goteLabel = "下手", "上手"
		}
	}
	b.WriteString(senteLabel + "：" + meta.Sente + "\n")
	b.WriteString(goteLabel + "：" + meta.Gote + "\n")
	b.WriteString("手数----指手---------消費時間--\n")
	var total [2]int64
	prev := meta.StartedAt
	first := g.firstSide()
	for i, h := range g.history {
		var spent int64
		if i < len(meta.Times) && meta.Times[i] > 0 && prev > 0 && meta.Times[i] >= prev {
			spent = (meta.Times[i] - prev) / 1000
			prev = meta.Times[i]
		}
		side := int(first) ^ (i & 1)
		total[side] += spent
		t := total[side]
		b.WriteString(fmt.Sprintf("%4d %s   (%2d:%02d/%02d:%02d:%02d)\n", i+1, h.KIF, spent/60, spent%60, t/3600, (t/60)%60, t%60))
	}
	n := len(g.history)
	winnerLabel := func(w string) string {
		if w == "b" {
			return senteLabel
		}
		return goteLabel
	}
	switch g.status {
	case "resign":
		b.WriteString(fmt.Sprintf("%4d 投了\n", n+1))
		b.WriteString(fmt.Sprintf("まで%d手で%sの勝ち\n", n, winnerLabel(g.winner)))
	case "checkmate", "nomoves":
		b.WriteString(fmt.Sprintf("%4d 詰み\n", n+1))
		b.WriteString(fmt.Sprintf("まで%d手で%sの勝ち\n", n, winnerLabel(g.winner)))
	case "declare":
		b.WriteString(fmt.Sprintf("%4d 入玉勝ち\n", n+1))
		b.WriteString(fmt.Sprintf("まで%d手で%sの入玉勝ち\n", n, winnerLabel(g.winner)))
	case "sennichite":
		b.WriteString(fmt.Sprintf("%4d 千日手\n", n+1))
		b.WriteString(fmt.Sprintf("まで%d手で千日手\n", n))
	case "perpetual":
		b.WriteString(fmt.Sprintf("%4d 反則負け\n", n+1))
		b.WriteString(fmt.Sprintf("まで%d手で%sの反則勝ち（連続王手の千日手）\n", n, winnerLabel(g.winner)))
	case "maxmoves":
		b.WriteString(fmt.Sprintf("%4d 持将棋\n", n+1))
		b.WriteString(fmt.Sprintf("まで%d手で持将棋\n", n))
	}
	return b.String()
}
