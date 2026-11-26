package main

// Herramientas: historial cifrado (3), generador por lotes (2) y QR Vault (4).

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"image/color"
	"math"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"opencriptg.local/desktop/internal/qr"
	"opencriptg.local/desktop/internal/sealed"
)

// decodeN es decode con un límite mayor (notas y sesiones).
func decodeN(w http.ResponseWriter, r *http.Request, v any, limit int64) error {
	r.Body = http.MaxBytesReader(w, r.Body, limit)
	if !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
		jsonOut(w, 415, map[string]string{"error": "json requerido"})
		return errors.New("bad type")
	}
	if err := json.NewDecoder(r.Body).Decode(v); err != nil {
		jsonOut(w, 400, map[string]string{"error": "solicitud no válida o demasiado grande"})
		return err
	}
	return nil
}

func jsonHandler[T any](a *api, limit int64, fn func(T) (map[string]any, int, error)) http.HandlerFunc {
	return a.tokenGuard(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" {
			http.Error(w, "method", 405)
			return
		}
		var q T
		if decodeN(w, r, &q, limit) != nil {
			return
		}
		res, status, err := fn(q)
		if err != nil {
			jsonOut(w, status, map[string]string{"error": err.Error()})
			return
		}
		jsonOut(w, 200, res)
	})
}

// ── Historial ──

type histEntry struct {
	ID      string            `json:"id"`
	TS      string            `json:"ts"`
	Tool    string            `json:"tool"`
	Type    string            `json:"type"`
	Label   string            `json:"label"`
	Variant string            `json:"variant"`
	Value   string            `json:"value"`
	Meta    map[string]string `json:"meta,omitempty"`
}

type histFile struct {
	V     int         `json:"v"`
	Items []histEntry `json:"items"`
}

const histMax = 5000

var histMu sync.Mutex

func (a *api) histLoad() (*histFile, []byte, error) {
	k, err := a.dataKey()
	if err != nil {
		return nil, nil, err
	}
	h := &histFile{V: 1}
	if _, err := sealed.Load(k, "history", a.privatePath("history.ocgs"), h); err != nil {
		return nil, nil, err
	}
	return h, k, nil
}

func newID() string { b := make([]byte, 8); _, _ = rand.Read(b); return hex.EncodeToString(b) }

// histAdd añade entradas (las más nuevas al final) y recorta a histMax.
func (a *api) histAdd(items []histEntry) (int, error) {
	histMu.Lock()
	defer histMu.Unlock()
	h, k, err := a.histLoad()
	if err != nil {
		return 0, err
	}
	now := time.Now().UTC().Format(time.RFC3339)
	n := 0
	for _, it := range items {
		if strings.TrimSpace(it.Value) == "" || len(it.Value) > 8192 {
			continue
		}
		it.ID, it.TS = newID(), now
		it.Tool, it.Label = clip(it.Tool, 40), clip(it.Label, 160)
		h.Items = append(h.Items, it)
		n++
	}
	if len(h.Items) > histMax {
		h.Items = h.Items[len(h.Items)-histMax:]
	}
	a.dbCodes(h.Items[max(0, len(h.Items)-n):])
	return n, sealed.Save(k, "history", a.privatePath("history.ocgs"), h)
}

func clip(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	return string([]rune(s)[:n])
}

func csvCell(s string) string {
	if s != "" && strings.ContainsRune("=+-@\t\r", rune(s[0])) { // evita fórmulas al abrir en hojas de cálculo
		s = "'" + s
	}
	return `"` + strings.ReplaceAll(s, `"`, `""`) + `"`
}

func mdCell(s string) string { return strings.ReplaceAll(strings.ReplaceAll(s, "|", `\|`), "\n", " ") }

