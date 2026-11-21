package docmd

// Detección de coincidencias entre documentos.
//
//  - Archivo idéntico: SHA-256 de los bytes originales.
//  - Mismo texto: SHA-256 del texto normalizado (sin formato, minúsculas, sin acentos), aunque cambie el formato.
//  - Palabras: huellas de 5 palabras seguidas (shingles) con muestreo por módulo (al estilo MOSS); con ellas se
//    estima qué parte de A está en B (contención) y al revés, y la similitud de Jaccard.
//  - Letras: huellas de 5 caracteres seguidos sin espacios; detecta textos casi iguales con erratas,
//    palabras partidas o cambios pequeños que rompen las huellas de palabras.
//  - Fragmentos: las secuencias de al menos 6 palabras idénticas en ambos textos, con su posición exacta para
//    resaltarlas.

import (
	"crypto/sha256"
	"encoding/hex"
	"hash/fnv"
	"sort"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"
)

// Token es una palabra con su posición (en bytes) en el Markdown.
type Token struct {
	W          string
	Start, End int
}

// fold pasa a minúsculas y quita acentos («Ácido» → «acido»).
func fold(s string) string {
	var b strings.Builder
	for _, r := range norm.NFD.String(strings.ToLower(s)) {
		if unicode.Is(unicode.Mn, r) {
			continue
		}
		b.WriteRune(r)
	}
	return b.String()
}

// Tokens divide el Markdown en palabras (letras y números), ignorando la sintaxis de Markdown.
func Tokens(md string) []Token {
	var out []Token
	start := -1
	for i, r := range md {
		word := unicode.IsLetter(r) || unicode.IsNumber(r) || unicode.Is(unicode.Mn, r)
		if word && start < 0 {
			start = i
		}
		if !word && start >= 0 {
			out = append(out, Token{W: fold(md[start:i]), Start: start, End: i})
			start = -1
		}
	}
	if start >= 0 {
		out = append(out, Token{W: fold(md[start:]), Start: start, End: len(md)})
	}
	return out
}

// Fingerprint resume un documento para compararlo.
type Fingerprint struct {
	TextSHA string   `json:"textSha"`
	Words   []uint64 `json:"w"` // huellas de palabras (ordenadas, sin repetir)
	Chars   []uint64 `json:"c"` // huellas de caracteres (ordenadas, sin repetir)
	Tokens  int      `json:"n"`
}

func h64(s string) uint64 { h := fnv.New64a(); h.Write([]byte(s)); return h.Sum64() }

func uniqSorted(v []uint64) []uint64 {
	sort.Slice(v, func(i, j int) bool { return v[i] < v[j] })
	out := v[:0]
	for i, x := range v {
		if i == 0 || x != v[i-1] {
			out = append(out, x)
		}
	}
	return out
}

// Fingerprints calcula las huellas de un Markdown.
func Fingerprints(md string) Fingerprint {
	toks := Tokens(md)
	words := make([]string, len(toks))
	for i, t := range toks {
		words[i] = t.W
	}
	joined := strings.Join(words, " ")
	sum := sha256.Sum256([]byte(joined))
	fp := Fingerprint{TextSHA: hex.EncodeToString(sum[:]), Tokens: len(toks)}
	k, mod := 5, uint64(4)
	if len(words) < 60 { // textos cortos: todas las huellas y ventanas menores
		k, mod = 3, 1
	}
	for i := 0; i+k <= len(words); i++ {
		if h := h64(strings.Join(words[i:i+k], " ")); h%mod == 0 {
			fp.Words = append(fp.Words, h)
		}
	}
	if len(words) > 0 && len(words) < k {
		fp.Words = append(fp.Words, h64(joined))
	}
	letters := []rune(strings.Join(words, ""))
	cm := uint64(4)
	if len(letters) < 400 {
		cm = 1
	}
	for i := 0; i+5 <= len(letters); i++ {
		if h := h64(string(letters[i : i+5])); h%cm == 0 {
			fp.Chars = append(fp.Chars, h)
		}
	}
	fp.Words, fp.Chars = uniqSorted(fp.Words), uniqSorted(fp.Chars)
	return fp
}

func intersect(a, b []uint64) int {
	n, i, j := 0, 0, 0
	for i < len(a) && j < len(b) {
		switch {
		case a[i] == b[j]:
			n++
			i++
			j++
		case a[i] < b[j]:
			i++
		default:
			j++
		}
	}
	return n
}

// Similarity compara dos huellas.
type Similarity struct {
	AinB    float64 `json:"aInB"`    // parte de A presente en B (0–1)
	BinA    float64 `json:"bInA"`    // parte de B presente en A
	Jaccard float64 `json:"jaccard"` // palabras en común / palabras de ambos
	Chars   float64 `json:"chars"`   // similitud de letras (Jaccard de 5 caracteres)
	Same    bool    `json:"sameText"`
}

