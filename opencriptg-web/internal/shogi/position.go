// Package shogi es el motor de Shogi (将棋) de Hashcod: reglas completas, notación (SFEN, USI, KIF y occidental), una IA de
// búsqueda alfa-beta y un buscador de mates. Es propio: el diseño (USI/SFEN, búsqueda iterativa, df-pn para mates) sigue las
// ideas públicas de motores como rshogi (github.com/SH11235/rshogi, GPL-3.0), pero no copia su código.
package shogi

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
)

// Color: Black es sente (▲, mueve primero, abajo), White es gote (△, arriba).
type Color int8

const (
	Black Color = 0
	White Color = 1
)

func (c Color) Opp() Color { return c ^ 1 }
func (c Color) String() string {
	if c == Black {
		return "b"
	}
	return "w"
}

// PieceType: 1–8 sin promover, 9–14 promovidas.
type PieceType int8

const (
	NoType PieceType = iota
	Pawn
	Lance
	Knight
	Silver
	Gold
	Bishop
	Rook
	King
	ProPawn
	ProLance
	ProKnight
	ProSilver
	Horse
	Dragon
)

var promoteOf = [15]PieceType{Pawn: ProPawn, Lance: ProLance, Knight: ProKnight, Silver: ProSilver, Bishop: Horse, Rook: Dragon}
var baseOf = [15]PieceType{0, Pawn, Lance, Knight, Silver, Gold, Bishop, Rook, King, Pawn, Lance, Knight, Silver, Bishop, Rook}

func (t PieceType) CanPromote() bool  { return promoteOf[t] != 0 }
func (t PieceType) Promoted() PieceType { return promoteOf[t] }
func (t PieceType) Base() PieceType     { return baseOf[t] }
func (t PieceType) IsPromoted() bool    { return t >= ProPawn }

// Una casilla del tablero guarda un int8: 0 vacía, +tipo para sente, -tipo para gote.
func mk(c Color, t PieceType) int8 {
	if c == Black {
		return int8(t)
	}
	return -int8(t)
}
func typeOf(p int8) PieceType {
	if p < 0 {
		return PieceType(-p)
	}
	return PieceType(p)
}
func colorOf(p int8) Color {
	if p < 0 {
		return White
	}
	return Black
}

// Casillas: sq = fila*9 + columna. Fila 0 es la «a» (arriba, campo de gote); columna 0 es la columna 9 (izquierda vista desde
// sente). Así el orden coincide con el de SFEN.
func sqOf(r, c int) int { return r*9 + c }
func fileOf(sq int) int  { return 9 - sq%9 }
func rankOf(sq int) int  { return sq / 9 }

// Zona de promoción: las tres filas del campo rival.
func inZone(c Color, r int) bool {
	if c == Black {
		return r <= 2
	}
	return r >= 6
}

// Filas desde el fondo rival: 1 = la última (donde un peón o lancero ya no se mueve).
func rowsFromEnd(c Color, r int) int {
	if c == Black {
		return r + 1
	}
	return 9 - r
}

// Position: el tablero, las piezas en mano (por tipo base 1–7), el turno y el número de jugada.
type Position struct {
	Board  [81]int8
	Hand   [2][8]int8
	Side   Color
	Ply    int
	Key    uint64
	KingSq [2]int
}

// SFEN de las salidas.
const StartSFEN = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1"

var sfenLetter = [15]byte{0, 'P', 'L', 'N', 'S', 'G', 'B', 'R', 'K', 'P', 'L', 'N', 'S', 'B', 'R'}

func letterType(b byte) PieceType {
	switch b {
	case 'P':
		return Pawn
	case 'L':
		return Lance
	case 'N':
		return Knight
	case 'S':
		return Silver
	case 'G':
		return Gold
	case 'B':
		return Bishop
	case 'R':
		return Rook
	case 'K':
		return King
	}
	return NoType
}