// formatEntries convierte entradas a CSV, JSON, Markdown o TXT.
func formatEntries(items []histEntry, format, title string) (string, string, error) {
	var b strings.Builder
	switch format {
	case "csv":
		b.WriteString("fecha,herramienta,tipo,nombre,variante,valor\r\n")
		for _, it := range items {
			b.WriteString(strings.Join([]string{csvCell(it.TS), csvCell(it.Tool), csvCell(it.Type), csvCell(it.Label), csvCell(it.Variant), csvCell(it.Value)}, ",") + "\r\n")
		}
		return b.String(), "csv", nil
	case "json":
		j, _ := json.MarshalIndent(map[string]any{"tool": "OpencriptG", "title": title, "exported": time.Now().UTC().Format(time.RFC3339), "items": items}, "", "  ")
		return string(j), "json", nil
	case "md":
		b.WriteString("# " + title + "\n\n_Exportado por OpencriptG by Hashcod el " + time.Now().Format("02/01/2006 15:04") + "_\n\n| Fecha | Herramienta | Nombre | Variante | Valor |\n| --- | --- | --- | --- | --- |\n")
		for _, it := range items {
			b.WriteString(fmt.Sprintf("| %s | %s | %s | %s | `%s` |\n", mdCell(it.TS), mdCell(it.Tool), mdCell(it.Label), mdCell(it.Variant), strings.ReplaceAll(mdCell(it.Value), "`", "ˋ")))
		}
		return b.String(), "md", nil
	case "txt":
		b.WriteString(title + "\n" + strings.Repeat("=", utf8.RuneCountInString(title)) + "\n\n")
		for _, it := range items {
			b.WriteString(fmt.Sprintf("[%s] %s · %s %s\n%s\n\n", it.TS, it.Tool, it.Label, it.Variant, it.Value))
		}
		return b.String(), "txt", nil
	}
	return "", "", errors.New("formato no válido (csv, json, md o txt)")
}

type histReq struct {
	Action string      `json:"action"` // list | add | delete | clear | export
	Items  []histEntry `json:"items"`
	IDs    []string    `json:"ids"`
	Format string      `json:"format"`
	Mode   string      `json:"mode"`
}

func (a *api) history(q histReq) (map[string]any, int, error) {
	switch q.Action {
	case "add":
		if len(q.Items) > 1000 {
			return nil, 400, errors.New("máximo 1000 entradas por vez")
		}
		n, err := a.histAdd(q.Items)
		if err != nil {
			return nil, 500, err
		}
		return map[string]any{"added": n}, 200, nil
	case "list", "delete", "clear", "export":
	default:
		return nil, 400, errors.New("acción no válida")
	}
	histMu.Lock()
	defer histMu.Unlock()
	h, k, err := a.histLoad()
	if err != nil {
		return nil, 423, err
	}
	switch q.Action {
	case "delete", "clear":
		if q.Action == "clear" {
			h.Items = nil
		} else {
			del := map[string]bool{}
			for _, id := range q.IDs {
				del[id] = true
			}
			keep := h.Items[:0]
			for _, it := range h.Items {
				if !del[it.ID] {
					keep = append(keep, it)
				}
			}
			h.Items = keep
		}
		if err := sealed.Save(k, "history", a.privatePath("history.ocgs"), h); err != nil {
			return nil, 500, err
		}
	case "export":
		items := h.Items
		if len(q.IDs) > 0 {
			sel := map[string]bool{}
			for _, id := range q.IDs {
				sel[id] = true
			}
			items = nil
			for _, it := range h.Items {
				if sel[it.ID] {
					items = append(items, it)
				}
			}
		}
		content, ext, err := formatEntries(items, q.Format, "Historial de OpencriptG")
		if err != nil {
			return nil, 400, err
		}
		target, cancelled, status, err := saveExternal("OpencriptG_historial_"+time.Now().Format("20060102_150405")+"."+ext, []byte(content), q.Mode)
		if err != nil {
			return nil, status, err
		}
		return map[string]any{"saved": target, "cancelled": cancelled, "count": len(items)}, 200, nil
	}
	out := make([]histEntry, len(h.Items))
	for i := range h.Items { // más recientes primero
		out[i] = h.Items[len(h.Items)-1-i]
	}
	return map[string]any{"items": out, "max": histMax}, 200, nil
}

