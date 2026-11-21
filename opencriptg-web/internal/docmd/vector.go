package docmd

// Álgebra lineal aplicada a los documentos (hoja «Mathematics for Machine Learning: Linear Algebra»):
//
//  - Vectores y producto escalar: cada documento es un vector TF-IDF r; la similitud de contenido es
//    cos θ = r·s / (‖r‖‖s‖).
//  - Proyección y Gram–Schmidt: con los documentos más parecidos se construye una base ortonormal
//    e₁ = v₁/‖v₁‖, u₂ = v₂ − (v₂·e₁)e₁, e₂ = u₂/‖u₂‖, …; la parte del documento nuevo que no cabe en esa base
//    (u = r − Σ (r·eᵢ)eᵢ) es contenido nuevo: novedad = ‖u‖²/‖r‖². Cada (r·eᵢ)²/‖r‖² es lo que aporta cada documento.
//  - Cambio de base aleatorio (SimHash): r se proyecta sobre 64 hiperplanos pseudoaleatorios; el signo de cada
//    proyección es un bit. Documentos casi iguales difieren en pocos bits.
//  - Autovector dominante (PageRank por el método de las potencias con amortiguación d):
//    r_{i+1} = d·L·r_i + (1−d)/n. Sobre las frases de un documento da el resumen (TextRank); sobre la biblioteca,
//    la centralidad de cada documento dentro de su grupo.

import (
	"hash/fnv"
	"math"
	"math/bits"
	"regexp"
	"sort"
	"strings"
)

// Vec es un vector disperso término → peso.
type Vec map[string]float64

var stop = map[string]bool{}

func init() {
	for _, w := range strings.Fields(`de la que el en y a los del se las por un para con no una su al lo como mas pero sus le ya o este si porque esta entre cuando muy sin sobre tambien me hasta hay donde quien desde todo nos durante todos uno les ni contra otros ese eso ante ellos e esto mi antes algunos que unos yo otro otras otra el tanto esa estos mucho quienes nada muchos cual poco ella estar estas algunas algo nosotros mis tu te ti tus ellas nosotras vosotros os mio mia tuyo suyo nuestro vuestro esos esas estoy estas esta estamos estan sea sean ser es son fue fueron era eran ha han he hemos haber habia hace hacen cada asi aqui alli the of and to in a is that for it as was with be by on not he i this are or his from at which but have an they you were her she there would their we him been has when who will more no if out so said what up its about into than them can only other new some could time these two may then do first any my now such like our over man me even most made after also did many before must through back years where much your way well down should because each just those people how too little state good very make world still own see men work long get here between both life being under never day same another know while last might us great old year off come since against go came right used take three`) {
		stop[w] = true
	}
}

// TermVec cuenta los términos (sin palabras vacías) con peso sublineal 1 + ln(tf).
func TermVec(md string) Vec {
	tf := map[string]int{}
	for _, t := range Tokens(md) {
		w := t.W
		if len([]rune(w)) < 3 || stop[w] || isNumber(w) {
			continue
		}
		tf[w]++
	}
	v := Vec{}
	for w, n := range tf {
		v[w] = 1 + math.Log(float64(n))
	}
	if len(v) > 800 { // conserva los 800 términos más frecuentes
		type kv struct {
			k string
			v float64
		}
		all := make([]kv, 0, len(v))
		for k, x := range v {
			all = append(all, kv{k, x})
		}
		sort.Slice(all, func(i, j int) bool { return all[i].v > all[j].v || (all[i].v == all[j].v && all[i].k < all[j].k) })
		v = Vec{}
		for _, x := range all[:800] {
			v[x.k] = x.v
		}
	}
	return v
}

func isNumber(s string) bool {
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}

