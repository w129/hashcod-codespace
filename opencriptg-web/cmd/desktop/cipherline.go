package main

// API de CipherLine (Cryptographic Vector Engraving Engine).

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	desktop "opencriptg.local/desktop"
	"opencriptg.local/desktop/internal/cipherline"
	"opencriptg.local/desktop/internal/eoc"
)

type clReq struct {
	Action   string                   `json:"action"` // generate | check | save | export | verify
	Mode     string                   `json:"mode"`   // scene | reference
	Scene    string                   `json:"scene"`
	Value    string                   `json:"value"`
	CodeID   string                   `json:"codeId"`
	Label    string                   `json:"label"`
	Variant  string                   `json:"variant"`
	ArtID    string                   `json:"artId"`
	Version  uint32                   `json:"version"`
	Bases    [3]float64               `json:"bases"`
	Eps      float64                  `json:"eps"`
	Detail   float64                  `json:"detail"`
	Angle    float64                  `json:"angle"` // grados
	Image    string                   `json:"image"` // Base64 (modo referencia)
	Format   string                   `json:"format"`
	ExpMode  string                   `json:"expMode"`
	SVG      string                   `json:"svg"`      // verify
	Manifest string                   `json:"manifest"` // verify
	UseCode  bool                     `json:"useCode"`
	Prompt   string                   `json:"prompt"`
	RefMode  string                   `json:"refMode"` // auto | linea | foto
	VTracer  bool                     `json:"vtracer"`
	Design   *cipherline.Design       `json:"design"` // modo diseño (VectorCraft)
	Edits    map[string][4][2]float64 `json:"edits"`
	Author   struct {
		Sign      bool   `json:"sign"`
		Name      string `json:"name"`
		Contact   string `json:"contact"`
		Statement string `json:"statement"`
	} `json:"author"`
	Focus string `json:"focus"`
}