// ── Generador por lotes ──

var charsets = map[string]string{
	"hex":       "0123456789abcdef",
	"base64":    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/",
	"base64url": "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_",
	"alnum":     "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789",
	"alpha":     "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz",
	"numeric":   "0123456789",
	"crockford": "0123456789ABCDEFGHJKMNPQRSTVWXYZ",
}

func alphabetFor(name, custom string) ([]rune, error) {
	s, ok := charsets[name]
	if name == "custom" {
		seen := map[rune]bool{}
		var out []rune
		for _, r := range custom {
			if unicode.IsSpace(r) || r == '"' || r == '\\' || !unicode.IsPrint(r) || seen[r] {
				continue
			}
			seen[r] = true
			out = append(out, r)
		}
		if len(out) < 2 || len(out) > 256 {
			return nil, errors.New("el alfabeto personalizado necesita entre 2 y 256 caracteres distintos (sin espacios ni comillas)")
		}
		return out, nil
	}
	if !ok {
		return nil, errors.New("alfabeto no válido")
	}
	return []rune(s), nil
}

// uniform devuelve un índice uniforme en [0, n) con muestreo por rechazo (sin sesgo de módulo).
func uniform(n int, buf *[]byte) int {
	limit := 256 - 256%n
	for {
		if len(*buf) == 0 {
			*buf = make([]byte, 256)
			_, _ = rand.Read(*buf)
		}
		b := int((*buf)[0])
		*buf = (*buf)[1:]
		if b < limit {
			return b % n
		}
	}
}

// gammaQ: función gamma incompleta regularizada superior Q(s, x) (Numerical Recipes 6.2).
func gammaQ(s, x float64) float64 {
	if x <= 0 {
		return 1
	}
	lg, _ := math.Lgamma(s)
	if x < s+1 {
		sum, del, ap := 1/s, 1/s, s
		for i := 0; i < 1000; i++ {
			ap++
			del *= x / ap
			sum += del
			if math.Abs(del) < math.Abs(sum)*1e-14 {
				break
			}
		}
		return 1 - sum*math.Exp(-x+s*math.Log(x)-lg)
	}
	b := x + 1 - s
	c, d := 1/1e-300, 1/b
	h := d
	for i := 1; i < 1000; i++ {
		an := -float64(i) * (float64(i) - s)
		b += 2
		d = an*d + b
		if math.Abs(d) < 1e-300 {
			d = 1e-300
		}
		c = b + an/c
		if math.Abs(c) < 1e-300 {
			c = 1e-300
		}
		d = 1 / d
		del := d * c
		h *= del
		if math.Abs(del-1) < 1e-14 {
			break
		}
	}
	return math.Exp(-x+s*math.Log(x)-lg) * h
}

type batchStats struct {
	N            int     `json:"n"`
	Alphabet     int     `json:"alphabet"`
	EntropyBits  float64 `json:"entropyBits"` // por elemento (teórica, modo personalizado)
	ShannonChar  float64 `json:"shannonChar"` // bits/carácter observados
	Chi2         float64 `json:"chi2"`
	Dof          int     `json:"dof"`
	P            float64 `json:"p"`
	Dupes        int     `json:"dupes"`
	MinLen       int     `json:"minLen"`
	MaxLen       int     `json:"maxLen"`
	Hist         []int   `json:"hist"` // frecuencias por símbolo del alfabeto (≤ 64 primeros)
	Theoretical  bool    `json:"theoretical"`
	CollisionLog float64 `json:"collisionLog10"` // log10 de la probabilidad de colisión (cumpleaños)
}

