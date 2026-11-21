// Package qr es un codificador QR Model 2 (ISO/IEC 18004) en modo byte, versiones 1–40 y niveles L/M/Q/H.
// Implementación propia siguiendo la estructura del algoritmo de referencia de Project Nayuki (MIT):
// segmento byte → relleno → Reed–Solomon por bloques sobre GF(2^8) (polinomio 0x11D) → entrelazado →
// patrones de función → colocación en zigzag → máscara con menor penalización → bits de formato y versión.
package qr

import (
	"bytes"
	"errors"
	"image"
	"image/color"
	"image/png"
	"strings"
)

type Level int

const (
	L Level = iota
	M
	Q
	H
)

var levelFormatBits = [4]int{1, 0, 3, 2}

func ParseLevel(s string) Level {
	switch s {
	case "L":
		return L
	case "M":
		return M
	case "H":
		return H
	}
	return Q
}

func (l Level) String() string { return [4]string{"L", "M", "Q", "H"}[l] }

var eccPerBlock = [4][41]int{
	{-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30},
	{-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28},
	{-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30},
	{-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30},
}

var numBlocks = [4][41]int{
	{-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25},
	{-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49},
	{-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68},
	{-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81},
}

// Code es un símbolo QR ya construido.
type Code struct {
	Version int
	Level   Level
	Mask    int
	Size    int
	Modules [][]bool // [y][x], true = oscuro
	isFn    [][]bool
}

func rawDataModules(ver int) int {
	r := (16*ver+128)*ver + 64
	if ver >= 2 {
		na := ver/7 + 2
		r -= (25*na-10)*na - 55
		if ver >= 7 {
			r -= 36
		}
	}
	return r
}

func dataCodewords(ver int, l Level) int {
	return rawDataModules(ver)/8 - eccPerBlock[l][ver]*numBlocks[l][ver]
}

// Capacity devuelve los bytes máximos que caben en (ver, nivel) en modo byte.
func Capacity(ver int, l Level) int {
	cc := 8
	if ver > 9 {
		cc = 16
	}
	return (dataCodewords(ver, l)*8 - 4 - cc) / 8
}

// Encode codifica datos en modo byte con la menor versión posible (≥ minVer).
func Encode(data []byte, l Level, minVer int) (*Code, error) {
	return encode(l, minVer, func(ver int) int {
		cc := 8
		if ver > 9 {
			cc = 16
		}
		return 4 + cc + 8*len(data)
	}, func(put func(v, n int), ver int) {
		cc := 8
		if ver > 9 {
			cc = 16
		}
		put(4, 4)
		put(len(data), cc)
		for _, b := range data {
			put(int(b), 8)
		}
	})
}

// AlnumChars es el juego del modo alfanumérico (ISO/IEC 18004, tabla 5).
const AlnumChars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:"

func alnumCC(ver int) int {
	switch {
	case ver <= 9:
		return 9
	case ver <= 26:
		return 11
	}
	return 13
}

// EncodeAlnum codifica texto en modo alfanumérico (5,5 bits por carácter): más denso que el modo byte.
func EncodeAlnum(text string, l Level, minVer int) (*Code, error) {
	for _, r := range text {
		if !strings.ContainsRune(AlnumChars, r) {
			return nil, errors.New("carácter fuera del modo alfanumérico: " + string(r))
		}
	}
	n := len(text)
	return encode(l, minVer, func(ver int) int { return 4 + alnumCC(ver) + 11*(n/2) + 6*(n%2) }, func(put func(v, n int), ver int) {
		put(2, 4)
		put(n, alnumCC(ver))
		for i := 0; i+1 < n; i += 2 {
			put(strings.IndexByte(AlnumChars, text[i])*45+strings.IndexByte(AlnumChars, text[i+1]), 11)
		}
		if n%2 == 1 {
			put(strings.IndexByte(AlnumChars, text[n-1]), 6)
		}
	})
}