// IDF calcula idf(t) = ln((N+1)/(df(t)+1)) + 1 sobre una colección de vectores.
func IDF(vs []Vec) map[string]float64 {
	df := map[string]int{}
	for _, v := range vs {
		for t := range v {
			df[t]++
		}
	}
	n := float64(len(vs))
	idf := make(map[string]float64, len(df))
	for t, d := range df {
		idf[t] = math.Log((n+1)/(float64(d)+1)) + 1
	}
	return idf
}

// Weighted aplica el idf y normaliza: r̂ = r/‖r‖.
func Weighted(v Vec, idf map[string]float64) Vec {
	out := make(Vec, len(v))
	for t, x := range v {
		w := idf[t]
		if w == 0 {
			w = 1
		}
		out[t] = x * w
	}
	return Normalize(out)
}

func Dot(a, b Vec) float64 {
	if len(a) > len(b) {
		a, b = b, a
	}
	s := 0.0
	for t, x := range a {
		s += x * b[t]
	}
	return s
}

func Norm(a Vec) float64 { return math.Sqrt(Dot(a, a)) }

func Normalize(a Vec) Vec {
	n := Norm(a)
	if n == 0 {
		return a
	}
	out := make(Vec, len(a))
	for t, x := range a {
		out[t] = x / n
	}
	return out
}

// Cosine = r·s / (‖r‖‖s‖).
func Cosine(a, b Vec) float64 {
	na, nb := Norm(a), Norm(b)
	if na == 0 || nb == 0 {
		return 0
	}
	return Dot(a, b) / (na * nb)
}

// GramSchmidt ortonormaliza los vectores en orden; omite los que ya están en el espacio de los anteriores.
// Devuelve la base y, para cada vector de entrada, el índice de su vector de la base (−1 si se omitió).
func GramSchmidt(vs []Vec) ([]Vec, []int) {
	var basis []Vec
	idx := make([]int, len(vs))
	for i, v := range vs {
		u := make(Vec, len(v))
		for t, x := range v {
			u[t] = x
		}
		for _, e := range basis { // u ← u − (u·e)e  (Gram–Schmidt modificado, más estable)
			c := Dot(u, e)
			for t, x := range e {
				u[t] -= c * x
			}
		}
		if n := Norm(u); n > 1e-6 {
			for t := range u {
				u[t] /= n
			}
			idx[i] = len(basis)
			basis = append(basis, u)
		} else {
			idx[i] = -1
		}
	}
	return basis, idx
}

// Novelty proyecta r sobre la base ortonormal: devuelve la fracción de ‖r‖² que no explica la base
// y la parte que explica cada vector de la base, (r·eᵢ)²/‖r‖².
func Novelty(r Vec, basis []Vec) (float64, []float64) {
	rr := Dot(r, r)
	if rr == 0 {
		return 0, nil
	}
	shares := make([]float64, len(basis))
	explained := 0.0
	for i, e := range basis {
		c := Dot(r, e)
		shares[i] = c * c / rr
		explained += shares[i]
	}
	return math.Max(0, 1-explained), shares
}

// SimHash proyecta el vector sobre 64 hiperplanos pseudoaleatorios (uno por bit del hash de cada término).
func SimHash(v Vec) uint64 {
	var acc [64]float64
	for t, x := range v {
		h := fnv.New64a()
		h.Write([]byte(t))
		s := h.Sum64()
		for b := 0; b < 64; b++ {
			if s&(1<<uint(b)) != 0 {
				acc[b] += x
			} else {
				acc[b] -= x
			}
		}
	}
	var out uint64
	for b := 0; b < 64; b++ {
		if acc[b] > 0 {
			out |= 1 << uint(b)
		}
	}
	return out
}

// SimHashSim = 1 − distancia de Hamming / 64.
func SimHashSim(a, b uint64) float64 { return 1 - float64(bits.OnesCount64(a^b))/64 }