func analyzeBatch(bodies []string, alpha []rune, theoretical bool, perItemBits float64) batchStats {
	idx := map[rune]int{}
	for i, r := range alpha {
		idx[r] = i
	}
	counts := make([]int, len(alpha))
	seen := map[string]bool{}
	st := batchStats{N: len(bodies), Alphabet: len(alpha), Theoretical: theoretical, MinLen: math.MaxInt32}
	total := 0
	for _, b := range bodies {
		if seen[b] {
			st.Dupes++
		}
		seen[b] = true
		l := 0
		for _, r := range b {
			l++
			if k, ok := idx[r]; ok {
				counts[k]++
				total++
			}
		}
		st.MinLen, st.MaxLen = min(st.MinLen, l), max(st.MaxLen, l)
	}
	if st.N == 0 {
		st.MinLen = 0
	}
	if total > 0 && len(alpha) > 1 {
		e := float64(total) / float64(len(alpha))
		for _, c := range counts {
			st.Chi2 += (float64(c) - e) * (float64(c) - e) / e
			if c > 0 {
				p := float64(c) / float64(total)
				st.ShannonChar -= p * math.Log2(p)
			}
		}
		st.Dof = len(alpha) - 1
		st.P = gammaQ(float64(st.Dof)/2, st.Chi2/2)
	}
	st.EntropyBits = perItemBits
	if perItemBits > 0 && st.N > 1 { // P(colisión) ≈ n²/2^(b+1)
		st.CollisionLog = (2*math.Log10(float64(st.N)) - (perItemBits+1)*math.Log10(2))
	}
	st.Hist = counts
	if len(st.Hist) > 64 {
		st.Hist = st.Hist[:64]
	}
	st.Chi2, st.P, st.ShannonChar = round6(st.Chi2), round6(st.P), round6(st.ShannonChar)
	return st
}

func round6(x float64) float64 { return math.Round(x*1e6) / 1e6 }

type batchItem struct {
	Value string `json:"value"`
	Body  string `json:"body"`
}

type batchReq struct {
	Action  string      `json:"action"` // generate | analyze | save | export
	Charset string      `json:"charset"`
	Custom  string      `json:"custom"`
	Length  int         `json:"length"`
	Qty     int         `json:"qty"`
	Prefix  string      `json:"prefix"`
	Items   []batchItem `json:"items"`
	TypeID  string      `json:"typeId"`
	Label   string      `json:"label"`
	Variant string      `json:"variant"`
	History bool        `json:"history"`
	Format  string      `json:"format"`
	Mode    string      `json:"mode"`
	Verify  bool        `json:"verify"`
}

var rePrefix = func(s string) bool {
	if utf8.RuneCountInString(s) > 16 {
		return false
	}
	for _, r := range s {
		if !(r == '_' || r == '-' || r == '.' || unicode.IsLetter(r) || unicode.IsDigit(r)) {
			return false
		}
	}
	return true
}

