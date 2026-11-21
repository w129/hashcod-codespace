package cipherline

// SVG Precision Engine, PDF vectorial, manifiesto firmado y Stroke Verification Engine.

import (
	"bytes"
	"compress/zlib"
	"crypto/ed25519"
	"crypto/sha256"
	"io"

	"encoding/hex"
	"encoding/xml"
	"errors"
	"fmt"
	"golang.org/x/crypto/hkdf"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

func (a *Art) layers() []string {
	seen := map[string]bool{}
	var out []string
	for _, s := range a.Strokes {
		if !seen[s.Layer] {
			seen[s.Layer] = true
			out = append(out, s.Layer)
		}
	}
	return out
}

func cpAttr(cp [4]Pt) string {
	p := make([]string, 4)
	for k, q := range cp {
		p[k] = f3(q.X) + "," + f3(q.Y)
	}
	return strings.Join(p, " ")
}

// SVG genera un SVG editable: cada trazo es un <path> con su id y los datos necesarios para verificarlo.
func (a *Art) SVG() string {
	var b strings.Builder
	fmt.Fprintf(&b, `<?xml version="1.0" encoding="UTF-8"?>`+"\n")
	fmt.Fprintf(&b, `<svg xmlns="http://www.w3.org/2000/svg" xmlns:cl="https://hashcod.local/cipherline" viewBox="0 0 %s %s" width="%s" height="%s" data-art-id="%s" data-version="%d" data-bases="%s" data-eps="%s" data-merkle="%s">`+"\n",
		f2(a.P.W), f2(a.P.H), f2(a.P.W), f2(a.P.H), xmlEsc(a.P.ArtID), a.P.Version, basesStr(a.P.Bases), f3(a.P.Eps), hex.EncodeToString(a.Root[:]))
	fmt.Fprintf(&b, "<title>%s · CipherLine</title>\n<desc>Grabado vectorial CipherLine (OpencriptG by Hashcod). Modelo %s, %d trazos, raíz Merkle %s.</desc>\n", xmlEsc(a.P.ArtID), Model, len(a.Strokes), hex.EncodeToString(a.Root[:]))
	fmt.Fprintf(&b, `<rect width="100%%" height="100%%" fill="#ffffff"/>`+"\n")
	for _, ly := range a.layers() {
		fmt.Fprintf(&b, `<g id="capa-%s" fill="none" stroke="#141414" stroke-linecap="round" stroke-linejoin="round">`+"\n", xmlEsc(ly))
		for _, s := range a.Strokes {
			if s.Layer != ly {
				continue
			}
			fmt.Fprintf(&b, `<path id="%s" d="%s" stroke-width="%s" data-l="%s" data-w="%s" data-cp="%s" data-h="%s"/>`+"\n", s.ID, s.Path, f2(s.W), xmlEsc(s.Layer), f3(s.W), cpAttr(s.CP), hex.EncodeToString(s.D[:]))
		}
		b.WriteString("</g>\n")
	}
	b.WriteString("</svg>\n")
	return b.String()
}

func xmlEsc(s string) string {
	var b bytes.Buffer
	_ = xml.EscapeText(&b, []byte(s))
	return b.String()
}

func basesStr(b [3]float64) string {
	return strconv.FormatFloat(b[0], 'g', -1, 64) + "·" + strconv.FormatFloat(b[1], 'g', -1, 64) + "·" + strconv.FormatFloat(b[2], 'g', -1, 64)
}

var reCmd = regexp.MustCompile(`[MC]|-?\d+(?:\.\d+)?`)

// PDF genera un PDF vectorial de una página con todos los trazos (flujo comprimido con Flate).
func (a *Art) PDF() []byte {
	var cs bytes.Buffer
	sc := 0.75 // 1 px = 0.75 pt
	H := a.P.H * sc
	cs.WriteString("1 J 1 j 0.078 0.078 0.078 RG\n")
	last := -1.0
	for _, s := range a.Strokes {
		w := s.W * sc
		if w != last {
			fmt.Fprintf(&cs, "%s w\n", f3(w))
			last = w
		}
		tok := reCmd.FindAllString(s.Path, -1)
		var nums []float64
		op := ""
		emit := func() {
			pt := func(i int) string { return f2(nums[i]*sc) + " " + f2(H-nums[i+1]*sc) }
			switch op {
			case "M":
				if len(nums) >= 2 {
					cs.WriteString(pt(0) + " m\n")
				}
			case "C":
				for k := 0; k+5 < len(nums); k += 6 {
					cs.WriteString(pt(k) + " " + pt(k+2) + " " + pt(k+4) + " c\n")
				}
			}
			nums = nums[:0]
		}
		for _, t := range tok {
			if t == "M" || t == "C" {
				emit()
				op = t
				continue
			}
			v, _ := strconv.ParseFloat(t, 64)
			nums = append(nums, v)
		}
		emit()
		cs.WriteString("S\n")
	}
	var z bytes.Buffer
	zw := zlib.NewWriter(&z)
	zw.Write(cs.Bytes())
	zw.Close()
	var pdf bytes.Buffer
	var offs []int
	obj := func(body string) {
		offs = append(offs, pdf.Len())
		fmt.Fprintf(&pdf, "%d 0 obj\n%s\nendobj\n", len(offs), body)
	}
	pdf.WriteString("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
	obj("<< /Type /Catalog /Pages 2 0 R >>")
	obj("<< /Type /Pages /Kids [3 0 R] /Count 1 >>")
	obj(fmt.Sprintf("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 %s %s] /Contents 4 0 R /Resources << >> >>", f2(a.P.W*sc), f2(H)))
	offs = append(offs, pdf.Len())
	fmt.Fprintf(&pdf, "4 0 obj\n<< /Length %d /Filter /FlateDecode >>\nstream\n", z.Len())
	pdf.Write(z.Bytes())
	pdf.WriteString("\nendstream\nendobj\n")
	obj(fmt.Sprintf("<< /Title (CipherLine %s) /Producer (OpencriptG by Hashcod) /Subject (Merkle %s) >>", strings.Map(func(r rune) rune {
		if r == '(' || r == ')' || r == '\\' || r > 126 {
			return '_'
		}
		return r
	}, a.P.ArtID), hex.EncodeToString(a.Root[:])))
	xref := pdf.Len()
	fmt.Fprintf(&pdf, "xref\n0 %d\n0000000000 65535 f \n", len(offs)+1)
	for _, o := range offs {
		fmt.Fprintf(&pdf, "%010d 00000 n \n", o)
	}
	fmt.Fprintf(&pdf, "trailer\n<< /Size %d /Root 1 0 R /Info %d 0 R >>\nstartxref\n%d\n%%%%EOF\n", len(offs)+1, len(offs), xref)
	return pdf.Bytes()
}

// Manifest es el manifiesto JSON verificable de la obra.
type Manifest struct {
	Tool       string            `json:"tool"`
	Format     string            `json:"format"`
	ArtID      string            `json:"artId"`
	Version    uint32            `json:"version"`
	Mode       string            `json:"mode"`
	Model      string            `json:"model"`
	Bases      [3]float64        `json:"bases"`
	Eps        float64           `json:"eps"`
	Width      float64           `json:"width"`
	Height     float64           `json:"height"`
	KeyFP      string            `json:"keyFingerprint"`
	Count      int               `json:"strokeCount"`
	MerkleRoot string            `json:"merkleRoot"`
	Layers     map[string]int    `json:"layers"`
	Strokes    []ManifestStroke  `json:"strokes"`
	Created    string            `json:"created"`
	Edits      []ManifestEdit    `json:"edits,omitempty"`
	Signature  ManifestSignature `json:"signature"`
	Author     *AuthorCert       `json:"author,omitempty"`
}

type ManifestEdit struct {
	ID string        `json:"id"`
	CP [4][2]float64 `json:"cp"`
}

// AuthorCert: declaración de autoría firmada con una clave Ed25519 derivada del código del autor.
type AuthorCert struct {
	Name      string `json:"name"`
	Contact   string `json:"contact,omitempty"`
	Statement string `json:"statement"`
	Created   string `json:"created"`
	PublicKey string `json:"publicKey"`
	Signed    string `json:"signed"`
	Sig       string `json:"sig"`
}

// AuthorSeed deriva la semilla Ed25519 del autor a partir de su código (HKDF, etiqueta propia).
func AuthorSeed(code []byte) []byte {
	k := make([]byte, 32)
	_, _ = io.ReadFull(hkdf.New(sha256.New, code, []byte(Salt), []byte("author-ed25519")), k)
	return k
}

func authorString(m *Manifest, c *AuthorCert) string {
	return strings.Join([]string{"CLA/1", m.ArtID, strconv.FormatUint(uint64(m.Version), 10), m.MerkleRoot, c.Name, c.Contact, c.Statement, c.Created}, "|")
}

// SignAuthor añade el certificado de autoría.
func (m *Manifest) SignAuthor(code []byte, name, contact, statement string) {
	priv := ed25519.NewKeyFromSeed(AuthorSeed(code))
	c := &AuthorCert{Name: name, Contact: contact, Statement: statement, Created: m.Created, PublicKey: hex.EncodeToString(priv.Public().(ed25519.PublicKey))}
	c.Signed = authorString(m, c)
	c.Sig = hex.EncodeToString(ed25519.Sign(priv, []byte(c.Signed)))
	m.Author = c
}

type ManifestStroke struct {
	ID    string `json:"id"`
	Layer string `json:"layer"`
	Hash  string `json:"hash"`
}

type ManifestSignature struct {
	Alg       string `json:"alg"`
	PublicKey string `json:"publicKey"`
	Signed    string `json:"signed"`
	Sig       string `json:"sig"`
}

func signedString(m *Manifest) string {
	return strings.Join([]string{"CLM/1", m.ArtID, strconv.FormatUint(uint64(m.Version), 10), basesStr(m.Bases), f3(m.Eps), f2(m.Width), f2(m.Height), m.KeyFP, strconv.Itoa(m.Count), m.MerkleRoot}, "|")
}

// BuildManifest crea y firma el manifiesto con una clave Ed25519 (semilla de 32 bytes).
func (a *Art) BuildManifest(mode string, kd []byte, seed []byte) Manifest {
	m := Manifest{Tool: "CipherLine · OpencriptG by Hashcod", Format: "CLM/1", ArtID: a.P.ArtID, Version: a.P.Version, Mode: mode, Model: Model, Bases: a.P.Bases, Eps: a.P.Eps,
		Width: a.P.W, Height: a.P.H, KeyFP: KeyFP(kd), Count: len(a.Strokes), MerkleRoot: hex.EncodeToString(a.Root[:]), Layers: map[string]int{}, Created: time.Now().UTC().Format(time.RFC3339)}
	for _, s := range a.Strokes {
		m.Layers[s.Layer]++
		m.Strokes = append(m.Strokes, ManifestStroke{ID: s.ID, Layer: s.Layer, Hash: s.Hash})
	}
	priv := ed25519.NewKeyFromSeed(seed)
	msg := signedString(&m)
	m.Signature = ManifestSignature{Alg: "Ed25519", PublicKey: hex.EncodeToString(priv.Public().(ed25519.PublicKey)), Signed: msg, Sig: hex.EncodeToString(ed25519.Sign(priv, []byte(msg)))}
	return m
}

// ── Verificación ──

type StrokeCheck struct {
	ID     string `json:"id"`
	Status string `json:"status"` // ok | alterado | ausente | sobrante | geometría
}

type VerifyResult struct {
	SignatureOK  bool          `json:"signatureOk"`
	RootOK       bool          `json:"rootOk"`
	RootSVG      string        `json:"rootSvg"`
	Strokes      int           `json:"strokes"`
	OK           int           `json:"ok"`
	Problems     []StrokeCheck `json:"problems"`
	Reproducible *bool         `json:"reproducible,omitempty"` // con el código: la geometría se regenera idéntica
	Regenerated  int           `json:"regenerated"`
	AuthorOK     *bool         `json:"authorOk,omitempty"`     // firma de autoría válida
	AuthorIsCode *bool         `json:"authorIsCode,omitempty"` // con el código: la clave de autor sale de ese código
	AuthorName   string        `json:"authorName,omitempty"`
}

var rePath = regexp.MustCompile(`<path\s+id="(CLS-\d+)"\s+d="([^"]*)"\s+stroke-width="[^"]*"\s+data-l="([^"]*)"\s+data-w="([^"]*)"\s+data-cp="([^"]*)"\s+data-h="([0-9a-f]{64})"`)

type svgStroke struct {
	s  Stroke
	cp string
}

func parseSVG(svg string) ([]svgStroke, map[string]string, error) {
	attrs := map[string]string{}
	if m := regexp.MustCompile(`<svg[^>]*>`).FindString(svg); m != "" {
		for _, kv := range regexp.MustCompile(`(data-[a-z-]+)="([^"]*)"`).FindAllStringSubmatch(m, -1) {
			attrs[kv[1]] = kv[2]
		}
	}
	var out []svgStroke
	for _, m := range rePath.FindAllStringSubmatch(svg, -1) {
		w, _ := strconv.ParseFloat(m[4], 64)
		var st Stroke
		st.ID, st.Path, st.Layer, st.W = m[1], m[2], unEsc(m[3]), w
		pts := strings.Fields(m[5])
		if len(pts) != 4 {
			continue
		}
		for k, p := range pts {
			xy := strings.Split(p, ",")
			if len(xy) != 2 {
				continue
			}
			st.CP[k].X, _ = strconv.ParseFloat(xy[0], 64)
			st.CP[k].Y, _ = strconv.ParseFloat(xy[1], 64)
		}
		d, _ := hex.DecodeString(m[6])
		copy(st.D[:], d)
		out = append(out, svgStroke{s: st, cp: m[5]})
	}
	if len(out) == 0 {
		return nil, nil, errors.New("el SVG no contiene trazos de CipherLine")
	}
	return out, attrs, nil
}

func unEsc(s string) string {
	return strings.NewReplacer("&lt;", "<", "&gt;", ">", "&amp;", "&", "&#34;", `"`, "&#39;", "'").Replace(s)
}

// Verify comprueba firma, raíz Merkle y cada trazo del SVG frente al manifiesto. Con kd (código) además
// regenera la geometría de cada trazo y comprueba que es idéntica.
func Verify(svg string, m Manifest, kd []byte) (VerifyResult, error) {
	var r VerifyResult
	pub, err := hex.DecodeString(m.Signature.PublicKey)
	sig, err2 := hex.DecodeString(m.Signature.Sig)
	r.SignatureOK = err == nil && err2 == nil && len(pub) == ed25519.PublicKeySize && m.Signature.Signed == signedString(&m) && ed25519.Verify(pub, []byte(m.Signature.Signed), sig)
	strokes, _, err := parseSVG(svg)
	if err != nil {
		return r, err
	}
	man := map[string]string{}
	for _, s := range m.Strokes {
		man[s.ID] = s.Hash
	}
	sort.Slice(strokes, func(i, j int) bool { return strokes[i].s.ID < strokes[j].s.ID })
	leaves := make([][32]byte, 0, len(strokes))
	seen := map[string]bool{}
	for _, st := range strokes {
		s := st.s
		h := LeafHash(s.Canonical())
		leaves = append(leaves, h)
		seen[s.ID] = true
		want, ok := man[s.ID]
		switch {
		case !ok:
			r.Problems = append(r.Problems, StrokeCheck{s.ID, "sobrante"})
		case want != hex.EncodeToString(h[:]):
			r.Problems = append(r.Problems, StrokeCheck{s.ID, "alterado"})
		default:
			r.OK++
		}
		if kd != nil {
			idx, _ := strconv.Atoi(strings.TrimPrefix(s.ID, "CLS-"))
			d := StrokeHMAC(kd, m.ArtID, m.Version, uint64(idx))
			v := VHat(d, m.Bases)
			pts, _ := Samples(s.CP, m.Eps, v, phases(d), m.Bases)
			if d != s.D || PathFromPoints(pts) != s.Path {
				r.Problems = append(r.Problems, StrokeCheck{s.ID, "geometría"})
			} else {
				r.Regenerated++
			}
		}
	}
	for _, s := range m.Strokes {
		if !seen[s.ID] {
			r.Problems = append(r.Problems, StrokeCheck{s.ID, "ausente"})
		}
	}
	r.Strokes = len(strokes)
	root := MerkleRoot(leaves)
	r.RootSVG = hex.EncodeToString(root[:])
	r.RootOK = r.RootSVG == m.MerkleRoot && len(strokes) == m.Count
	if kd != nil {
		ok := r.Regenerated == len(strokes) && KeyFP(kd) == m.KeyFP
		r.Reproducible = &ok
	}
	if m.Author != nil {
		apk, e1 := hex.DecodeString(m.Author.PublicKey)
		asig, e2 := hex.DecodeString(m.Author.Sig)
		ok := e1 == nil && e2 == nil && len(apk) == ed25519.PublicKeySize && m.Author.Signed == authorString(&m, m.Author) && ed25519.Verify(apk, []byte(m.Author.Signed), asig)
		r.AuthorOK, r.AuthorName = &ok, m.Author.Name
	}
	if len(r.Problems) > 200 {
		r.Problems = r.Problems[:200]
	}
	return r, nil
}