// ParseSFEN lee una posición SFEN y comprueba que sea jugable: un rey por bando, peones y piezas que no queden sin poder
// moverse, sin dos peones en una columna y sin más piezas de las que tiene el juego.
func ParseSFEN(s string) (*Position, error) {
	f := strings.Fields(strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(s), "sfen ")))
	if len(f) < 3 {
		return nil, errors.New("SFEN incompleto: faltan el tablero, el turno o las piezas en mano")
	}
	p := &Position{KingSq: [2]int{-1, -1}, Ply: 1}
	rows := strings.Split(f[0], "/")
	if len(rows) != 9 {
		return nil, errors.New("SFEN: el tablero debe tener 9 filas")
	}
	for r, row := range rows {
		c, promo := 0, false
		for i := 0; i < len(row); i++ {
			ch := row[i]
			switch {
			case ch >= '1' && ch <= '9':
				if promo {
					return nil, errors.New("SFEN: «+» antes de un número")
				}
				c += int(ch - '0')
			case ch == '+':
				promo = true
			default:
				up := ch &^ 0x20
				t := letterType(up)
				if t == NoType {
					return nil, fmt.Errorf("SFEN: pieza desconocida «%c»", ch)
				}
				if promo {
					if !t.CanPromote() {
						return nil, fmt.Errorf("SFEN: «%c» no se puede promover", ch)
					}
					t = t.Promoted()
				}
				if c >= 9 {
					return nil, fmt.Errorf("SFEN: la fila %d tiene más de 9 casillas", r+1)
				}
				col := Black
				if ch >= 'a' {
					col = White
				}
				p.Board[sqOf(r, c)] = mk(col, t)
				if t == King {
					if p.KingSq[col] >= 0 {
						return nil, errors.New("SFEN: un bando tiene dos reyes")
					}
					p.KingSq[col] = sqOf(r, c)
				}
				c++
				promo = false
			}
		}
		if c != 9 {
			return nil, fmt.Errorf("SFEN: la fila %d no tiene 9 casillas", r+1)
		}
	}
	if p.KingSq[Black] < 0 || p.KingSq[White] < 0 {
		return nil, errors.New("SFEN: cada bando necesita su rey")
	}
	switch f[1] {
	case "b":
		p.Side = Black
	case "w":
		p.Side = White
	default:
		return nil, errors.New("SFEN: el turno debe ser «b» o «w»")
	}
	if f[2] != "-" {
		n := 0
		for i := 0; i < len(f[2]); i++ {
			ch := f[2][i]
			if ch >= '0' && ch <= '9' {
				n = n*10 + int(ch-'0')
				continue
			}
			t := letterType(ch &^ 0x20)
			if t == NoType || t == King {
				return nil, fmt.Errorf("SFEN: pieza en mano no válida «%c»", ch)
			}
			if n == 0 {
				n = 1
			}
			col := Black
			if ch >= 'a' {
				col = White
			}
			if n > 18 {
				return nil, errors.New("SFEN: demasiadas piezas en mano")
			}
			p.Hand[col][t] += int8(n)
			n = 0
		}
	}
	if len(f) >= 4 {
		if n, err := strconv.Atoi(f[3]); err == nil && n > 0 {
			p.Ply = n
		}
	}
	if err := p.validate(); err != nil {
		return nil, err
	}
	p.Key = p.computeKey()
	return p, nil
}

var pieceTotals = [8]int{0, 18, 4, 4, 4, 4, 2, 2}