func ratio(n, d int) float64 {
	if d == 0 {
		return 0
	}
	return float64(n) / float64(d)
}

func Compare(a, b Fingerprint) Similarity {
	s := Similarity{Same: a.TextSHA == b.TextSHA && a.Tokens > 0}
	iw := intersect(a.Words, b.Words)
	s.AinB, s.BinA = ratio(iw, len(a.Words)), ratio(iw, len(b.Words))
	s.Jaccard = ratio(iw, len(a.Words)+len(b.Words)-iw)
	ic := intersect(a.Chars, b.Chars)
	s.Chars = ratio(ic, len(a.Chars)+len(b.Chars)-ic)
	if s.Same {
		s.AinB, s.BinA, s.Jaccard, s.Chars = 1, 1, 1, 1
	}
	return s
}

// Verdict clasifica una coincidencia.
func Verdict(s Similarity, sameFile bool) (code, label string) {
	maxIn := s.AinB
	if s.BinA > maxIn {
		maxIn = s.BinA
	}
	switch {
	case sameFile:
		return "identical", "Archivo idéntico"
	case s.Same:
		return "sametext", "Mismo texto (otro archivo o formato)"
	case (s.AinB >= 0.9 && s.BinA >= 0.9) || s.Chars >= 0.97:
		return "near", "Casi idéntico"
	case s.Chars >= 0.85 && maxIn >= 0.6:
		return "edited", "Casi idéntico, con cambios o erratas"
	case s.AinB >= 0.85:
		return "contained", "Está contenido en el otro documento"
	case s.BinA >= 0.85:
		return "contains", "Contiene al otro documento"
	case maxIn >= 0.4:
		return "large", "Gran parte del texto coincide"
	case s.Chars >= 0.6:
		return "letters", "Letras muy parecidas (cambios pequeños o erratas)"
	case maxIn >= 0.08 || s.Chars >= 0.35:
		return "partial", "Comparte fragmentos"
	}
	return "", ""
}

// Passage es un fragmento idéntico en dos documentos (posiciones en bytes de cada Markdown).
type Passage struct {
	AStart int    `json:"aStart"`
	AEnd   int    `json:"aEnd"`
	BStart int    `json:"bStart"`
	BEnd   int    `json:"bEnd"`
	Words  int    `json:"words"`
	Text   string `json:"text"`
}

// Passages encuentra los fragmentos de al menos minWords palabras iguales y la cobertura de cada texto.
func Passages(a, b string, minWords int) (ps []Passage, coverA, coverB float64) {
	ta, tb := Tokens(a), Tokens(b)
	if minWords < 3 {
		minWords = 3
	}
	if len(ta) < minWords || len(tb) < minWords {
		return nil, 0, 0
	}
	k := minWords
	key := func(t []Token, i int) uint64 {
		h := fnv.New64a()
		for _, x := range t[i : i+k] {
			h.Write([]byte(x.W))
			h.Write([]byte{0})
		}
		return h.Sum64()
	}
	idx := map[uint64][]int{}
	for j := 0; j+k <= len(tb); j++ {
		h := key(tb, j)
		if len(idx[h]) < 64 {
			idx[h] = append(idx[h], j)
		}
	}
	usedB := make([]bool, len(tb))
	coveredA := make([]bool, len(ta))
	for i := 0; i+k <= len(ta); {
		best, bj := 0, -1
		for _, j := range idx[key(ta, i)] {
			if usedB[j] {
				continue
			}
			n := 0
			for i+n < len(ta) && j+n < len(tb) && ta[i+n].W == tb[j+n].W {
				n++
			}
			if n > best {
				best, bj = n, j
			}
		}
		if best >= k {
			for x := 0; x < best; x++ {
				usedB[bj+x] = true
				coveredA[i+x] = true
			}
			p := Passage{AStart: ta[i].Start, AEnd: ta[i+best-1].End, BStart: tb[bj].Start, BEnd: tb[bj+best-1].End, Words: best}
			p.Text = clip(a[p.AStart:p.AEnd], 320)
			ps = append(ps, p)
			i += best
			continue
		}
		i++
	}
	na, nb := 0, 0
	for _, c := range coveredA {
		if c {
			na++
		}
	}
	for _, c := range usedB {
		if c {
			nb++
		}
	}
	sort.SliceStable(ps, func(i, j int) bool { return ps[i].AStart < ps[j].AStart })
	return ps, ratio(na, len(ta)), ratio(nb, len(tb))
}

func clip(s string, n int) string {
	s = strings.Join(strings.Fields(s), " ")
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	r := []rune(s)
	return string(r[:n]) + "…"
}
