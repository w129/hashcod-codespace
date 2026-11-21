// Package label construye etiquetas de envío firmadas: Code 128, QR con el archivo de la etiqueta,
// registro Ed25519 y salida SVG/PDF, y lee códigos de barras desde imágenes.
package label

import (
	"errors"
	"math"
	"sort"
	"strings"
)

// Patrones Code 128 (ISO/IEC 15417): anchos barra-espacio en módulos, valores 0–105; 106 = parada.
var c128 = [...]string{
	"212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
	"221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
	"221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
	"212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
	"231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
	"231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
	"314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
	"112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
	"111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
	"214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
	"114131", "311141", "411131", "211412", "211214", "211232", "2331112",
}

const (
	codeC, codeB, codeA = 99, 100, 101
	startA, startB      = 103, 104
	startC, stopV       = 105, 106
	shiftV, fnc1        = 98, 102
)

func isDigits(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

func digitRun(s string, i int) int {
	n := 0
	for i+n < len(s) && s[i+n] >= '0' && s[i+n] <= '9' {
		n++
	}
	return n
}

// Encode128 devuelve los valores de símbolo (inicio … control) y los anchos de barras/espacios.
// Usa el juego C para tramos de dígitos y el B para el resto (ASCII 32–126).
func Encode128(text string) (values []int, widths []int, err error) {
	if text == "" {
		return nil, nil, errors.New("texto vacío")
	}
	for i := 0; i < len(text); i++ {
		if text[i] < 32 || text[i] > 126 {
			return nil, nil, errors.New("Code 128: solo caracteres ASCII imprimibles")
		}
	}
	set := 0
	i := 0
	// inicio
	if d := digitRun(text, 0); d >= 4 && (d == len(text) || d >= 4) {
		values = append(values, startC)
		set = 'C'
	} else {
		values = append(values, startB)
		set = 'B'
	}
	for i < len(text) {
		d := digitRun(text, i)
		if set == 'C' {
			if d >= 2 {
				v := int(text[i]-'0')*10 + int(text[i+1]-'0')
				values = append(values, v)
				i += 2
				continue
			}
			values = append(values, codeB)
			set = 'B'
			continue
		}
		// en B: pasar a C si compensa (≥4 dígitos al final o ≥6 en medio), con número par
		if (d >= 4 && i+d == len(text)) || d >= 6 {
			if d%2 == 1 {
				values = append(values, int(text[i])-32)
				i++
			}
			values = append(values, codeC)
			set = 'C'
			continue
		}
		values = append(values, int(text[i])-32)
		i++
	}
	sum := values[0]
	for k := 1; k < len(values); k++ {
		sum += k * values[k]
	}
	values = append(values, sum%103)
	for _, v := range values {
		for _, c := range c128[v] {
			widths = append(widths, int(c-'0'))
		}
	}
	for _, c := range c128[stopV] {
		widths = append(widths, int(c-'0'))
	}
	return values, widths, nil
}

// Modules cuenta los módulos de un código (sin zonas de silencio).
func Modules(widths []int) int {
	n := 0
	for _, w := range widths {
		n += w
	}
	return n
}

// ── lectura ──

// Found es un código de barras encontrado en la imagen.
type Found struct {
	Format string  `json:"format"`
	Text   string  `json:"text"`
	Hits   int     `json:"hits"`
	Y      float64 `json:"y"` // fila relativa (0–1) donde se leyó
	Rot    int     `json:"rotation"`
}

// match busca el valor cuyo patrón se parece más a 6 anchos medidos.
func match(r []float64) (int, float64) {
	t := 0.0
	for _, v := range r {
		t += v
	}
	if t <= 0 {
		return -1, 9
	}
	m := t / 11
	best, bd := -1, 9.0
	for v := 0; v < 106; v++ {
		p := c128[v]
		d := 0.0
		for i := 0; i < 6; i++ {
			d += math.Abs(r[i]/m - float64(p[i]-'0'))
		}
		if d < bd {
			best, bd = v, d
		}
	}
	return best, bd
}

func decodeValues(vals []int) (string, bool) {
	if len(vals) < 3 {
		return "", false
	}
	sum := vals[0]
	for k := 1; k < len(vals)-1; k++ {
		sum += k * vals[k]
	}
	if sum%103 != vals[len(vals)-1] {
		return "", false
	}
	var sb strings.Builder
	set := map[int]byte{startA: 'A', startB: 'B', startC: 'C'}[vals[0]]
	if set == 0 {
		return "", false
	}
	shift := false
	for _, v := range vals[1 : len(vals)-1] {
		cur := set
		if shift {
			cur = map[byte]byte{'A': 'B', 'B': 'A'}[set]
			shift = false
		}
		switch {
		case cur == 'C' && v < 100:
			sb.WriteString(pad2(v))
		case v == codeC && cur != 'C':
			set = 'C'
		case v == codeB && cur != 'B':
			set = 'B'
		case v == codeA && cur != 'A':
			set = 'A'
		case v == shiftV && cur != 'C':
			shift = true
		case v == fnc1:
		case v >= 96:
		case cur == 'B':
			sb.WriteByte(byte(v + 32))
		case cur == 'A':
			if v < 64 {
				sb.WriteByte(byte(v + 32))
			} else {
				sb.WriteByte(byte(v - 64))
			}
		default:
			return "", false
		}
	}
	return sb.String(), true
}

func pad2(v int) string { return string([]byte{byte('0' + v/10), byte('0' + v%10)}) }

// scanRuns intenta leer Code 128 en una secuencia de tramos (empieza en barra o espacio según firstDark).
func scanRuns(runs []float64, firstDark bool) []string {
	var out []string
	for i := 0; i+6 < len(runs); i++ {
		dark := (i%2 == 0) == firstDark
		if !dark {
			continue
		}
		v, d := match(runs[i : i+6])
		if (v != startA && v != startB && v != startC) || d > 1.6 {
			continue
		}
		// zona de silencio antes del inicio: al menos ~4 módulos
		m := (runs[i] + runs[i+1] + runs[i+2] + runs[i+3] + runs[i+4] + runs[i+5]) / 11
		if i > 0 && runs[i-1] < 4*m {
			continue
		}
		vals := []int{v}
		j := i + 6
		ok := false
		for j+6 < len(runs)+1 {
			// ¿parada? 7 tramos que suman 13
			if j+7 <= len(runs) {
				t := 0.0
				for _, x := range runs[j : j+7] {
					t += x
				}
				mm := t / 13
				ds := 0.0
				for k := 0; k < 7; k++ {
					ds += math.Abs(runs[j+k]/mm - float64(c128[stopV][k]-'0'))
				}
				if ds < 1.8 && math.Abs(mm-m) < m*0.5 {
					ok = true
					break
				}
			}
			if j+6 > len(runs) {
				break
			}
			sv, sd := match(runs[j : j+6])
			if sv < 0 || sd > 2.2 {
				break
			}
			vals = append(vals, sv)
			j += 6
			// actualiza el módulo con el símbolo leído (tolera perspectiva suave)
			t := 0.0
			for _, x := range runs[j-6 : j] {
				t += x
			}
			m = 0.7*m + 0.3*t/11
		}
		if ok {
			if s, good := decodeValues(vals); good && s != "" {
				out = append(out, s)
				i = j
			}
		}
	}
	return out
}

// rowRuns binariza una fila con umbral local y devuelve sus tramos.
func rowRuns(row []float64, win int) ([]float64, bool) {
	n := len(row)
	pre := make([]float64, n+1)
	for i, v := range row {
		pre[i+1] = pre[i] + v
	}
	dark := make([]bool, n)
	lo, hi := 255.0, 0.0
	for _, v := range row {
		lo, hi = math.Min(lo, v), math.Max(hi, v)
	}
	if hi-lo < 40 {
		return nil, false
	}
	for i := 0; i < n; i++ {
		a, b := max(0, i-win), min(n, i+win+1)
		mean := (pre[b] - pre[a]) / float64(b-a)
		th := math.Min(mean, (lo+hi)/2+(hi-lo)*0.15)
		dark[i] = row[i] < th
	}
	var runs []float64
	cur := dark[0]
	c := 0.0
	for i := 0; i < n; i++ {
		if dark[i] != cur {
			runs = append(runs, c)
			cur, c = dark[i], 0
		}
		c++
	}
	runs = append(runs, c)
	return runs, dark[0]
}

// Scan128 busca códigos Code 128 en una imagen en escala de grises (en 0°, 90°, 180° y 270°).
func Scan128(w, h int, g []uint8) []Found {
	found := map[string]*Found{}
	var order []string
	try := func(W, H int, at func(x, y int) uint8, rot int) {
		step := max(1, H/180)
		row := make([]float64, W)
		win := max(12, W/12)
		for y := 1; y < H-1; y += step {
			for x := 0; x < W; x++ {
				row[x] = (float64(at(x, y-1)) + 2*float64(at(x, y)) + float64(at(x, y+1))) / 4
			}
			runs, first := rowRuns(row, win)
			if runs == nil {
				continue
			}
			res := scanRuns(runs, first)
			// del revés (180°)
			rev := make([]float64, len(runs))
			for i, v := range runs {
				rev[len(runs)-1-i] = v
			}
			lastDark := first == (len(runs)%2 == 1)
			for _, s := range scanRuns(rev, lastDark) {
				res = append(res, s)
			}
			for _, s := range res {
				if f, ok := found[s]; ok {
					f.Hits++
				} else {
					found[s] = &Found{Format: "Code 128", Text: s, Hits: 1, Y: float64(y) / float64(H), Rot: rot}
					order = append(order, s)
				}
			}
		}
	}
	try(w, h, func(x, y int) uint8 { return g[y*w+x] }, 0)
	if len(found) == 0 {
		try(h, w, func(x, y int) uint8 { return g[x*w+(w-1-y)] }, 90)
	}
	var out []Found
	for _, s := range order {
		// un solo acierto con lecturas mayores es probable ruido
		out = append(out, *found[s])
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Y < out[j].Y })
	return out
}