func (a *api) batch(q batchReq) (map[string]any, int, error) {
	if q.Qty > 500 || len(q.Items) > 500 {
		return nil, 400, errors.New("máximo 500 elementos por lote")
	}
	res := map[string]any{}
	var alpha []rune
	perItem := 0.0
	switch q.Action {
	case "generate":
		var err error
		if alpha, err = alphabetFor(q.Charset, q.Custom); err != nil {
			return nil, 400, err
		}
		if q.Length < 4 || q.Length > 1024 {
			return nil, 400, errors.New("longitud entre 4 y 1024")
		}
		if q.Qty < 1 {
			q.Qty = 10
		}
		if !rePrefix(q.Prefix) {
			return nil, 400, errors.New("prefijo: hasta 16 letras, dígitos, «_», «-» o «.»")
		}
		var buf []byte
		q.Items = make([]batchItem, q.Qty)
		for i := range q.Items {
			b := make([]rune, q.Length)
			for j := range b {
				b[j] = alpha[uniform(len(alpha), &buf)]
			}
			q.Items[i] = batchItem{Value: q.Prefix + string(b), Body: string(b)}
		}
		perItem = float64(q.Length) * math.Log2(float64(len(alpha)))
		res["items"] = q.Items
	case "analyze", "save", "export":
		if len(q.Items) == 0 {
			return nil, 400, errors.New("el lote está vacío")
		}
		if q.Charset != "" {
			alpha, _ = alphabetFor(q.Charset, q.Custom)
		}
	default:
		return nil, 400, errors.New("acción no válida")
	}
	bodies := make([]string, len(q.Items))
	for i, it := range q.Items {
		if len(it.Value) > 8192 {
			return nil, 400, errors.New("elemento demasiado largo")
		}
		bodies[i] = it.Body
		if bodies[i] == "" {
			bodies[i] = it.Value
		}
	}
	theoretical := alpha != nil
	if alpha == nil { // lote del catálogo: alfabeto observado
		set := map[rune]bool{}
		for _, b := range bodies {
			for _, r := range b {
				set[r] = true
			}
		}
		for r := range set {
			alpha = append(alpha, r)
		}
		sort.Slice(alpha, func(i, j int) bool { return alpha[i] < alpha[j] })
	} else if perItem == 0 && len(bodies) > 0 {
		perItem = float64(utf8.RuneCountInString(bodies[0])) * math.Log2(float64(len(alpha)))
	}
	st := analyzeBatch(bodies, alpha, theoretical, round6(perItem))
	res["stats"] = st
	if q.Verify || q.Action == "save" {
		j := a.java()
		v := map[string]any{"available": j.Available, "version": j.Version}
		if j.Available {
			chi, d, err := j.BatchStats(string(alpha), bodies)
			if err != nil {
				v["error"] = err.Error()
			} else {
				v["chi2"], v["dupes"] = chi, d
				v["verified"] = math.Abs(chi-st.Chi2) < 1e-4*math.Max(1, st.Chi2) && d == st.Dupes
			}
		}
		res["java"] = v
	}
	label := clip(strings.TrimSpace(q.Label), 80)
	if label == "" {
		label = "Lote personalizado"
	}
	switch q.Action {
	case "save":
		lines := []string{"# OpencriptG · Generador por lotes — " + label, fmt.Sprintf("# %d elementos · χ² = %.3f (gl %d, p = %.4f) · duplicados: %d", st.N, st.Chi2, st.Dof, st.P, st.Dupes),
			"# ⚠ Contiene valores secretos: no lo compartas.", "", "module.exports =", "  tool: \"Generador por lotes\"", "  type: " + coffeeStr(q.TypeID), "  name: " + coffeeStr(label), "  variant: " + coffeeStr(q.Variant),
			"  charset: " + coffeeStr(q.Charset), fmt.Sprintf("  length: %d", q.Length), "  prefix: " + coffeeStr(q.Prefix), fmt.Sprintf("  entropyBitsPerItem: %v", st.EntropyBits),
			fmt.Sprintf("  stats: { n: %d, chi2: %v, dof: %d, p: %v, dupes: %d }", st.N, st.Chi2, st.Dof, st.P, st.Dupes), "  items: ["}
		for _, it := range q.Items {
			lines = append(lines, "    "+coffeeStr(it.Value))
		}
		lines = append(lines, "  ]", "  created: "+coffeeStr(time.Now().UTC().Format(time.RFC3339)), "")
		id := reIadID.ReplaceAllString(q.TypeID, "_")
		if id == "" {
			id = "lote"
		}
		rel := fmt.Sprintf("codes/batch/BATCH_%s_%d_%s.coffee", id, st.N, time.Now().Format("20060102_150405"))
		ext, err := a.core.SaveCode(rel, strings.Join(lines, "\n"), true)
		if err != nil {
			return nil, 500, err
		}
		res["saved"] = map[string]string{"path": rel, "external": ext}
		if q.History {
			hs := make([]histEntry, len(q.Items))
			for i, it := range q.Items {
				hs[i] = histEntry{Tool: "Lotes", Type: q.TypeID, Label: label, Variant: q.Variant, Value: it.Value}
			}
			if n, err := a.histAdd(hs); err == nil {
				res["historyAdded"] = n
			}
		}
	case "export":
		hs := make([]histEntry, len(q.Items))
		now := time.Now().UTC().Format(time.RFC3339)
		for i, it := range q.Items {
			hs[i] = histEntry{TS: now, Tool: "Lotes", Type: q.TypeID, Label: label, Variant: q.Variant, Value: it.Value}
		}
		content, ext, err := formatEntries(hs, q.Format, label)
		if err != nil {
			return nil, 400, err
		}
		target, cancelled, status, err := saveExternal(fmt.Sprintf("OpencriptG_lote_%d_%s.%s", len(hs), time.Now().Format("20060102_150405"), ext), []byte(content), q.Mode)
		if err != nil {
			return nil, status, err
		}
		res["exported"], res["cancelled"] = target, cancelled
	}
	return res, 200, nil
}