var (
	reArtID  = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$`)
	clRust   *cipherline.RustEngine
	clRustMu sync.Mutex
	clRustOK bool
	clVT     *cipherline.VTracer
	clVTOK   bool
	clRegMu  sync.Mutex
)

func clVTracer() *cipherline.VTracer {
	clRustMu.Lock()
	defer clRustMu.Unlock()
	if !clVTOK {
		clVTOK = true
		if wasm, err := desktop.WebAssets.ReadFile("web/cipherline/vtracer_wasm.wasm"); err == nil {
			clVT, _ = cipherline.NewVTracer(wasm)
		}
	}
	return clVT
}

func clRustEngine() *cipherline.RustEngine {
	clRustMu.Lock()
	defer clRustMu.Unlock()
	if !clRustOK {
		clRustOK = true
		if wasm, err := desktop.WebAssets.ReadFile("web/cipherline/cipherline_rust.wasm"); err == nil {
			clRust, _ = cipherline.NewRustEngine(wasm)
		}
	}
	return clRust
}

// clSeed: clave de firma Ed25519 propia de CipherLine en este espacio de trabajo (nunca el código del usuario).
func (a *api) clSeed() ([]byte, error) {
	p := a.privatePath("cipherline-ed25519.seed")
	if b, err := os.ReadFile(p); err == nil && len(b) == 32 {
		return b, nil
	}
	s := make([]byte, 32)
	if _, err := rand.Read(s); err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Dir(p), 0700); err != nil {
		return nil, err
	}
	return s, os.WriteFile(p, s, 0600)
}

func (a *api) clBuild(q *clReq, info map[string]any) (*cipherline.Art, error) {
	if strings.TrimSpace(q.Value) == "" {
		return nil, errors.New("elige un código generado")
	}
	code, _, _ := eoc.Decode(q.Value)
	if len(code) < 16 {
		return nil, errors.New("el código necesita al menos 16 bytes (128 bits) para derivar la clave de dibujo")
	}
	kd := cipherline.DeriveKD(code)
	if q.Bases == [3]float64{} {
		q.Bases = [3]float64{2, 4, 16}
	}
	for _, b := range q.Bases {
		if b <= 0 || b > 64 || math.IsNaN(b) {
			return nil, errors.New("las bases deben estar entre 0 y 64")
		}
	}
	if q.Eps < 0 || q.Eps > 3 || math.IsNaN(q.Eps) {
		return nil, errors.New("ε debe estar entre 0 y 3 px")
	}
	if q.Version == 0 {
		q.Version = 1
	}
	if q.Scene == "" {
		q.Scene = "puente"
	}
	if q.ArtID == "" {
		suf := strings.ToUpper(q.Scene[:3])
		switch q.Mode {
		case "reference":
			suf = "REF"
		case "prompt":
			suf = "TXT"
		case "design":
			suf = "VEC"
		}
		q.ArtID = "CL-" + strings.ToUpper(cipherline.KeyFP(kd)[:6]) + "-" + suf
	}
	if !reArtID.MatchString(q.ArtID) {
		return nil, errors.New("ID de la obra: letras, dígitos, «.», «_» o «-» (máx. 48)")
	}
	art := &cipherline.Art{P: cipherline.Params{ArtID: q.ArtID, Version: q.Version, Bases: q.Bases, Eps: q.Eps, W: 600, H: 800}, KD: kd}
	switch q.Mode {
	case "reference":
		img, err := base64.StdEncoding.DecodeString(q.Image)
		if err != nil || len(img) == 0 {
			return nil, errors.New("elige una imagen de referencia")
		}
		g, H, err := cipherline.LoadGrid(img, 600, 900, 2)
		if err != nil {
			return nil, err
		}
		art.P.H = H
		kind := q.RefMode
		if kind != "linea" && kind != "foto" {
			kind = map[bool]string{true: "linea", false: "foto"}[g.IsLineArt()]
		}
		info["refKind"] = kind
		detail := math.Max(0.5, math.Min(2, q.Detail))
		if kind == "linea" {
			art.LineArt(g)
		} else {
			g1, _, _ := cipherline.LoadGrid(img, 600, 900, 1)
			art.Photo(g1, detail, q.Angle*math.Pi/180)
			if q.VTracer {
				if vt := clVTracer(); vt != nil {
					if svg, err := vt.Trace(g1, 8); err == nil {
						info["vtracer"] = art.AddVTracer(svg, g1.S, 0.7)
					} else {
						info["vtracerError"] = err.Error()
					}
				}
			}
		}
	case "design":
		if q.Design == nil {
			return nil, errors.New("crea un diseño antes de grabarlo")
		}
		h := q.Design.Height
		if h <= 0 || math.IsNaN(h) {
			h = 800
		}
		art.P.H = math.Max(120, math.Min(1400, h))
		if err := art.FromDesign(q.Design, q.Detail, q.Angle*math.Pi/180); err != nil {
			return nil, err
		}
		info["designPaths"] = len(q.Design.Paths)
	case "prompt":
		if strings.TrimSpace(q.Prompt) == "" {
			return nil, errors.New("escribe una descripción de la escena")
		}
		if len(q.Prompt) > 2000 {
			return nil, errors.New("la descripción es demasiado larga (máx. 2000 caracteres)")
		}
		plan := cipherline.ParsePrompt(q.Prompt)
		info["plan"] = plan
		if len(plan.Items) == 0 {
			return nil, errors.New("no reconocí ningún elemento: prueba con puente, pagoda, templo, pinos, rocas, lago, montañas…")
		}
		art.FromPlan(plan)
	default:
		switch q.Scene {
		case "puente", "templo", "lago":
		default:
			return nil, errors.New("escena no válida")
		}
		art.Scene(q.Scene)
	}
	if len(q.Edits) > 0 {
		if len(q.Edits) > 500 {
			return nil, errors.New("máximo 500 trazos editados")
		}
		info["edited"] = art.ApplyEdits(q.Edits)
	}
	art.Finalize()
	if len(art.Strokes) > 20000 {
		return nil, errors.New("la obra supera 20.000 trazos: reduce el detalle")
	}
	return art, nil
}

func (a *api) cipherline(q clReq) (map[string]any, int, error) {
	if q.Action == "registry" {
		return a.clRegistry()
	}
	if q.Action == "parse" {
		return map[string]any{"plan": cipherline.ParsePrompt(q.Prompt)}, 200, nil
	}
	if q.Action == "verify" {
		var m cipherline.Manifest
		if err := json.Unmarshal([]byte(q.Manifest), &m); err != nil || m.Format != "CLM/1" {
			return nil, 400, errors.New("el manifiesto no es un JSON de CipherLine (CLM/1)")
		}
		var kd []byte
		if q.UseCode && q.Value != "" {
			code, _, _ := eoc.Decode(q.Value)
			kd = cipherline.DeriveKD(code)
		}
		r, err := cipherline.Verify(q.SVG, m, kd)
		if err != nil {
			return nil, 400, err
		}
		if m.Author != nil && q.UseCode && q.Value != "" {
			code, _, _ := eoc.Decode(q.Value)
			pub := ed25519.NewKeyFromSeed(cipherline.AuthorSeed(code)).Public().(ed25519.PublicKey)
			same := hex.EncodeToString(pub) == m.Author.PublicKey
			r.AuthorIsCode = &same
		}
		return map[string]any{"verify": r, "manifest": map[string]any{"artId": m.ArtID, "version": m.Version, "count": m.Count, "merkleRoot": m.MerkleRoot, "publicKey": m.Signature.PublicKey, "created": m.Created, "mode": m.Mode}}, 200, nil
	}
	t0 := time.Now()
	info := map[string]any{}
	art, err := a.clBuild(&q, info)
	if err != nil {
		return nil, 400, err
	}
	seed, err := a.clSeed()
	if err != nil {
		return nil, 500, err
	}
	mode := q.Mode
	switch q.Mode {
	case "reference":
		mode = "reference:" + fmt.Sprint(info["refKind"])
	case "prompt":
		mode = "prompt"
	case "design":
		mode = "design:vectorcraft"
	default:
		mode = "scene:" + q.Scene
	}
	man := art.BuildManifest(mode, art.KD, seed)
	for id, cp := range q.Edits {
		man.Edits = append(man.Edits, cipherline.ManifestEdit{ID: id, CP: cp})
	}
	sort.Slice(man.Edits, func(i, j int) bool { return man.Edits[i].ID < man.Edits[j].ID })
	code, _, _ := eoc.Decode(q.Value)
	if q.Author.Sign {
		name := strings.TrimSpace(q.Author.Name)
		if name == "" || len(name) > 120 || len(q.Author.Contact) > 160 || len(q.Author.Statement) > 400 {
			return nil, 400, errors.New("autoría: escribe tu nombre (máx. 120) y, si quieres, contacto y declaración")
		}
		st := strings.TrimSpace(q.Author.Statement)
		if st == "" {
			st = "Obra original creada con CipherLine"
		}
		man.SignAuthor(code, name, strings.TrimSpace(q.Author.Contact), st)
	}
	res := map[string]any{"info": info, "author": man.Author, "artId": art.P.ArtID, "version": art.P.Version, "bases": art.P.Bases, "eps": art.P.Eps, "width": art.P.W, "height": art.P.H,
		"count": len(art.Strokes), "merkleRoot": man.MerkleRoot, "keyFp": man.KeyFP, "publicKey": man.Signature.PublicKey, "layers": man.Layers, "elapsedMs": time.Since(t0).Milliseconds()}
	if re := clRustEngine(); re != nil {
		res["rust"] = re.Check(art)
	} else {
		res["rust"] = map[string]any{"available": false}
	}
	switch q.Action {
	case "generate":
		strokes := make([]map[string]any, len(art.Strokes))
		for i, s := range art.Strokes {
			strokes[i] = map[string]any{"id": s.ID, "l": s.Layer, "w": s.W, "p": s.Path, "v": s.V, "phi": s.Phi, "len": math.Round(s.Len*100) / 100, "h": s.Hash, "d": hex.EncodeToString(s.D[:8]),
				"cp": [][2]float64{{s.CP[0].X, s.CP[0].Y}, {s.CP[1].X, s.CP[1].Y}, {s.CP[2].X, s.CP[2].Y}, {s.CP[3].X, s.CP[3].Y}}}
		}
		res["strokes"] = strokes
	case "check":
		py := eoc.DetectPython(filepath.Join(a.core.Root, ".ocg-runtime"))
		res["python"] = cipherline.VerifyPython(py, art)
	case "geometry":
		py := eoc.DetectPython(filepath.Join(a.core.Root, ".ocg-runtime"))
		focus := -1
		var fi int
		if _, err := fmt.Sscanf(q.Focus, "CLS-%05d", &fi); err == nil {
			focus = fi - 1
		}
		g, err := cipherline.Geometry(py, art, focus)
		if err != nil {
			return nil, 500, err
		}
		res["geometry"] = g
	case "export":
		var data []byte
		ext := q.Format
		switch q.Format {
		case "svg":
			data = []byte(art.SVG())
		case "pdf":
			data = art.PDF()
		case "json":
			data, _ = json.MarshalIndent(man, "", "  ")
		default:
			return nil, 400, errors.New("formato no válido (svg, pdf o json)")
		}
		name := art.P.ArtID + map[bool]string{true: ".manifest", false: ""}[ext == "json"] + "." + ext
		target, cancelled, status, err := saveExternal(name, data, q.ExpMode)
		if err != nil {
			return nil, status, err
		}
		res["saved"], res["cancelled"] = target, cancelled
	case "save":
		dir := "codes/cipherline/" + art.P.ArtID
		mj, _ := json.MarshalIndent(man, "", "  ")
		files := map[string][]byte{dir + "/" + art.P.ArtID + ".svg": []byte(art.SVG()), dir + "/" + art.P.ArtID + ".pdf": art.PDF(), dir + "/" + art.P.ArtID + ".manifest.json": mj}
		for rel, b := range files {
			abs, err := a.core.SafePath(rel)
			if err != nil {
				return nil, 400, err
			}
			if err := os.MkdirAll(filepath.Dir(abs), 0700); err != nil {
				return nil, 500, err
			}
			if err := os.WriteFile(abs, b, 0600); err != nil {
				return nil, 500, err
			}
		}
		rec := strings.Join([]string{"# OpencriptG · CipherLine — " + art.P.ArtID,
			"# Grabado vectorial con Cryptographic Stroke Geometry (" + cipherline.Model + "). Archivos junto a este: .svg, .pdf y .manifest.json.",
			"", "module.exports =", "  tool: \"CipherLine\"", "  artId: " + coffeeStr(art.P.ArtID), fmt.Sprintf("  version: %d", art.P.Version), "  mode: " + coffeeStr(mode),
			"  source:", "    id: " + coffeeStr(q.CodeID), "    variant: " + coffeeStr(q.Variant), "    name: " + coffeeStr(q.Label),
			fmt.Sprintf("  bases: [%v, %v, %v]", art.P.Bases[0], art.P.Bases[1], art.P.Bases[2]), fmt.Sprintf("  eps: %v", art.P.Eps),
			fmt.Sprintf("  strokes: %d", len(art.Strokes)), "  merkleRoot: " + coffeeStr(man.MerkleRoot), "  keyFingerprint: " + coffeeStr(man.KeyFP),
			"  signature: { alg: \"Ed25519\", publicKey: " + coffeeStr(man.Signature.PublicKey) + " }", "  created: " + coffeeStr(man.Created), ""}, "\n")
		rel := dir + "/" + art.P.ArtID + ".coffee"
		ext, err := a.core.SaveCode(rel, rec, true)
		if err != nil {
			return nil, 500, err
		}
		res["saved"] = map[string]string{"path": dir + "/" + art.P.ArtID + ".svg", "external": ext, "record": rel}
		if man.Author != nil {
			if e, err := a.clRegister(&man); err == nil {
				res["registry"] = e
			}
		}
	}
	return res, 200, nil
}

func (a *api) registerCipherLine(mux *http.ServeMux) {
	mux.HandleFunc("/api/cipherline", jsonHandler(a, 16<<20, a.cipherline))
}

// ── Registro de obras: cadena de hashes local (cada entrada enlaza con la anterior) ──

type clRegEntry struct {
	N       int    `json:"n"`
	ArtID   string `json:"artId"`
	Version uint32 `json:"version"`
	Root    string `json:"merkleRoot"`
	Author  string `json:"author"`
	PubKey  string `json:"authorKey"`
	Created string `json:"created"`
	Prev    string `json:"prev"`
	Hash    string `json:"hash"`
}

func clRegHash(e clRegEntry) string {
	h := sha256.Sum256([]byte(fmt.Sprintf("CLR/1|%d|%s|%d|%s|%s|%s|%s|%s", e.N, e.ArtID, e.Version, e.Root, e.Author, e.PubKey, e.Created, e.Prev)))
	return hex.EncodeToString(h[:])
}

func (a *api) clRegLoad() ([]clRegEntry, error) {
	var list []clRegEntry
	b, err := os.ReadFile(a.privatePath("cipherline-registry.json"))
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, err
	}
	return list, json.Unmarshal(b, &list)
}

func (a *api) clRegister(m *cipherline.Manifest) (clRegEntry, error) {
	clRegMu.Lock()
	defer clRegMu.Unlock()
	list, err := a.clRegLoad()
	if err != nil {
		return clRegEntry{}, err
	}
	prev := strings.Repeat("0", 64)
	if len(list) > 0 {
		prev = list[len(list)-1].Hash
	}
	e := clRegEntry{N: len(list) + 1, ArtID: m.ArtID, Version: m.Version, Root: m.MerkleRoot, Author: m.Author.Name, PubKey: m.Author.PublicKey, Created: m.Created, Prev: prev}
	e.Hash = clRegHash(e)
	list = append(list, e)
	b, _ := json.MarshalIndent(list, "", "  ")
	p := a.privatePath("cipherline-registry.json")
	if err := os.MkdirAll(filepath.Dir(p), 0700); err != nil {
		return e, err
	}
	return e, os.WriteFile(p, b, 0600)
}

func (a *api) clRegistry() (map[string]any, int, error) {
	clRegMu.Lock()
	defer clRegMu.Unlock()
	list, err := a.clRegLoad()
	if err != nil {
		return nil, 500, err
	}
	ok, prev := true, strings.Repeat("0", 64)
	for i, e := range list {
		if e.Prev != prev || clRegHash(e) != e.Hash || e.N != i+1 {
			ok = false
		}
		prev = e.Hash
	}
	if list == nil {
		list = []clRegEntry{}
	}
	return map[string]any{"entries": list, "chainOk": ok}, 200, nil
}