// PageRank calcula el autovector dominante por el método de las potencias con amortiguación d:
// r_{i+1} = d·L·r_i + (1−d)/n, con L la matriz de enlaces normalizada por columnas (pesos w[i][j] de j → i).
func PageRank(w [][]float64, d float64, maxIter int) ([]float64, int) {
	n := len(w)
	if n == 0 {
		return nil, 0
	}
	out := make([]float64, n) // peso saliente de cada nodo
	for j := 0; j < n; j++ {
		for i := 0; i < n; i++ {
			out[j] += w[i][j]
		}
	}
	r := make([]float64, n)
	for i := range r {
		r[i] = 1 / float64(n)
	}
	it := 0
	for ; it < maxIter; it++ {
		next := make([]float64, n)
		dangling := 0.0
		for j := 0; j < n; j++ {
			if out[j] == 0 {
				dangling += r[j]
			}
		}
		for i := 0; i < n; i++ {
			s := 0.0
			for j := 0; j < n; j++ {
				if out[j] > 0 {
					s += w[i][j] / out[j] * r[j]
				}
			}
			next[i] = d*(s+dangling/float64(n)) + (1-d)/float64(n)
		}
		delta := 0.0
		for i := range r {
			delta += math.Abs(next[i] - r[i])
		}
		r = next
		if delta < 1e-10 {
			it++
			break
		}
	}
	return r, it
}

var reSentence = regexp.MustCompile(`([.!?…])\s+`)

// Sentences divide el texto en frases (sin tablas ni código).
func Sentences(md string) []string {
	var out []string
	inCode := false
	for _, l := range strings.Split(md, "\n") {
		t := strings.TrimSpace(l)
		if strings.HasPrefix(t, "```") {
			inCode = !inCode
			continue
		}
		if inCode || t == "" || strings.HasPrefix(t, "|") || strings.HasPrefix(t, "#") {
			continue
		}
		t = strings.TrimLeft(t, "-*>0123456789. ")
		t = strings.NewReplacer("**", "", "__", "", "`", "", `\*`, "*", `\_`, "_").Replace(t)
		for _, s := range strings.Split(reSentence.ReplaceAllString(t, "$1\n"), "\n") {
			if s = strings.TrimSpace(s); len(strings.Fields(s)) >= 5 {
				out = append(out, s)
			}
		}
		if len(out) > 400 {
			break
		}
	}
	return out
}

// Summary elige las frases más centrales con TextRank (PageRank sobre la similitud coseno entre frases),
// en el orden en que aparecen, y las palabras clave con mayor TF-IDF.
func Summary(md string, idf map[string]float64, nSent, nKeys int) (sentences []string, keywords []string) {
	ss := Sentences(md)
	if len(ss) > 0 {
		vs := make([]Vec, len(ss))
		for i, s := range ss {
			vs[i] = Weighted(TermVec(s), idf)
		}
		w := make([][]float64, len(ss))
		for i := range w {
			w[i] = make([]float64, len(ss))
			for j := range ss {
				if i != j {
					w[i][j] = math.Max(0, Dot(vs[i], vs[j]))
				}
			}
		}
		r, _ := PageRank(w, 0.85, 100)
		order := make([]int, len(ss))
		for i := range order {
			order[i] = i
		}
		sort.SliceStable(order, func(a, b int) bool { return r[order[a]] > r[order[b]] })
		if len(order) > nSent {
			order = order[:nSent]
		}
		sort.Ints(order)
		for _, i := range order {
			sentences = append(sentences, ss[i])
		}
	}
	type kv struct {
		k string
		v float64
	}
	var all []kv
	for t, x := range TermVec(md) {
		w := idf[t]
		if w == 0 {
			w = 1
		}
		all = append(all, kv{t, x * w})
	}
	sort.Slice(all, func(i, j int) bool { return all[i].v > all[j].v || (all[i].v == all[j].v && all[i].k < all[j].k) })
	for _, x := range all[:min(nKeys, len(all))] {
		keywords = append(keywords, x.k)
	}
	return
}
