package main

// Convertidor de archivos (arquitectura de Filee, KnifeLemon/Filee, MIT): subida directa del archivo,
// planificador de rutas entre formatos y motores integrados o externos opcionales. Todo en este equipo.

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"image"
	"image/png"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	xdraw "golang.org/x/image/draw"

	"opencriptg.local/desktop/internal/convert"
	"opencriptg.local/desktop/internal/engine"
)

const convMaxUpload = 2 << 30 // 2 GB

var (
	convReg     *convert.Registry
	convRegOnce sync.Once
	convSem     = make(chan struct{}, 2) // conversiones a la vez
)

func convRegistry() *convert.Registry {
	convRegOnce.Do(func() { convReg = convert.New() })
	return convReg
}

func (a *api) convDir() string { return filepath.Join(a.core.Root, ".ocg-convert") }

// convClean borra las subidas de hace más de 3 horas.
func (a *api) convClean() {
	ents, err := os.ReadDir(filepath.Join(a.convDir(), "in"))
	if err != nil {
		return
	}
	for _, e := range ents {
		if fi, err := e.Info(); err == nil && time.Since(fi.ModTime()) > 3*time.Hour {
			_ = os.RemoveAll(filepath.Join(a.convDir(), "in", e.Name()))
		}
	}
}

func convID() string { b := make([]byte, 12); _, _ = rand.Read(b); return hex.EncodeToString(b) }

var reConvID = func(s string) bool {
	if len(s) != 24 {
		return false
	}
	_, err := hex.DecodeString(s)
	return err == nil
}

func (a *api) convUpload(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" {
		http.Error(w, "method", 405)
		return
	}
	name := strings.TrimSpace(r.Header.Get("X-File-Name"))
	if n, err := urlDecode(name); err == nil {
		name = n
	}
	clean, err := engine.CleanFileName(filepath.Base(name))
	if err != nil || clean == "" {
		clean = "archivo"
	}
	a.convClean()
	id := convID()
	dir := filepath.Join(a.convDir(), "in", id)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		jsonOut(w, 500, map[string]string{"error": err.Error()})
		return
	}
	dst := filepath.Join(dir, clean)
	f, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0o600)
	if err != nil {
		jsonOut(w, 500, map[string]string{"error": err.Error()})
		return
	}
	n, err := io.Copy(f, io.LimitReader(r.Body, convMaxUpload+1))
	f.Close()
	if err != nil || n > convMaxUpload || n == 0 {
		_ = os.RemoveAll(dir)
		msg := "no se pudo recibir el archivo"
		if n > convMaxUpload {
			msg = "el archivo supera 2 GB"
		} else if n == 0 {
			msg = "el archivo está vacío"
		}
		jsonOut(w, 400, map[string]string{"error": msg})
		return
	}
	f2 := convert.Normalize(clean)
	jsonOut(w, 200, map[string]any{"id": id, "name": clean, "size": n, "format": f2, "kind": convert.Kind(f2)})
}

func urlDecode(s string) (string, error) {
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		if s[i] == '%' && i+2 < len(s) {
			v, err := hex.DecodeString(s[i+1 : i+3])
			if err != nil {
				return "", err
			}
			b.WriteByte(v[0])
			i += 2
			continue
		}
		b.WriteByte(s[i])
	}
	return b.String(), nil
}

type convReq struct {
	Action  string `json:"action"`
	ID      string `json:"id"`
	Name    string `json:"name"`
	Target  string `json:"target"`
	Quality int    `json:"quality"`
	MaxSide int    `json:"maxSide"`
}

func (a *api) convInput(id string) (string, string, error) {
	if !reConvID(id) {
		return "", "", errors.New("archivo no válido")
	}
	dir := filepath.Join(a.convDir(), "in", id)
	ents, err := os.ReadDir(dir)
	if err != nil {
		return "", "", errors.New("el archivo subido ya no está; vuelve a añadirlo")
	}
	for _, e := range ents {
		if !e.IsDir() {
			return filepath.Join(dir, e.Name()), e.Name(), nil
		}
	}
	return "", "", errors.New("el archivo subido ya no está; vuelve a añadirlo")
}

func stepsJSON(s []convert.Step) []map[string]string {
	out := []map[string]string{}
	for _, x := range s {
		out = append(out, map[string]string{"from": x.From, "to": x.To, "engine": x.Engine, "engineName": x.Name})
	}
	return out
}

