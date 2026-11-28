package shogi

import (
	"errors"
	"fmt"
	"strings"
)

// USI: «7g7f», «8h2b+», «P*5e».
func squareUSI(sq int) string { return fmt.Sprintf("%d%c", fileOf(sq), 'a'+rankOf(sq)) }

func parseSquare(s string) (int, bool) {
	if len(s) != 2 || s[0] < '1' || s[0] > '9' || s[1] < 'a' || s[1] > 'i' {
		return 0, false
	}
	return sqOf(int(s[1]-'a'), 9-int(s[0]-'0')), true
}

func (m Move) USI() string {
	if m.IsDrop() {
		return fmt.Sprintf("%c*%s", sfenLetter[m.Drop], squareUSI(int(m.To)))
	}
	s := squareUSI(int(m.From)) + squareUSI(int(m.To))
	if m.Promote {
		s += "+"
	}
	return s
}

// ParseUSI lee una jugada USI (sin comprobar si es legal en una posición).
func ParseUSI(s string) (Move, error) {
	bad := errors.New("jugada no válida: " + s)
	if len(s) == 4 && s[1] == '*' {
		t := letterType(s[0])
		to, ok := parseSquare(s[2:])
		if t == NoType || t == King || !ok {
			return Move{}, bad
		}
		return Move{From: -1, To: int8(to), Drop: t}, nil
	}
	if len(s) != 4 && !(len(s) == 5 && s[4] == '+') {
		return Move{}, bad
	}
	from, ok1 := parseSquare(s[0:2])
	to, ok2 := parseSquare(s[2:4])
	if !ok1 || !ok2 || from == to {
		return Move{}, bad
	}
	return Move{From: int8(from), To: int8(to), Promote: len(s) == 5}, nil
}

// Notación japonesa (KIF): «７六歩(77)», «同　角成(88)», «５五桂打».
var (
	zenDigits = []string{"", "１", "２", "３", "４", "５", "６", "７", "８", "９"}
	kanjiNums = []string{"", "一", "二", "三", "四", "五", "六", "七", "八", "九"}
	kifName   = [15]string{"", "歩", "香", "桂", "銀", "金", "角", "飛", "玉", "と", "成香", "成桂", "成銀", "馬", "龍"}
	westLetter = [15]string{"", "P", "L", "N", "S", "G", "B", "R", "K", "+P", "+L", "+N", "+S", "+B", "+R"}
)

// PieceNameES: nombre en español de cada pieza (para la interfaz).
var PieceNameES = [15]string{"", "Peón", "Lancero", "Caballo", "General de plata", "General de oro", "Alfil", "Torre", "Rey",
	"Tokin", "Lancero promovido", "Caballo promovido", "Plata promovida", "Caballo dragón", "Dragón"}

// KIF escribe la jugada en notación KIF; prevTo es la casilla de destino de la jugada anterior (-1 si no hay), para «同».
func (p *Position) KIF(m Move, prevTo int) string {
	var b strings.Builder
	if int(m.To) == prevTo {
		b.WriteString("同　")
	} else {
		b.WriteString(zenDigits[fileOf(int(m.To))])
		b.WriteString(kanjiNums[rankOf(int(m.To))+1])
	}
	if m.IsDrop() {
		b.WriteString(kifName[m.Drop])
		b.WriteString("打")
		return b.String()
	}
	t := typeOf(p.Board[m.From])
	b.WriteString(kifName[t])
	if m.Promote {
		b.WriteString("成")
	} else if t.CanPromote() && (inZone(p.Side, rankOf(int(m.From))) || inZone(p.Side, rankOf(int(m.To)))) {
		b.WriteString("不成")
	}
	b.WriteString(fmt.Sprintf("(%d%d)", fileOf(int(m.From)), rankOf(int(m.From))+1))
	return b.String()
}

// Western escribe la jugada en notación occidental (Hodges): «P-7f», «Bx2b+», «S*5e», «G6i-5h», «N-7c=».
func (p *Position) Western(m Move, legal []Move) string {
	dest := squareUSI(int(m.To))
	if m.IsDrop() {
		return westLetter[m.Drop] + "*" + dest
	}
	t := typeOf(p.Board[m.From])
	s := westLetter[t]
	// Origen solo si otra pieza igual puede ir a la misma casilla.
	for _, o := range legal {
		if !o.IsDrop() && o.To == m.To && o.From != m.From && p.Board[o.From] == p.Board[m.From] {
			s += squareUSI(int(m.From))
			break
		}
	}
	if p.Board[m.To] != 0 {
		s += "x"
	} else {
		s += "-"
	}
	s += dest
	if m.Promote {
		s += "+"
	} else if t.CanPromote() && (inZone(p.Side, rankOf(int(m.From))) || inZone(p.Side, rankOf(int(m.To)))) {
		s += "="
	}
	return s
}