func encode(l Level, minVer int, need func(ver int) int, write func(put func(v, n int), ver int)) (*Code, error) {
	if minVer < 1 {
		minVer = 1
	}
	ver := 0
	for v := minVer; v <= 40; v++ {
		if need(v) <= dataCodewords(v, l)*8 {
			ver = v
			break
		}
	}
	if ver == 0 {
		return nil, errors.New("demasiados datos para un QR con este nivel de corrección")
	}
	var bb []bool
	put := func(v, n int) {
		for i := n - 1; i >= 0; i-- {
			bb = append(bb, (v>>i)&1 == 1)
		}
	}
	write(put, ver)
	capBits := dataCodewords(ver, l) * 8
	put(0, min(4, capBits-len(bb)))
	put(0, (8-len(bb)%8)%8)
	for pad := 0xEC; len(bb) < capBits; pad ^= 0xEC ^ 0x11 {
		put(pad, 8)
	}
	words := make([]byte, len(bb)/8)
	for i, b := range bb {
		if b {
			words[i>>3] |= 1 << (7 - uint(i&7))
		}
	}
	c := &Code{Version: ver, Level: l, Size: ver*4 + 17}
	c.Modules = grid(c.Size)
	c.isFn = grid(c.Size)
	c.drawFunctionPatterns()
	c.drawCodewords(c.addECCAndInterleave(words))
	best, bestScore := 0, -1
	for m := 0; m < 8; m++ {
		c.applyMask(m)
		c.drawFormatBits(m)
		if s := c.penalty(); bestScore < 0 || s < bestScore {
			best, bestScore = m, s
		}
		c.applyMask(m) // XOR: deshace la máscara
	}
	c.Mask = best
	c.applyMask(best)
	c.drawFormatBits(best)
	c.isFn = nil
	return c, nil
}

func grid(n int) [][]bool {
	g := make([][]bool, n)
	for i := range g {
		g[i] = make([]bool, n)
	}
	return g
}

func (c *Code) setFn(x, y int, dark bool) { c.Modules[y][x] = dark; c.isFn[y][x] = true }

func (c *Code) drawFunctionPatterns() {
	for i := 0; i < c.Size; i++ {
		c.setFn(6, i, i%2 == 0)
		c.setFn(i, 6, i%2 == 0)
	}
	c.drawFinder(3, 3)
	c.drawFinder(c.Size-4, 3)
	c.drawFinder(3, c.Size-4)
	pos := c.alignmentPositions()
	n := len(pos)
	for i := 0; i < n; i++ {
		for j := 0; j < n; j++ {
			if (i == 0 && j == 0) || (i == 0 && j == n-1) || (i == n-1 && j == 0) {
				continue
			}
			for dy := -2; dy <= 2; dy++ {
				for dx := -2; dx <= 2; dx++ {
					c.setFn(pos[i]+dx, pos[j]+dy, max(abs(dx), abs(dy)) != 1)
				}
			}
		}
	}
	c.drawFormatBits(0) // reserva las zonas; se reescribe al final
	c.drawVersion()
}

func abs(x int) int {
	if x < 0 {
		return -x
	}
	return x
}

func (c *Code) drawFinder(x, y int) {
	for dy := -4; dy <= 4; dy++ {
		for dx := -4; dx <= 4; dx++ {
			xx, yy := x+dx, y+dy
			if xx >= 0 && xx < c.Size && yy >= 0 && yy < c.Size {
				d := max(abs(dx), abs(dy))
				c.setFn(xx, yy, d != 2 && d != 4)
			}
		}
	}
}

func (c *Code) alignmentPositions() []int {
	if c.Version == 1 {
		return nil
	}
	na := c.Version/7 + 2
	step := (c.Version*8 + na*3 + 5) / (na*4 - 4) * 2
	r := make([]int, na)
	r[0] = 6
	for i, p := na-1, c.Size-7; i >= 1; i, p = i-1, p-step {
		r[i] = p
	}
	return r
}