func (a *api) convertAPI(q convReq) (map[string]any, int, error) {
	reg := convRegistry()
	switch q.Action {
	case "engines":
		reg.Refresh()
		var out []convert.EngineStatus
		for _, e := range reg.Engines {
			out = append(out, e.Status())
		}
		return map[string]any{"engines": out}, 200, nil
	case "targets":
		from := convert.Normalize(q.Name)
		reach, miss := reg.AllTargets(from)
		groups := map[string][]map[string]any{}
		for t, st := range reach {
			k := convert.Kind(t)
			groups[k] = append(groups[k], map[string]any{"format": t, "steps": stepsJSON(st), "ok": true})
		}
		for t, eng := range miss {
			k := convert.Kind(t)
			groups[k] = append(groups[k], map[string]any{"format": t, "ok": false, "needs": eng})
		}
		var gs []map[string]any
		for k, items := range groups {
			sort.Slice(items, func(i, j int) bool { return items[i]["format"].(string) < items[j]["format"].(string) })
			gs = append(gs, map[string]any{"kind": k, "name": convert.KindName[k], "items": items})
		}
		order := []string{"image", "vector", "document", "text", "sheet", "slides", "data", "ebook", "audio", "video", "archive", "other"}
		rank := map[string]int{}
		for i, k := range order {
			rank[k] = i
		}
		sort.Slice(gs, func(i, j int) bool { return rank[gs[i]["kind"].(string)] < rank[gs[j]["kind"].(string)] })
		return map[string]any{"from": from, "kind": convert.Kind(from), "groups": gs}, 200, nil
	case "convert":
		in, name, err := a.convInput(q.ID)
		if err != nil {
			return nil, 404, err
		}
		select {
		case convSem <- struct{}{}:
		case <-time.After(2 * time.Minute):
			return nil, 503, errors.New("hay demasiadas conversiones en curso; inténtalo en un momento")
		}
		defer func() { <-convSem }()
		work, err := os.MkdirTemp(a.convDir(), "job-")
		if err != nil {
			return nil, 500, err
		}
		defer os.RemoveAll(work)
		t0 := time.Now()
		ctx, cancel := context.WithTimeout(context.Background(), 70*time.Minute)
		defer cancel()
		res, steps, err := reg.Convert(ctx, in, name, q.Target, convert.Options{Quality: q.Quality, MaxSide: q.MaxSide}, work)
		if err != nil {
			return map[string]any{}, 422, err
		}
		target := convert.Normalize(q.Target)
		ext := "." + target
		if target == "tgz" {
			ext = ".tar.gz"
		}
		base := strings.TrimSuffix(name, filepath.Ext(name))
		if strings.HasSuffix(strings.ToLower(base), ".tar") {
			base = base[:len(base)-4]
		}
		outDir, err := a.core.SafePath("codes/convertidos")
		if err != nil {
			return nil, 500, err
		}
		if err := os.MkdirAll(outDir, 0o700); err != nil {
			return nil, 500, err
		}
		dst := engine.UniquePath(outDir, base+ext)
		if err := os.Rename(res, dst); err != nil {
			b, err2 := os.ReadFile(res)
			if err2 != nil {
				return nil, 500, err
			}
			if err := os.WriteFile(dst, b, 0o600); err != nil {
				return nil, 500, err
			}
		}
		st, _ := os.Stat(dst)
		rel := "codes/convertidos/" + filepath.Base(dst)
		out := map[string]any{"saved": map[string]string{"path": rel}, "name": filepath.Base(dst), "size": st.Size(), "format": target,
			"kind": convert.Kind(target), "steps": stepsJSON(steps), "ms": time.Since(t0).Milliseconds()}
		if p := convPreview(dst, target); p != "" {
			out["preview"] = p
		} else if t := convText(dst, target); t != "" {
			out["text"] = t
		}
		return out, 200, nil
	case "delete":
		if reConvID(q.ID) {
			_ = os.RemoveAll(filepath.Join(a.convDir(), "in", q.ID))
		}
		return map[string]any{"deleted": q.ID}, 200, nil
	}
	return nil, 400, errors.New("acción no válida")
}

// convPreview devuelve una miniatura PNG (data URL) de una imagen convertida.
func convPreview(p, f string) string {
	switch f {
	case "png", "jpg", "gif", "bmp", "tiff", "webp":
	default:
		return ""
	}
	fh, err := os.Open(p)
	if err != nil {
		return ""
	}
	defer fh.Close()
	img, _, err := image.Decode(io.LimitReader(fh, 64<<20))
	if err != nil {
		return ""
	}
	b := img.Bounds()
	s := 320.0 / float64(max(b.Dx(), b.Dy()))
	if s < 1 {
		dst := image.NewRGBA(image.Rect(0, 0, max(1, int(float64(b.Dx())*s)), max(1, int(float64(b.Dy())*s))))
		xdraw.ApproxBiLinear.Scale(dst, dst.Bounds(), img, b, xdraw.Over, nil)
		img = dst
	}
	var buf bytes.Buffer
	if png.Encode(&buf, img) != nil {
		return ""
	}
	return "data:image/png;base64," + base64.StdEncoding.EncodeToString(buf.Bytes())
}

// convText devuelve el principio de un resultado de texto, para la vista previa.
func convText(p, f string) string {
	switch f {
	case "md", "html", "txt", "json", "yaml", "toml", "xml", "csv", "tsv", "rst", "tex", "org", "adoc":
	default:
		return ""
	}
	fh, err := os.Open(p)
	if err != nil {
		return ""
	}
	defer fh.Close()
	b, _ := io.ReadAll(io.LimitReader(fh, 4000))
	return strings.ToValidUTF8(string(bytes.TrimPrefix(b, []byte("\xEF\xBB\xBF"))), "")
}

func (a *api) registerConvert(mux *http.ServeMux) {
	mux.HandleFunc("/api/convert/upload", a.tokenGuard(a.convUpload))
	mux.HandleFunc("/api/convert", jsonHandler(a, 1<<20, a.convertAPI))
}