func (p *Position) validate() error {
	var count [8]int
	for sq, v := range p.Board {
		if v == 0 {
			continue
		}
		t, c := typeOf(v), colorOf(v)
		if t != King {
			count[t.Base()]++
		}
		r := rankOf(sq)
		switch t {
		case Pawn, Lance:
			if rowsFromEnd(c, r) == 1 {
				return errors.New("SFEN: un peón o lancero en la última fila no podría moverse")
			}
		case Knight:
			if rowsFromEnd(c, r) <= 2 {
				return errors.New("SFEN: un caballo en las dos últimas filas no podría moverse")
			}
		}
	}
	for col := Black; col <= White; col++ {
		for t := Pawn; t <= Rook; t++ {
			count[t] += int(p.Hand[col][t])
		}
		for c := 0; c < 9; c++ {
			pawns := 0
			for r := 0; r < 9; r++ {
				if p.Board[sqOf(r, c)] == mk(col, Pawn) {
					pawns++
				}
			}
			if pawns > 1 {
				return errors.New("SFEN: dos peones del mismo bando en una columna (nifu)")
			}
		}
	}
	for t := Pawn; t <= Rook; t++ {
		if count[t] > pieceTotals[t] {
			return errors.New("SFEN: hay más piezas de las que tiene el juego")
		}
	}
	if p.attackedBy(p.KingSq[p.Side.Opp()], p.Side) {
		return errors.New("SFEN: el rey del bando que no mueve está en jaque")
	}
	return nil
}

// SFEN escribe la posición.
func (p *Position) SFEN() string {
	var b strings.Builder
	for r := 0; r < 9; r++ {
		empty := 0
		for c := 0; c < 9; c++ {
			v := p.Board[sqOf(r, c)]
			if v == 0 {
				empty++
				continue
			}
			if empty > 0 {
				b.WriteByte(byte('0' + empty))
				empty = 0
			}
			t := typeOf(v)
			if t.IsPromoted() {
				b.WriteByte('+')
			}
			ch := sfenLetter[t]
			if colorOf(v) == White {
				ch |= 0x20
			}
			b.WriteByte(ch)
		}
		if empty > 0 {
			b.WriteByte(byte('0' + empty))
		}
		if r < 8 {
			b.WriteByte('/')
		}
	}
	b.WriteByte(' ')
	b.WriteString(p.Side.String())
	b.WriteByte(' ')
	hand := ""
	for col := Black; col <= White; col++ {
		for _, t := range []PieceType{Rook, Bishop, Gold, Silver, Knight, Lance, Pawn} {
			n := p.Hand[col][t]
			if n == 0 {
				continue
			}
			if n > 1 {
				hand += strconv.Itoa(int(n))
			}
			ch := sfenLetter[t]
			if col == White {
				ch |= 0x20
			}
			hand += string(ch)
		}
	}
	if hand == "" {
		hand = "-"
	}
	b.WriteString(hand)
	b.WriteByte(' ')
	b.WriteString(strconv.Itoa(p.Ply))
	return b.String()
}

// Clave Zobrist: tablero, piezas en mano y turno (la que usan la repetición y la tabla de transposición).
var zBoard [81][29]uint64
var zHand [2][8][19]uint64
var zSide uint64

func init() {
	x := uint64(0x9E3779B97F4A7C15)
	next := func() uint64 { // splitmix64: determinista, sin depender de math/rand
		x += 0x9E3779B97F4A7C15
		z := x
		z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9
		z = (z ^ (z >> 27)) * 0x94D049BB133111EB
		return z ^ (z >> 31)
	}
	for sq := range zBoard {
		for i := range zBoard[sq] {
			zBoard[sq][i] = next()
		}
	}
	for c := range zHand {
		for t := range zHand[c] {
			for n := range zHand[c][t] {
				zHand[c][t][n] = next()
			}
		}
	}
	zSide = next()
}

func (p *Position) computeKey() uint64 {
	var k uint64
	for sq, v := range p.Board {
		if v != 0 {
			k ^= zBoard[sq][int(v)+14]
		}
	}
	for c := 0; c < 2; c++ {
		for t := 1; t < 8; t++ {
			k ^= zHand[c][t][p.Hand[c][t]]
		}
	}
	if p.Side == White {
		k ^= zSide
	}
	return k
}

// Clone copia la posición.
func (p *Position) Clone() *Position { q := *p; return &q }