func (c *Code) drawFormatBits(mask int) {
	data := levelFormatBits[c.Level]<<3 | mask
	rem := data
	for i := 0; i < 10; i++ {
		rem = (rem << 1) ^ ((rem >> 9) * 0x537)
	}
	bits := (data<<10 | rem) ^ 0x5412
	bit := func(i int) bool { return (bits>>i)&1 == 1 }
	for i := 0; i <= 5; i++ {
		c.setFn(8, i, bit(i))
	}
	c.setFn(8, 7, bit(6))
	c.setFn(8, 8, bit(7))
	c.setFn(7, 8, bit(8))
	for i := 9; i < 15; i++ {
		c.setFn(14-i, 8, bit(i))
	}
	for i := 0; i < 8; i++ {
		c.setFn(c.Size-1-i, 8, bit(i))
	}
	for i := 8; i < 15; i++ {
		c.setFn(8, c.Size-15+i, bit(i))
	}
	c.setFn(8, c.Size-8, true) // módulo oscuro
}

func (c *Code) drawVersion() {
	if c.Version < 7 {
		return
	}
	rem := c.Version
	for i := 0; i < 12; i++ {
		rem = (rem << 1) ^ ((rem >> 11) * 0x1F25)
	}
	bits := c.Version<<12 | rem
	for i := 0; i < 18; i++ {
		b := (bits>>i)&1 == 1
		a, bb := c.Size-11+i%3, i/3
		c.setFn(a, bb, b)
		c.setFn(bb, a, b)
	}
}

func gfMul(x, y byte) byte {
	var z int
	for i := 7; i >= 0; i-- {
		z = (z << 1) ^ ((z >> 7) * 0x11D)
		z ^= int((y>>uint(i))&1) * int(x)
	}
	return byte(z)
}

func rsDivisor(deg int) []byte {
	r := make([]byte, deg)
	r[deg-1] = 1
	root := byte(1)
	for i := 0; i < deg; i++ {
		for j := range r {
			r[j] = gfMul(r[j], root)
			if j+1 < len(r) {
				r[j] ^= r[j+1]
			}
		}
		root = gfMul(root, 0x02)
	}
	return r
}

func rsRemainder(data, div []byte) []byte {
	r := make([]byte, len(div))
	for _, b := range data {
		f := b ^ r[0]
		copy(r, r[1:])
		r[len(r)-1] = 0
		for i := range r {
			r[i] ^= gfMul(div[i], f)
		}
	}
	return r
}

func (c *Code) addECCAndInterleave(data []byte) []byte {
	nb, eccLen := numBlocks[c.Level][c.Version], eccPerBlock[c.Level][c.Version]
	raw := rawDataModules(c.Version) / 8
	short := nb - raw%nb
	shortLen := raw / nb
	div := rsDivisor(eccLen)
	blocks := make([][]byte, nb)
	k := 0
	for i := 0; i < nb; i++ {
		dl := shortLen - eccLen
		if i >= short {
			dl++
		}
		dat := append([]byte{}, data[k:k+dl]...)
		k += dl
		ecc := rsRemainder(dat, div)
		if i < short {
			dat = append(dat, 0)
		}
		blocks[i] = append(dat, ecc...)
	}
	var out []byte
	for i := range blocks[0] {
		for j, b := range blocks {
			if i != shortLen-eccLen || j >= short {
				out = append(out, b[i])
			}
		}
	}
	return out
}

func (c *Code) drawCodewords(data []byte) {
	i := 0
	for right := c.Size - 1; right >= 1; right -= 2 {
		if right == 6 {
			right = 5
		}
		for vert := 0; vert < c.Size; vert++ {
			for j := 0; j < 2; j++ {
				x := right - j
				up := (right+1)&2 == 0
				y := vert
				if up {
					y = c.Size - 1 - vert
				}
				if !c.isFn[y][x] && i < len(data)*8 {
					c.Modules[y][x] = (data[i>>3]>>(7-uint(i&7)))&1 == 1
					i++
				}
			}
		}
	}
}