// ── QR Vault ──

var qrThemes = map[string][2]color.RGBA{
	"claro":   {{0, 0, 0, 255}, {255, 255, 255, 255}},
	"oscuro":  {{244, 244, 245, 255}, {11, 12, 13, 255}},
	"sellado": {{20, 52, 120, 255}, {247, 245, 238, 255}},
}

type qrReq struct {
	Action  string `json:"action"` // make | verify | export
	Payload string `json:"payload"`
	Level   string `json:"level"`
	Theme   string `json:"theme"`
	Scale   int    `json:"scale"`
	Label   string `json:"label"`
	Mode    string `json:"mode"`
}

func (a *api) qrTool(q qrReq) (map[string]any, int, error) {
	if q.Payload == "" {
		return nil, 400, errors.New("no hay contenido para el QR")
	}
	lvl := qr.ParseLevel(q.Level)
	code, err := qr.Encode([]byte(q.Payload), lvl, 1)
	if err != nil {
		return nil, 400, fmt.Errorf("%v: %d bytes; con el nivel %s caben %d", err, len(q.Payload), lvl, qr.Capacity(40, lvl))
	}
	th, ok := qrThemes[q.Theme]
	if !ok {
		th = qrThemes["claro"]
	}
	if q.Scale < 2 || q.Scale > 24 {
		q.Scale = 10
	}
	res := map[string]any{"version": code.Version, "level": lvl.String(), "mask": code.Mask, "size": code.Size, "bytes": len(q.Payload), "capacity": qr.Capacity(code.Version, lvl)}
	if q.Action == "make" {
		res["rows"] = code.Rows()
		return res, 200, nil
	}
	png, err := code.PNG(q.Scale, th[0], th[1])
	if err != nil {
		return nil, 500, err
	}
	j := a.java()
	v := map[string]any{"available": j.Available, "version": j.Version}
	if j.Available {
		text, ecl, err := j.DecodeQR(png)
		if err != nil {
			v["error"] = err.Error()
		} else {
			v["verified"], v["ecl"] = text == q.Payload && ecl == lvl.String(), ecl
		}
	}
	res["java"] = v
	if q.Action == "export" {
		id := reIadID.ReplaceAllString(clip(q.Label, 40), "_")
		if id == "" {
			id = "codigo"
		}
		target, cancelled, status, err := saveExternal(fmt.Sprintf("OpencriptG_QR_%s_%s.png", id, time.Now().Format("20060102_150405")), png, q.Mode)
		if err != nil {
			return nil, status, err
		}
		res["saved"], res["cancelled"] = target, cancelled
	} else {
		res["png"] = base64.StdEncoding.EncodeToString(png)
	}
	return res, 200, nil
}

func (a *api) registerTools(mux *http.ServeMux) {
	mux.HandleFunc("/api/history", jsonHandler(a, 4<<20, a.history))
	mux.HandleFunc("/api/batch", jsonHandler(a, 4<<20, a.batch))
	mux.HandleFunc("/api/qr", jsonHandler(a, 64<<10, a.qrTool))
	a.registerPsot(mux)
	a.registerMrn(mux)
	a.registerExportContent(mux)
	a.registerNotesSessions(mux)
	a.registerCipherLine(mux)
	a.registerLabels(mux)
	a.registerDBSearch(mux)
	a.registerDocs(mux)
	a.registerSheets(mux)
	a.registerMeetings(mux)
	a.registerConvert(mux)
}
