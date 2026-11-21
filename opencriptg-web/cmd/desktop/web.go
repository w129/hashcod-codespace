package main

// Modo web: OpencriptG servido dentro de la plataforma Hashcod (admin), detrás de su proxy.
//   OCG_WEB_BASE   prefijo público, p. ej. /admin/opencriptg (el proxy lo quita antes de llegar aquí)
//   OCG_WEB_ORIGIN orígenes públicos permitidos para las peticiones (separados por comas)
// El proxy (Caddy) solo deja pasar a administradores autenticados; además sigue haciendo falta el code de acceso.
// En este modo no se abren carpetas del servidor: lo que se guarda llega al navegador como descarga.

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

var web struct {
	base    string
	origins []string
}

func webEnabled() bool { return web.base != "" }

func initWeb() {
	b := strings.TrimRight(strings.TrimSpace(os.Getenv("OCG_WEB_BASE")), "/")
	if b != "" && !strings.HasPrefix(b, "/") {
		b = "/" + b
	}
	web.base = b
	for _, o := range strings.Split(os.Getenv("OCG_WEB_ORIGIN"), ",") {
		if o = strings.TrimRight(strings.TrimSpace(o), "/"); o != "" {
			web.origins = append(web.origins, o)
		}
	}
}

func webOriginOK(o string) bool {
	for _, x := range web.origins {
		if o == x {
			return true
		}
	}
	return false
}

// webTicket crea un enlace de descarga de un solo archivo (10 minutos), con el prefijo público.
func webTicket(abs, name string) string {
	if name == "" {
		name = filepath.Base(abs)
	}
	b := make([]byte, 18)
	_, _ = rand.Read(b)
	id := hex.EncodeToString(b)
	ticketsMu.Lock()
	now := time.Now()
	for k, t := range tickets {
		if now.After(t.exp) {
			delete(tickets, k)
		}
	}
	tickets[id] = ticket{abs: abs, name: name, exp: now.Add(10 * time.Minute)}
	ticketsMu.Unlock()
	return web.base + "/api/download/" + id + "/" + url.PathEscape(name)
}

// webDecorate añade «__download» a las respuestas que dicen haber guardado un archivo en Descargas:
// en el navegador, la interfaz lo descarga en el equipo del usuario.
func webDecorate(v any) any {
	if !webEnabled() {
		return v
	}
	dl := downloadsDir()
	check := func(s string) string {
		if s == "" || !filepath.IsAbs(s) || dl == "" {
			return ""
		}
		rel, err := filepath.Rel(dl, filepath.Clean(s))
		if err != nil || strings.HasPrefix(rel, "..") {
			return ""
		}
		if st, err := os.Stat(s); err != nil || !st.Mode().IsRegular() {
			return ""
		}
		return webTicket(s, "")
	}
	switch m := v.(type) {
	case map[string]any:
		for _, k := range []string{"saved", "external", "target"} {
			if s, ok := m[k].(string); ok {
				if u := check(s); u != "" {
					m["__download"] = u
					return m
				}
			}
		}
	case map[string]string:
		for _, k := range []string{"saved", "external", "target"} {
			if u := check(m[k]); u != "" {
				out := map[string]any{"__download": u}
				for kk, vv := range m {
					out[kk] = vv
				}
				return out
			}
		}
	}
	return v
}

var reAbsAttr = regexp.MustCompile(`(src|href)="/([^/"][^"]*)"`)

// assetVersion: huella de index.html y de los scripts y estilos que carga. Va como ?v= en sus URLs para que el navegador los guarde
// en caché sin caducidad (immutable) y los vuelva a pedir solo cuando cambian (un despliegue nuevo cambia la huella).
var assetVersion string

func initAssetVersion(root fs.FS) {
	raw, err := fs.ReadFile(root, "index.html")
	if err != nil {
		return
	}
	h := sha256.New()
	h.Write(raw)
	for _, m := range reAbsAttr.FindAllStringSubmatch(string(raw), -1) {
		if b, err := fs.ReadFile(root, strings.SplitN(m[2], "?", 2)[0]); err == nil {
			h.Write(b)
		}
	}
	assetVersion = hex.EncodeToString(h.Sum(nil))[:12]
}

func webIndex(w http.ResponseWriter, raw []byte) {
	s := reAbsAttr.ReplaceAllStringFunc(string(raw), func(m string) string {
		p := reAbsAttr.FindStringSubmatch(m)
		u := web.base + "/" + p[2]
		if assetVersion != "" && !strings.Contains(p[2], "?") {
			u += "?v=" + assetVersion
		}
		return p[1] + `="` + u + `"`
	})
	s = strings.Replace(s, "<head>", `<head><meta name="ocg-base" content="`+web.base+`">`, 1)
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write([]byte(s))
}