func maskBit(m, x, y int) bool {
	switch m {
	case 0:
		return (x+y)%2 == 0
	case 1:
		return y%2 == 0
	case 2:
		return x%3 == 0
	case 3:
		return (x+y)%3 == 0
	case 4:
		return (x/3+y/2)%2 == 0
	case 5:
		return x*y%2+x*y%3 == 0
	case 6:
		return (x*y%2+x*y%3)%2 == 0
	}
	return ((x+y)%2+x*y%3)%2 == 0
}

func (c *Code) applyMask(m int) {
	for y := 0; y < c.Size; y++ {
		for x := 0; x < c.Size; x++ {
			if !c.isFn[y][x] && maskBit(m, x, y) {
				c.Modules[y][x] = !c.Modules[y][x]
			}
		}
	}
}

// penalty aplica las cuatro reglas de ISO/IEC 18004 §7.8.3 (N1=3, N2=3, N3=40, N4=10).
func (c *Code) penalty() int {
	n, s := c.Size, 0
	get := func(x, y int, row bool) bool {
		if row {
			return c.Modules[y][x]
		}
		return c.Modules[x][y]
	}
	finder := []bool{true, false, true, true, true, false, true}
	for _, row := range []bool{true, false} {
		for a := 0; a < n; a++ {
			run := 1
			for b := 1; b < n; b++ {
				if get(b, a, row) == get(b-1, a, row) {
					run++
					if run == 5 {
						s += 3
					} else if run > 5 {
						s++
					}
				} else {
					run = 1
				}
			}
			for b := 0; b+7 <= n; b++ { // 1:1:3:1:1 con 4 claros a un lado
				ok := true
				for k := 0; k < 7 && ok; k++ {
					ok = get(b+k, a, row) == finder[k]
				}
				if !ok {
					continue
				}
				light := func(from, to int) bool {
					for k := from; k < to; k++ {
						if k >= 0 && k < n && get(k, a, row) {
							return false
						}
					}
					return true
				}
				if light(b-4, b) || light(b+7, b+11) {
					s += 40
				}
			}
		}
	}
	dark := 0
	for y := 0; y < n; y++ {
		for x := 0; x < n; x++ {
			if c.Modules[y][x] {
				dark++
			}
			if x+1 < n && y+1 < n {
				v := c.Modules[y][x]
				if v == c.Modules[y][x+1] && v == c.Modules[y+1][x] && v == c.Modules[y+1][x+1] {
					s += 3
				}
			}
		}
	}
	total := n * n
	k := (abs(dark*20-total*10)+total-1)/total - 1
	return s + k*10
}

// Rows devuelve el símbolo como cadenas de '1' y '0' (para dibujarlo en la interfaz).
func (c *Code) Rows() []string {
	out := make([]string, c.Size)
	for y, r := range c.Modules {
		b := make([]byte, c.Size)
		for x, v := range r {
			b[x] = '0'
			if v {
				b[x] = '1'
			}
		}
		out[y] = string(b)
	}
	return out
}

// PNG dibuja el símbolo con un margen de 4 módulos.
func (c *Code) PNG(scale int, fg, bg color.Color) ([]byte, error) {
	if scale < 1 {
		scale = 1
	}
	q := 4
	w := (c.Size + 2*q) * scale
	img := image.NewPaletted(image.Rect(0, 0, w, w), color.Palette{bg, fg})
	for y := 0; y < c.Size; y++ {
		for x := 0; x < c.Size; x++ {
			if !c.Modules[y][x] {
				continue
			}
			for dy := 0; dy < scale; dy++ {
				for dx := 0; dx < scale; dx++ {
					img.SetColorIndex((x+q)*scale+dx, (y+q)*scale+dy, 1)
				}
			}
		}
	}
	var buf bytes.Buffer
	err := png.Encode(&buf, img)
	return buf.Bytes(), err
}
