package main

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	"image/png"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	desktop "opencriptg.local/desktop"
	"opencriptg.local/desktop/internal/label"
	"opencriptg.local/desktop/internal/qr"
	"opencriptg.local/desktop/internal/sealed"
)

type lbReq struct {
	Action    string      `json:"action"`
	Label     label.Label `json:"label"`
	Format    string      `json:"format"`
	ExpMode   string      `json:"mode"`
	Ref       string      `json:"ref"`
	Image     string      `json:"image"` // data URL o Base64 (PNG/JPEG/GIF)
	Java      bool        `json:"java"`
	QRText    string      `json:"qrText"`
	AssetCode string      `json:"assetCode"`
}

type lbStore struct {
	V     int            `json:"v"`
	Items []label.Signed `json:"items"`
}

var lbMu sync.Mutex

const lbMax = 2000

func (a *api) lbSeed() ([]byte, error) {
	p := a.privatePath("label-ed25519.seed")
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

func (a *api) lbLocalFP() string {
	seed, err := a.lbSeed()
	if err != nil {
		return ""
	}
	return label.KeyFP(ed25519.NewKeyFromSeed(seed).Public().(ed25519.PublicKey))
}

func (a *api) lbLoad() (*lbStore, []byte, error) {
	k, err := a.dataKey()
	if err != nil {
		return nil, nil, err
	}
	st := &lbStore{V: 1}
	if _, err := sealed.Load(k, "labels", a.privatePath("labels.ocgs"), st); err != nil {
		return nil, nil, err
	}
	return st, k, nil
}

// lbPut guarda (o reemplaza por referencia) una etiqueta en el almacén cifrado.
func (a *api) lbPut(s label.Signed) error {
	lbMu.Lock()
	defer lbMu.Unlock()
	st, k, err := a.lbLoad()
	if err != nil {
		return err
	}
	out := st.Items[:0]
	for _, it := range st.Items {
		if it.Label.Ref != s.Label.Ref {
			out = append(out, it)
		}
	}
	st.Items = append(out, s)
	if a.db != nil {
		a.db.PutLabel(s.Label.Ref, s)
	}
	if len(st.Items) > lbMax {
		st.Items = st.Items[len(st.Items)-lbMax:]
	}
	return sealed.Save(k, "labels", a.privatePath("labels.ocgs"), st)
}

// lbPrepare completa referencia, fecha y hora, valida y firma.
func (a *api) lbPrepare(l label.Label) (*label.Signed, *label.Doc, error) {
	now := time.Now()
	if !strings.HasPrefix(l.Ref, "HC-") || len(l.Ref) != 19 {
		l.Ref = label.NewRef(now)
	}
	l.Date = now.Format("2006-01-02")
	if strings.TrimSpace(l.QRCaption) == "" {
		l.QRCaption = "Digital Asset"
	}
	l.Created = now.UTC().Format(time.RFC3339)
	l.Number = "HSC" // encabezado fijo de la etiqueta
	if err := l.Normalize(); err != nil {
		return nil, nil, err
	}
	seed, err := a.lbSeed()
	if err != nil {
		return nil, nil, err
	}
	s := label.Sign(l, seed)
	logo, _ := desktop.WebAssets.ReadFile("web/opencriptg-mark.png")
	d, err := label.Build(&s, logo)
	if err != nil {
		return nil, nil, err
	}
	return &s, d, nil
}

func decodeImage(s string) ([]byte, image.Image, error) {
	if i := strings.Index(s, ","); strings.HasPrefix(s, "data:") && i > 0 {
		s = s[i+1:]
	}
	raw, err := base64.StdEncoding.DecodeString(s)
	if err != nil {
		return nil, nil, errors.New("imagen no válida")
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(raw))
	if err != nil {
		return nil, nil, errors.New("formato de imagen no admitido (PNG, JPEG o GIF)")
	}
	if cfg.Width*cfg.Height > 24_000_000 {
		return nil, nil, errors.New("imagen demasiado grande")
	}
	img, _, err := image.Decode(bytes.NewReader(raw))
	if err != nil {
		return nil, nil, errors.New("no se pudo leer la imagen")
	}
	return raw, img, nil
}

// lbInterpret explica qué es un código leído.
func (a *api) lbInterpret(format, text string, store *lbStore) map[string]any {
	r := map[string]any{"format": format, "text": text}
	if format == "QR" && strings.HasPrefix(text, label.QRPrefix) {
		s, err := label.ParseQR(text)
		if err != nil {
			r["kind"], r["error"] = "label", err.Error()
			return r
		}
		r["kind"], r["signed"], r["valid"] = "label", s, s.Verify()
		r["local"] = s.KeyFP == a.lbLocalFP()
		if store != nil {
			for _, it := range store.Items {
				if it.Label.Ref == s.Label.Ref {
					r["known"] = true
				}
			}
		}
		return r
	}
	r["kind"] = "code"
	if store != nil {
		for i := len(store.Items) - 1; i >= 0; i-- {
			l := store.Items[i].Label
			role := ""
			switch text {
			case l.Tracking:
				role = "tracking"
			case l.PrivateKey:
				role = "privateKey"
			}
			if role != "" {
				r["role"], r["ref"], r["number"], r["date"] = role, l.Ref, l.Number, l.Date
				break
			}
		}
	}
	return r
}

func (a *api) labels(q lbReq) (map[string]any, int, error) {
	switch q.Action {
	case "preview", "save", "export":
		s, d, err := a.lbPrepare(q.Label)
		if err != nil {
			return nil, 400, err
		}
		res := map[string]any{"label": s.Label, "info": d.Info, "keyFingerprint": s.KeyFP}
		ref := s.Label.Ref
		switch q.Action {
		case "preview":
			res["svg"] = d.SVG()
		case "export":
			var data []byte
			name := ref
			switch q.Format {
			case "svg":
				data, name = []byte(d.SVG()), ref+".svg"
			case "pdf":
				data, name = d.PDF(), ref+".pdf"
			case "ocglabel":
				data, _ = json.MarshalIndent(s, "", "  ")
				name = ref + ".ocglabel"
			default:
				return nil, 400, errors.New("formato no válido (svg, pdf u ocglabel)")
			}
			target, cancelled, status, err := saveExternal(name, data, q.ExpMode)
			if err != nil {
				return nil, status, err
			}
			res["saved"], res["cancelled"] = target, cancelled
			if !cancelled {
				_ = a.lbPut(*s)
			}
		case "save":
			dir := "codes/labels/" + ref
			js, _ := json.MarshalIndent(s, "", "  ")
			files := map[string][]byte{dir + "/" + ref + ".svg": []byte(d.SVG()), dir + "/" + ref + ".pdf": d.PDF(), dir + "/" + ref + ".ocglabel": js}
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
			l := s.Label
			rec := strings.Join([]string{"# OpencriptG · Etiqueta de envío — " + ref,
				"# Archivos junto a este: .pdf (4 × 6 in), .svg y .ocglabel (firmado con Ed25519). El QR de la etiqueta contiene el .ocglabel.",
				"", "module.exports =", "  tool: \"Etiquetas\"", "  ref: " + coffeeStr(ref), "  date: " + coffeeStr(l.Date), "  number: " + coffeeStr(l.Number),
				"  tracking: { type: " + coffeeStr(l.TrackingType) + ", value: " + coffeeStr(l.Tracking) + " }",
				"  privateKey: { type: " + coffeeStr(l.KeyType) + ", value: " + coffeeStr(l.PrivateKey) + " }",
				"  signature: { alg: \"Ed25519\", publicKey: " + coffeeStr(s.PublicKey) + ", value: " + coffeeStr(s.Signature) + " }",
				"  created: " + coffeeStr(l.Created), ""}, "\n")
			rel := dir + "/" + ref + ".coffee"
			ext, err := a.core.SaveCode(rel, rec, true)
			if err != nil {
				return nil, 500, err
			}
			if err := a.lbPut(*s); err != nil {
				return nil, 500, err
			}
			_, _ = a.histAdd([]histEntry{
				{ID: newID(), TS: time.Now().UTC().Format(time.RFC3339), Tool: "Etiquetas", Type: l.TrackingType, Label: "Seguimiento · " + ref, Value: l.Tracking},
				{ID: newID(), TS: time.Now().UTC().Format(time.RFC3339), Tool: "Etiquetas", Type: l.KeyType, Label: "Private key · " + ref, Value: l.PrivateKey},
			})
			if q.AssetCode != "" && len(q.AssetCode) <= 64<<10 {
				_, _ = a.histAdd([]histEntry{{ID: newID(), TS: time.Now().UTC().Format(time.RFC3339), Tool: "Etiquetas", Type: l.AssetID, Label: "Code del activo · " + ref, Variant: l.City, Value: q.AssetCode,
					Meta: map[string]string{"standard": l.Route, "bits": l.Qty, "strength": l.Category, "score": l.Pcs, "gc": l.GW, "fingerprint": l.AssetFP}}})
			}
			res["saved"] = map[string]string{"path": dir + "/" + ref + ".pdf", "external": ext, "record": rel}
			res["svg"] = d.SVG() // la interfaz lo rasteriza y lo devuelve como PNG (acción "png")
		}
		return res, 200, nil
	case "scanpdf":
		// PDF subido: se rasteriza a 300 ppp y se escanea igual que una imagen
		b64 := q.Image
		if i := strings.Index(b64, ","); strings.HasPrefix(b64, "data:") && i > 0 {
			b64 = b64[i+1:]
		}
		pdf, err := base64.StdEncoding.DecodeString(b64)
		if err != nil {
			return nil, 400, errors.New("PDF no válido")
		}
		img, err := label.RasterizePDF(pdf, 300)
		if err != nil {
			return nil, 400, err
		}
		var buf bytes.Buffer
		if err := png.Encode(&buf, img); err != nil {
			return nil, 500, err
		}
		q.Action, q.Image = "scan", base64.StdEncoding.EncodeToString(buf.Bytes())
		res, st, err := a.labels(q)
		if err == nil {
			res["preview"] = "data:image/png;base64," + q.Image
			// vista previa fiel: la etiqueta reconstruida a partir del archivo firmado que lleva el QR
			if found, ok := res["found"].([]map[string]any); ok {
				for _, f := range found {
					if sg, ok := f["signed"].(*label.Signed); ok && f["valid"] == true {
						logo, _ := desktop.WebAssets.ReadFile("web/opencriptg-mark.png")
						if d, err := label.Build(sg, logo); err == nil {
							res["preview"] = "data:image/svg+xml;base64," + base64.StdEncoding.EncodeToString([]byte(d.SVG()))
						}
						break
					}
				}
			}
		}
		return res, st, err
	case "png":
		// PNG de la etiqueta recién guardada, rasterizado por la interfaz a 300 ppp
		ref := q.Ref
		if !strings.HasPrefix(ref, "HC-") || len(ref) != 19 || strings.ContainsAny(ref, `/\.`) {
			return nil, 400, errors.New("referencia no válida")
		}
		raw, img, err := decodeImage(q.Image)
		if err != nil {
			return nil, 400, err
		}
		if !bytes.HasPrefix(raw, []byte("\x89PNG\r\n\x1a\n")) || img.Bounds().Dx() < 400 {
			return nil, 400, errors.New("se esperaba un PNG de la etiqueta")
		}
		dir := "codes/labels/" + ref
		absDir, err := a.core.SafePath(dir)
		if err != nil {
			return nil, 400, err
		}
		if st, err := os.Stat(absDir); err != nil || !st.IsDir() {
			return nil, 404, errors.New("guarda la etiqueta antes de añadir su PNG")
		}
		rel := dir + "/" + ref + ".png"
		abs, err := a.core.SafePath(rel)
		if err != nil {
			return nil, 400, err
		}
		if err := os.WriteFile(abs, raw, 0600); err != nil {
			return nil, 500, err
		}
		return map[string]any{"path": rel, "width": img.Bounds().Dx(), "height": img.Bounds().Dy()}, 200, nil
	case "list":
		lbMu.Lock()
		st, _, err := a.lbLoad()
		lbMu.Unlock()
		if err != nil {
			return nil, 500, err
		}
		items := make([]map[string]any, 0, len(st.Items))
		for i := len(st.Items) - 1; i >= 0; i-- {
			l := st.Items[i].Label
			items = append(items, map[string]any{"ref": l.Ref, "date": l.Date, "created": l.Created, "number": l.Number, "toName": l.ToName, "city": l.City, "big4": label.Big4(l.PrivateKey)})
		}
		return map[string]any{"items": items}, 200, nil
	case "load":
		lbMu.Lock()
		st, _, err := a.lbLoad()
		lbMu.Unlock()
		if err != nil {
			return nil, 500, err
		}
		for _, it := range st.Items {
			if it.Label.Ref == q.Ref {
				return map[string]any{"signed": it, "valid": it.Verify()}, 200, nil
			}
		}
		return nil, 404, errors.New("etiqueta no encontrada")
	case "scan":
		raw, img, err := decodeImage(q.Image)
		if err != nil {
			return nil, 400, err
		}
		lbMu.Lock()
		st, _, _ := a.lbLoad()
		lbMu.Unlock()
		t0 := time.Now()
		w, h, g := qr.Gray(img)
		var found []map[string]any
		seen := map[string]bool{}
		add := func(format, text, engine string) {
			key := format + "|" + text
			if seen[key] {
				for _, f := range found {
					if f["format"] == format && f["text"] == text {
						f["engines"] = append(f["engines"].([]string), engine)
					}
				}
				return
			}
			seen[key] = true
			r := a.lbInterpret(format, text, st)
			r["engines"] = []string{engine}
			found = append(found, r)
		}
		if r, err := qr.DecodeGray(w, h, g); err == nil {
			add("QR", r.Text, "Go")
		}
		for _, f := range label.Scan128(w, h, g) {
			add("Code 128", f.Text, "Go")
		}
		res := map[string]any{"ms": time.Since(t0).Milliseconds(), "width": w, "height": h}
		if q.Java {
			j := a.java()
			jv := map[string]any{"available": j.Available, "version": j.Version}
			if j.Available {
				if zs, err := j.Scan(raw); err != nil {
					jv["error"] = err.Error()
				} else {
					for _, z := range zs {
						add(z.Format, z.Text, "ZXing")
					}
					jv["count"] = len(zs)
				}
			}
			res["java"] = jv
		}
		sort.SliceStable(found, func(i, j int) bool { return found[i]["format"] == "QR" && found[j]["format"] != "QR" })
		if found == nil {
			found = []map[string]any{}
		}
		res["found"] = found
		return res, 200, nil
	case "import":
		s, err := label.ParseQR(q.QRText)
		if err != nil {
			return nil, 400, err
		}
		if !s.Verify() {
			return nil, 400, errors.New("la firma de la etiqueta no es válida: no se sube")
		}
		ref := s.Label.Ref
		if !strings.HasPrefix(ref, "HC-") || len(ref) != 19 || strings.ContainsAny(ref, `/\.`) {
			return nil, 400, errors.New("referencia no válida")
		}
		js, _ := json.MarshalIndent(s, "", "  ")
		rel := "codes/labels/" + ref + "/" + ref + ".ocglabel"
		abs, err := a.core.SafePath(rel)
		if err != nil {
			return nil, 400, err
		}
		if err := os.MkdirAll(filepath.Dir(abs), 0700); err != nil {
			return nil, 500, err
		}
		if err := os.WriteFile(abs, js, 0600); err != nil {
			return nil, 500, err
		}
		if err := a.lbPut(*s); err != nil {
			return nil, 500, err
		}
		return map[string]any{"signed": s, "path": rel, "local": s.KeyFP == a.lbLocalFP()}, 200, nil
	}
	return nil, 400, errors.New("acción no válida")
}

func (a *api) registerLabels(mux *http.ServeMux) {
	mux.HandleFunc("/api/label", jsonHandler(a, 12<<20, a.labels))
	_ = hex.EncodeToString
}
