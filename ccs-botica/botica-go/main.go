package main

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"flag"
	"fmt"
	"io"
	"log"
	"math/big"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

type Server struct {
	db            *BoticaDB
	rust          *RustCore
	sec           *SecurityManager
	term          *TerminalManager
	rootDir       string
	distDir       string
	mcsiDir       string
	mcsiEmbedHTML []byte
	exportsDir    string
	basePath      string
	publicMode    bool
	startedAt     time.Time
	tlsEnabled    bool
	socketFam     string
	shutdownFn    func()
	backupCmd     string
	syncMu        sync.Mutex
	syncTimer     *time.Timer
}

func (s *Server) scheduleCloudSync() {
	if s.backupCmd == "" {
		return
	}
	s.syncMu.Lock()
	defer s.syncMu.Unlock()
	if s.syncTimer != nil {
		s.syncTimer.Reset(2 * time.Second)
		return
	}
	s.syncTimer = time.AfterFunc(2*time.Second, func() {
		cmd := exec.Command("sh", "-c", s.backupCmd)
		if out, err := cmd.CombinedOutput(); err != nil {
			log.Printf("[Botica CloudSync] aviso: %v (%s)", err, strings.TrimSpace(string(out)))
		}
	})
}

func (s *Server) setSecurityHeaders(w http.ResponseWriter) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("X-Frame-Options", "SAMEORIGIN")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("Permissions-Policy", "geolocation=(), microphone=(), camera=(), interest-cohort=(), browsing-topics=()")
	w.Header().Set(
		"Content-Security-Policy",
		"default-src 'self'; base-uri 'self'; frame-ancestors 'self'; object-src 'none'; "+
			"script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; "+
			"img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' blob:; worker-src 'self' blob:; frame-src 'self' blob:",
	)
	w.Header().Set("X-Telemetry-Cleaner", "zero-beacons; offline-self-contained; rust+go")
	if s.tlsEnabled {
		w.Header().Set("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
	}
}

func (s *Server) sendJSON(w http.ResponseWriter, code int, data any) {
	raw, err := json.Marshal(data)
	if err != nil {
		raw = []byte(`{"ok":false,"error":"json marshal error"}`)
		code = 500
	}
	s.setSecurityHeaders(w)
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Content-Length", strconv.Itoa(len(raw)))
	w.WriteHeader(code)
	_, _ = w.Write(raw)
}

func readJSONBody(r *http.Request) map[string]any {
	raw, _ := io.ReadAll(io.LimitReader(r.Body, 16<<20))
	var m map[string]any
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &m)
	}
	if m == nil {
		m = map[string]any{}
	}
	return m
}

func (s *Server) requireUnlockedGET(w http.ResponseWriter, r *http.Request) bool {
	if s.sec.GetActiveSession(r) == nil {
		s.sendJSON(w, 423, map[string]any{"ok": false, "locked": true, "error": "Bóveda bloqueada. Desbloquea con tu clave Dilithium-5."})
		return false
	}
	return true
}

func (s *Server) requireUnlockedMutation(w http.ResponseWriter, r *http.Request) bool {
	ok, code, msg := s.sec.CheckOriginAndCSRF(r, true)
	if !ok {
		s.sendJSON(w, code, map[string]any{"ok": false, "locked": code == 423, "error": msg})
		return false
	}
	return true
}

func canonicalPublicBase(configured string) string {
	if configured != "" {
		return configured
	}
	return "/CRSM"
}

func stripPublicBase(path, configured string) string {
	for _, pref := range []string{configured, "/CRSM", "/crsm"} {
		if pref == "" {
			continue
		}
		if path == pref {
			return "/"
		}
		if strings.HasPrefix(path, pref+"/") {
			return strings.TrimPrefix(path, pref)
		}
	}
	return path
}

func legacyCCSTarget(path, configured string) (string, bool) {
	base := canonicalPublicBase(configured)
	for _, old := range []string{"/CCS", "/ccs"} {
		if path == old {
			return base + "/", true
		}
		if strings.HasPrefix(path, old+"/") {
			return base + strings.TrimPrefix(path, old), true
		}
	}
	return "", false
}

func (s *Server) stripBasePath(path string) string {
	return stripPublicBase(path, s.basePath)
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	origPath := r.URL.Path
	if target, ok := legacyCCSTarget(origPath, s.basePath); ok {
		if r.URL.RawQuery != "" {
			target += "?" + r.URL.RawQuery
		}
		http.Redirect(w, r, target, http.StatusPermanentRedirect)
		return
	}
	if origPath == "/CRSM" || origPath == "/crsm" || (s.basePath != "" && origPath == s.basePath) {
		http.Redirect(w, r, origPath+"/", http.StatusTemporaryRedirect)
		return
	}
	path := s.stripBasePath(origPath)
	if path != origPath {
		r2 := r.Clone(r.Context())
		u2 := *r.URL
		u2.Path = path
		r2.URL = &u2
		r = r2
	}

	if strings.HasPrefix(path, "/api/") {
		s.handleAPI(w, r)
		return
	}
	if strings.HasPrefix(path, "/assets/") {
		s.serveStaticSubdir(w, r, s.distDir, strings.TrimPrefix(path, "/"))
		return
	}
	if strings.HasPrefix(path, "/components/") {
		s.serveStaticSubdir(w, r, s.mcsiDir, strings.TrimPrefix(path, "/"))
		return
	}
	if path == "/favicon.svg" || path == "/favicon.ico" {
		s.setSecurityHeaders(w)
		w.Header().Set("Content-Type", "image/svg+xml; charset=utf-8")
		_, _ = w.Write([]byte(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#09090b"/><path fill="#ffffff" d="M15.44 4.21a4.8 4.8 0 0 0-3.42 1.42L6.63 11a4.84 4.84 0 0 0 6.84 6.84l5.39-5.39a4.84 4.84 0 0 0-3.42-8.24z"/></svg>`))
		return
	}
	if path == "/skills-editor" {
		s.setSecurityHeaders(w)
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write(s.mcsiEmbedHTML)
		return
	}

	// SPA index.html para /, /ipv6/*, /botica
	idxPath := filepath.Join(s.distDir, "index.html")
	raw, err := os.ReadFile(idxPath)
	if err != nil {
		s.sendJSON(w, 500, map[string]any{"ok": false, "error": "No se encontró ipv6-web/dist/index.html"})
		return
	}
	htmlStr := string(raw)
	if !strings.Contains(htmlStr, "<base ") {
		baseHref := "/"
		if s.basePath != "" {
			baseHref = s.basePath + "/"
		}
		htmlStr = strings.Replace(htmlStr, "<head>", `<head><base href="`+baseHref+`" />`, 1)
	}
	s.setSecurityHeaders(w)
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_, _ = w.Write([]byte(htmlStr))
}

func (s *Server) serveStaticSubdir(w http.ResponseWriter, r *http.Request, baseDir, rel string) {
	if strings.Contains(rel, "..") || strings.ContainsRune(rel, 0) {
		http.NotFound(w, r)
		return
	}
	full := filepath.Join(baseDir, filepath.FromSlash(rel))
	absBase, _ := filepath.Abs(baseDir)
	absFull, _ := filepath.Abs(full)
	if !strings.HasPrefix(strings.ToLower(absFull), strings.ToLower(absBase)) {
		http.NotFound(w, r)
		return
	}
	s.setSecurityHeaders(w)
	http.ServeFile(w, r, absFull)
}

func (s *Server) handleAPI(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Path
	q := r.URL.Query()
	if r.Method != http.MethodGet && r.Method != http.MethodHead && !strings.HasPrefix(path, "/api/auth/") {
		defer s.scheduleCloudSync()
	}

	switch {
	case path == "/api/auth/status" && r.Method == http.MethodGet:
		s.sendJSON(w, 200, s.sec.StatusWithAutoStart(w, r))
		return

	case path == "/api/health" && r.Method == http.MethodGet:
		st := s.sec.Status(r)
		locked, _ := st["locked"].(bool)
		cnt := 0
		if !locked {
			cnt = s.db.CountCapsules()
		}
		s.sendJSON(w, 200, map[string]any{
			"ok":             true,
			"service":        "ccs-botica-rust-go",
			"pid":            os.Getpid(),
			"uptime_s":       int(time.Since(s.startedAt).Seconds()),
			"capsules_count": cnt,
			"socket_family":  s.socketFam,
			"tls_enabled":    s.tlsEnabled,
			"locked":         locked,
			"configured":     st["configured"],
		})
		return

	case path == "/api/auth/setup" && r.Method == http.MethodPost:
		if ok, code, msg := s.sec.CheckOriginAndCSRF(r, false); !ok {
			s.sendJSON(w, code, map[string]any{"ok": false, "error": msg})
			return
		}
		body := readJSONBody(r)
		code, resp := s.sec.Setup(w, r, intField(body, "auto_lock_minutes", 15))
		s.sendJSON(w, code, resp)
		return

	case path == "/api/auth/unlock" && r.Method == http.MethodPost:
		if ok, code, msg := s.sec.CheckOriginAndCSRF(r, false); !ok {
			s.sendJSON(w, code, map[string]any{"ok": false, "error": msg})
			return
		}
		body := readJSONBody(r)
		rawKey := strField(body, "dilithium_key")
		if rawKey == "" {
			rawKey = strField(body, "passphrase")
		}
		code, resp := s.sec.UnlockAndRotate(w, r, rawKey)
		s.sendJSON(w, code, resp)
		return

	case path == "/api/auth/lock" && r.Method == http.MethodPost:
		if ok, code, msg := s.sec.CheckOriginAndCSRF(r, false); !ok {
			s.sendJSON(w, code, map[string]any{"ok": false, "error": msg})
			return
		}
		body := readJSONBody(r)
		lockAll, _ := body["lock_all"].(bool)
		s.sec.Lock(w, r, lockAll)
		s.sendJSON(w, 200, map[string]any{"ok": true, "locked": true})
		return

	case path == "/api/auth/audit" && r.Method == http.MethodGet:
		if !s.requireUnlockedGET(w, r) {
			return
		}
		s.sendJSON(w, 200, map[string]any{"ok": true, "events": s.db.GetAuditEvents(50)})
		return

	case path == "/api/auth/settings" && r.Method == http.MethodPost:
		if !s.requireUnlockedMutation(w, r) {
			return
		}
		body := readJSONBody(r)
		rotateNow, _ := body["rotate_now"].(bool)
		code, resp := s.sec.UpdateSettings(r, intField(body, "auto_lock_minutes", 0), rotateNow)
		s.sendJSON(w, code, resp)
		return

	case path == "/api/capsules" && r.Method == http.MethodGet:
		if !s.requireUnlockedGET(w, r) {
			return
		}
		lim, _ := strconv.Atoi(q.Get("limit"))
		off, _ := strconv.Atoi(q.Get("offset"))
		total, items, facets, err := s.db.ListCapsules(q.Get("q"), q.Get("repo"), q.Get("author"), q.Get("eer_type"), q.Get("status"), q.Get("tag"), lim, off)
		if err != nil {
			s.sendJSON(w, 500, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		s.sendJSON(w, 200, map[string]any{"ok": true, "total": total, "items": items, "facets": facets})
		return

	case path == "/api/search" && r.Method == http.MethodGet:
		if !s.requireUnlockedGET(w, r) {
			return
		}
		lim, _ := strconv.Atoi(q.Get("limit"))
		items, err := s.db.SearchCapsules(q.Get("q"), lim)
		if err != nil {
			s.sendJSON(w, 500, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		s.sendJSON(w, 200, map[string]any{"ok": true, "query": q.Get("q"), "total": len(items), "items": items})
		return

	case path == "/api/capsules/import" && r.Method == http.MethodPost:
		if !s.requireUnlockedMutation(w, r) {
			return
		}
		body := readJSONBody(r)
		fname := strField(body, "filename")
		if fname == "" {
			fname = "capsule.yaml"
		}
		var raw []byte
		if b64 := strField(body, "content_b64"); b64 != "" {
			var err error
			raw, err = base64.StdEncoding.DecodeString(b64)
			if err != nil {
				s.sendJSON(w, 400, map[string]any{"ok": false, "error": "Base64 inválido."})
				return
			}
		} else {
			raw = []byte(strField(body, "content"))
		}
		imported, err := importBytesIntoDB(s.db, s.rust, fname, raw)
		if err != nil {
			s.sendJSON(w, 400, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		s.sendJSON(w, 200, map[string]any{"ok": true, "imported": len(imported), "items": imported})
		return

	case path == "/api/capsules/scan-exports" && r.Method == http.MethodPost:
		if !s.requireUnlockedMutation(w, r) {
			return
		}
		body := readJSONBody(r)
		dir := strField(body, "directory")
		if dir == "" {
			dir = s.exportsDir
		}
		res := scanDirectoryIntoDB(s.db, s.rust, dir)
		code := 200
		if ok, _ := res["ok"].(bool); !ok {
			code = 404
		}
		s.sendJSON(w, code, res)
		return

	case path == "/api/csharp/validate" && r.Method == http.MethodPost:
		if !s.requireUnlockedMutation(w, r) {
			return
		}
		body := readJSONBody(r)
		res := validateCSharpCode(strField(body, "code"))
		s.sendJSON(w, 200, res)
		return

	case path == "/api/verify-file" && r.Method == http.MethodPost:
		if !s.requireUnlockedMutation(w, r) {
			return
		}
		body := readJSONBody(r)
		capObj, err := parseYAMLCapsule(s.rust, strField(body, "content"), strField(body, "filename"))
		if err != nil {
			s.sendJSON(w, 400, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		ver := verifyCapsuleIntegrity(s.rust, capObj)
		s.sendJSON(w, 200, map[string]any{
			"ok":           true,
			"meta":         map[string]any{"repo": capObj.Repo, "hash": capObj.Hash, "ipv6": capObj.IPv6, "subject": capObj.Subject},
			"verification": ver,
		})
		return

	case strings.HasPrefix(path, "/api/capsules/"):
		rest := strings.Trim(strings.TrimPrefix(path, "/api/capsules/"), "/")
		parts := strings.Split(rest, "/")
		capKey, _ := url.PathUnescape(parts[0])
		sub := ""
		if len(parts) > 1 {
			sub = parts[1]
		}

		if r.Method == http.MethodPatch && sub == "" {
			if !s.requireUnlockedMutation(w, r) {
				return
			}
			body := readJSONBody(r)
			upd, err := s.db.UpdateCapsule(capKey, body)
			if err != nil {
				s.sendJSON(w, 500, map[string]any{"ok": false, "error": err.Error()})
				return
			}
			if upd == nil {
				s.sendJSON(w, 404, map[string]any{"ok": false, "error": "Cápsula no encontrada."})
				return
			}
			upd.Diff, _ = s.rust.ParseDiff(upd.RawCode)
			upd.Integrity = verifyCapsuleIntegrity(s.rust, upd)
			s.sendJSON(w, 200, map[string]any{"ok": true, "capsule": upd})
			return
		}

		if r.Method == http.MethodDelete && sub == "" {
			if !s.requireUnlockedMutation(w, r) {
				return
			}
			ok := s.db.DeleteCapsule(capKey)
			code := 200
			if !ok {
				code = 404
			}
			s.sendJSON(w, code, map[string]any{"ok": ok})
			return
		}

		if r.Method == http.MethodPost && sub == "regenerate-csharp" {
			if !s.requireUnlockedMutation(w, r) {
				return
			}
			capObj, err := s.db.GetCapsule(capKey, true)
			if err != nil || capObj == nil {
				s.sendJSON(w, 404, map[string]any{"ok": false, "error": "Cápsula no encontrada."})
				return
			}
			newCS := buildTypedCSharpCapsule(s.rust, *capObj)
			upd, err := s.db.UpdateCapsule(capObj.IPv6, map[string]any{"csharp": newCS})
			if err != nil || upd == nil {
				s.sendJSON(w, 500, map[string]any{"ok": false, "error": "No se pudo regenerar C#."})
				return
			}
			upd.Diff, _ = s.rust.ParseDiff(upd.RawCode)
			upd.Integrity = verifyCapsuleIntegrity(s.rust, upd)
			s.sendJSON(w, 200, map[string]any{"ok": true, "capsule": upd})
			return
		}

		if r.Method == http.MethodGet {
			if !s.requireUnlockedGET(w, r) {
				return
			}
			capObj, err := s.db.GetCapsule(capKey, true)
			if err != nil || capObj == nil {
				s.sendJSON(w, 404, map[string]any{"ok": false, "error": "Cápsula no encontrada."})
				return
			}
			// Si todavía tenía el formato C# básico antiguo, mejora al formato tipado con FileChange[]
			if strings.TrimSpace(capObj.CSharp) == "" || !strings.Contains(capObj.CSharp, "GitStatusSnapshot") {
				capObj.CSharp = buildTypedCSharpCapsule(s.rust, *capObj)
			}
			switch sub {
			case "":
				capObj.Diff, _ = s.rust.ParseDiff(capObj.RawCode)
				capObj.Integrity = verifyCapsuleIntegrity(s.rust, capObj)
				s.sendJSON(w, 200, map[string]any{"ok": true, "capsule": capObj})
			case "diff":
				diffObj, _ := s.rust.ParseDiff(capObj.RawCode)
				s.sendJSON(w, 200, map[string]any{"ok": true, "diff": diffObj})
			case "patch":
				patchTxt, _ := s.rust.ExtractPatch(capObj.RawCode)
				s.setSecurityHeaders(w)
				w.Header().Set("Content-Type", "text/x-diff; charset=utf-8")
				_, _ = w.Write([]byte(patchTxt))
			case "verify":
				ver := verifyCapsuleIntegrity(s.rust, capObj)
				if okV, _ := ver["ok"].(bool); okV && !capObj.Verified {
					_, _ = s.db.UpdateCapsule(capObj.IPv6, map[string]any{"verified": true})
				}
				s.sendJSON(w, 200, map[string]any{"ok": true, "verification": ver})
			case "qr.svg":
				scheme := "https"
				if !isRequestHTTPS(r, s.tlsEnabled) {
					scheme = "http"
				}
				host := strings.TrimSpace(r.Header.Get("X-Forwarded-Host"))
				if host == "" {
					host = r.Host
				}
				target := q.Get("url")
				if target == "" {
					target = fmt.Sprintf("%s://%s%s/ipv6/%s", scheme, host, s.basePath, capObj.IPv6)
				}
				svg := generateQRSVG(target)
				s.setSecurityHeaders(w)
				w.Header().Set("Content-Type", "image/svg+xml; charset=utf-8")
				_, _ = w.Write(svg)
			case "commit.coffee":
				s.setSecurityHeaders(w)
				w.Header().Set("Content-Type", "text/plain; charset=utf-8")
				_, _ = w.Write([]byte(capObj.Coffeescript))
			case "commit.cs":
				s.setSecurityHeaders(w)
				w.Header().Set("Content-Type", "text/plain; charset=utf-8")
				_, _ = w.Write([]byte(capObj.CSharp))
			case "commit.yaml":
				s.setSecurityHeaders(w)
				w.Header().Set("Content-Type", "text/yaml; charset=utf-8")
				_, _ = w.Write([]byte(capObj.YAML))
			default:
				s.sendJSON(w, 404, map[string]any{"ok": false, "error": "Subruta no encontrada."})
			}
			return
		}

	case path == "/api/formulas" && r.Method == http.MethodGet:
		if !s.requireUnlockedGET(w, r) {
			return
		}
		items, _ := s.db.ListFormulas()
		s.sendJSON(w, 200, map[string]any{"ok": true, "items": items})
		return

	case path == "/api/formulas" && r.Method == http.MethodPost:
		if !s.requireUnlockedMutation(w, r) {
			return
		}
		body := readJSONBody(r)
		var ids []string
		if rawIDs, ok := body["capsule_ids"].([]any); ok {
			for _, x := range rawIDs {
				if sv := strings.TrimSpace(fmt.Sprintf("%v", x)); sv != "" {
					ids = append(ids, sv)
				}
			}
		}
		saved, err := s.db.SaveFormula(Formula{
			ID:          strField(body, "id"),
			Name:        strField(body, "name"),
			Description: strField(body, "description"),
			CapsuleIDs:  ids,
			McsiNotes:   strField(body, "mcsi_notes"),
		})
		if err != nil {
			s.sendJSON(w, 400, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		s.sendJSON(w, 200, map[string]any{"ok": true, "formula": saved})
		return

	case path == "/api/formulas/export" && r.Method == http.MethodPost:
		if !s.requireUnlockedMutation(w, r) {
			return
		}
		body := readJSONBody(r)
		var caps []map[string]any
		if rawIDs, ok := body["capsule_ids"].([]any); ok {
			for _, x := range rawIDs {
				if c, _ := s.db.GetCapsule(fmt.Sprintf("%v", x), true); c != nil {
					csCode := c.CSharp
					if strings.TrimSpace(csCode) == "" || !strings.Contains(csCode, "GitStatusSnapshot") {
						csCode = buildTypedCSharpCapsule(s.rust, *c)
					}
					caps = append(caps, map[string]any{
						"ipv6": c.IPv6, "hash": c.Hash, "repo": c.Repo, "author": c.Author,
						"subject": c.Subject, "eer_type": c.EerType, "status": c.Status,
						"verified": c.Verified, "sha256": c.SHA256, "raw_code": c.RawCode,
						"coffeescript": c.Coffeescript, "csharp": csCode, "yaml": c.YAML, "mcsi_notes": c.McsiNotes,
					})
				}
			}
		}
		if len(caps) == 0 {
			s.sendJSON(w, 400, map[string]any{"ok": false, "error": "Selecciona al menos una cápsula válida."})
			return
		}
		boolOr := func(k string, def bool) bool {
			if v, ok := body[k].(bool); ok {
				return v
			}
			return def
		}
		res, err := s.rust.BundleZip(map[string]any{
			"name":           strField(body, "name"),
			"mcsi_notes":     strField(body, "mcsi_notes"),
			"readme_aplicar": strField(body, "readme_aplicar"),
			"include_coffee": boolOr("include_coffee", true),
			"include_csharp": boolOr("include_csharp", true),
			"include_yaml":   boolOr("include_yaml", true),
			"include_json":   boolOr("include_json", true),
			"include_patch":  boolOr("include_patch", true),
			"capsules":       caps,
		})
		if err != nil || !res.OK {
			s.sendJSON(w, 500, map[string]any{"ok": false, "error": fmt.Sprintf("Error empaquetando ZIP en Rust: %v %s", err, res.Error)})
			return
		}
		zipBytes, _ := base64.StdEncoding.DecodeString(res.ZipB64)
		s.setSecurityHeaders(w)
		w.Header().Set("Content-Type", "application/zip")
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, res.Filename))
		w.Header().Set("Content-Length", strconv.Itoa(len(zipBytes)))
		_, _ = w.Write(zipBytes)
		return

	case strings.HasPrefix(path, "/api/formulas/") && r.Method == http.MethodDelete:
		if !s.requireUnlockedMutation(w, r) {
			return
		}
		fid := strings.Trim(strings.TrimPrefix(path, "/api/formulas/"), "/")
		ok := s.db.DeleteFormula(fid)
		code := 200
		if !ok {
			code = 404
		}
		s.sendJSON(w, code, map[string]any{"ok": ok})
		return

	case path == "/api/workspace/state" && r.Method == http.MethodGet:
		if !s.requireUnlockedGET(w, r) {
			return
		}
		st, upd := s.db.GetWorkspaceState()
		s.sendJSON(w, 200, map[string]any{"ok": true, "state": st, "updated_at": upd})
		return

	case path == "/api/workspace/state" && (r.Method == http.MethodPut || r.Method == http.MethodPost):
		if !s.requireUnlockedMutation(w, r) {
			return
		}
		body := readJSONBody(r)
		patch, ok := body["state"].(map[string]any)
		if !ok {
			patch = body
		}
		st, upd, err := s.db.SaveWorkspaceState(patch)
		if err != nil {
			s.sendJSON(w, 500, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		s.sendJSON(w, 200, map[string]any{"ok": true, "state": st, "updated_at": upd})
		return

	case path == "/api/terminal/status" && r.Method == http.MethodGet:
		if !s.requireUnlockedGET(w, r) {
			return
		}
		s.sendJSON(w, 200, s.term.Status())
		return

	case path == "/api/terminal/output" && r.Method == http.MethodGet:
		if !s.requireUnlockedGET(w, r) {
			return
		}
		since, _ := strconv.ParseInt(q.Get("since"), 10, 64)
		s.sendJSON(w, 200, s.term.OutputSince(since))
		return

	case path == "/api/terminal/start" && r.Method == http.MethodPost:
		if !s.requireUnlockedMutation(w, r) {
			return
		}
		st, err := s.term.Start()
		if err != nil {
			s.sendJSON(w, 500, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		s.sendJSON(w, 200, st)
		return

	case path == "/api/terminal/input" && r.Method == http.MethodPost:
		if !s.requireUnlockedMutation(w, r) {
			return
		}
		body := readJSONBody(r)
		if err := s.term.SendInput(strField(body, "input")); err != nil {
			s.sendJSON(w, 500, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		s.sendJSON(w, 200, s.term.Status())
		return

	case path == "/api/terminal/stop" && r.Method == http.MethodPost:
		if !s.requireUnlockedMutation(w, r) {
			return
		}
		s.term.Stop()
		s.sendJSON(w, 200, s.term.Status())
		return

	case path == "/api/terminal/clear" && r.Method == http.MethodPost:
		if !s.requireUnlockedMutation(w, r) {
			return
		}
		s.term.Clear()
		s.sendJSON(w, 200, s.term.Status())
		return

	case path == "/api/server/shutdown" && r.Method == http.MethodPost:
		if !s.requireUnlockedMutation(w, r) {
			return
		}
		s.db.LogSecurityEvent("server_shutdown", clientIP(r), "Apagado limpio del servidor Go+Rust solicitado.")
		s.sendJSON(w, 200, map[string]any{"ok": true, "message": "Apagando servidor Rust+Go limpiamente..."})
		if s.shutdownFn != nil {
			go func() {
				time.Sleep(300 * time.Millisecond)
				s.shutdownFn()
			}()
		}
		return
	}

	s.sendJSON(w, 404, map[string]any{"ok": false, "error": "Ruta API no encontrada."})
}

func ensureLocalTLSCert(certPath, keyPath string) (tls.Certificate, error) {
	// 1. Reutilizar primero el certificado TLS de confianza firmado por ccs_root_ca (~/.gitlog_cache/tls/)
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		trustedCrt := filepath.Join(home, ".gitlog_cache", "tls", "ccs_ipv6_server.crt")
		trustedKey := filepath.Join(home, ".gitlog_cache", "tls", "ccs_ipv6_server.key")
		if c, err := tls.LoadX509KeyPair(trustedCrt, trustedKey); err == nil {
			log.Printf("[TLS] Usando certificado de confianza: %s", trustedCrt)
			return c, nil
		}
	}
	if _, err := os.Stat(certPath); err == nil {
		if _, err2 := os.Stat(keyPath); err2 == nil {
			if c, err3 := tls.LoadX509KeyPair(certPath, keyPath); err3 == nil {
				return c, nil
			}
		}
	}
	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return tls.Certificate{}, err
	}
	serial, _ := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 128))
	tmpl := x509.Certificate{
		SerialNumber: serial,
		Subject:      pkix.Name{CommonName: "CCS Botica IPv6 Local", Organization: []string{"#!CCS Botica Rust+Go"}},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().Add(825 * 24 * time.Hour),
		KeyUsage:     x509.KeyUsageKeyEncipherment | x509.KeyUsageDigitalSignature,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		IPAddresses:  []net.IP{net.ParseIP("::1"), net.ParseIP("127.0.0.1")},
		DNSNames:     []string{"localhost"},
	}
	der, err := x509.CreateCertificate(rand.Reader, &tmpl, &tmpl, &priv.PublicKey, priv)
	if err != nil {
		return tls.Certificate{}, err
	}
	keyDER, err := x509.MarshalECPrivateKey(priv)
	if err != nil {
		return tls.Certificate{}, err
	}
	_ = os.MkdirAll(filepath.Dir(certPath), 0o700)
	certPEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})
	keyPEM := pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: keyDER})
	_ = os.WriteFile(certPath, certPEM, 0o600)
	_ = os.WriteFile(keyPath, keyPEM, 0o600)
	return tls.X509KeyPair(certPEM, keyPEM)
}

func buildMCSIEmbedHTML(mcsiDir string) []byte {
	cssTag := `<link rel="stylesheet" href="/components/skills-editor.bundle.css">`
	jsTag := `<script src="/components/skills-editor.bundle.js" defer></script>`
	if cssBytes, err := os.ReadFile(filepath.Join(mcsiDir, "components", "skills-editor.bundle.css")); err == nil {
		cssTag = "<style>" + string(cssBytes) + "</style>"
	}
	if jsBytes, err := os.ReadFile(filepath.Join(mcsiDir, "components", "skills-editor.bundle.js")); err == nil {
		jsTag = "<script>" + string(jsBytes) + "</script>"
	}
	embedCSS := `<style>body.hsk-embed{background:transparent!important;}body.hsk-embed .hsk-page-head,body.hsk-embed .hce-intro{display:none!important;}body.hsk-embed .hsk-page-main{padding:0!important;margin:0!important;max-width:none!important;background:transparent!important;}body.hsk-embed .hsk-page-main>.hce{gap:0!important;grid-template-rows:minmax(0,1fr)!important;}</style>`
	bridgeJS := `<script>(function(){if(window.parent===window)return;var last=null;function notify(){var open=!!document.querySelector('.hce-wide-backdrop');if(open!==last){last=open;window.parent.postMessage({type:'mcsi-wide',open:open},'*');}}new MutationObserver(notify).observe(document.body,{childList:true,subtree:false});notify();})();</script>`
	return []byte(`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MCSI skill-creation</title>` +
		cssTag + embedCSS + `</head><body class="hsk-page hsk-embed"><div id="hashcodSkillsEditorMount"></div>` +
		jsTag + bridgeJS + `</body></html>`)
}

func main() {
	port := flag.Int("port", 8443, "Puerto HTTPS/HTTP IPv6")
	useHTTP := flag.Bool("http", false, "Usar HTTP local (ideal detrás de Nginx/Caddy/Cloudflare TLS)")
	rootFlag := flag.String("root", "", "Carpeta raíz de la aplicación")
	dataDirFlag := flag.String("data-dir", "", "Carpeta de datos persistentes (SQLite, bóveda y exports)")
	basePathFlag := flag.String("base-path", "", "Subruta pública opcional (ej. /CRSM)")
	publicFlag := flag.Bool("public", false, "Modo público (desactiva auto-desbloqueo y habilita proxy headers)")
	publicHostFlag := flag.String("public-host", "hashcodcodespace.dev,www.hashcodcodespace.dev", "Dominios públicos autorizados (separados por coma)")
	flag.Parse()

	cleanBase := strings.TrimRight(strings.TrimSpace(*basePathFlag), "/")
	if cleanBase != "" && !strings.HasPrefix(cleanBase, "/") {
		cleanBase = "/" + cleanBase
	}
	var pubHosts []string
	for _, h := range strings.Split(*publicHostFlag, ",") {
		if strings.TrimSpace(h) != "" {
			pubHosts = append(pubHosts, strings.TrimSpace(h))
		}
	}

	exePath, _ := os.Executable()
	rootDir := *rootFlag
	if rootDir == "" {
		cand := filepath.Dir(exePath)
		if _, err := os.Stat(filepath.Join(cand, "ipv6-web")); err == nil {
			rootDir = cand
		} else {
			rootDir = filepath.Dir(cand)
		}
	}

	coreName := "botica-core"
	if runtime.GOOS == "windows" {
		coreName = "botica-core.exe"
	}
	rustBin := strings.TrimSpace(os.Getenv("CCS_RUST_BIN"))
	if rustBin == "" {
		candidates := []string{
			filepath.Join(rootDir, "botica-rust", "target", "release", coreName),
			filepath.Join(rootDir, coreName),
			"/usr/local/bin/ccs-botica-core",
		}
		for _, c := range candidates {
			if _, err := os.Stat(c); err == nil {
				rustBin = c
				break
			}
		}
		if rustBin == "" {
			rustBin = filepath.Join(rootDir, coreName)
		}
	}
	rust := &RustCore{BinPath: rustBin}

	dataDir := strings.TrimSpace(*dataDirFlag)
	if dataDir == "" {
		dataDir = rootDir
	}
	_ = os.MkdirAll(dataDir, 0o755)

	dbPath := filepath.Join(dataDir, "ccs_botica.db")
	db, err := OpenBoticaDB(dbPath)
	if err != nil {
		log.Fatalf("Error abriendo SQLite %s: %v", dbPath, err)
	}
	defer db.Close()

	exportsDir := filepath.Join(filepath.Dir(rootDir), "exports")
	if dataDir != rootDir {
		exportsDir = filepath.Join(dataDir, "exports")
		_ = os.MkdirAll(exportsDir, 0o755)
	}
	if db.CountCapsules() == 0 {
		if info, err := os.Stat(exportsDir); err == nil && info.IsDir() {
			res := scanDirectoryIntoDB(db, rust, exportsDir)
			log.Printf("[Botica Go+Rust] Sembradas %v cápsulas desde %s", res["imported"], exportsDir)
		}
	}

	vaultPath := filepath.Join(dataDir, "ccs_botica_vault.json")
	tlsActive := !*useHTTP
	sec := NewSecurityManager(db, rust, vaultPath, tlsActive, *publicFlag, pubHosts)

	mcsiDir := filepath.Join(rootDir, "mcsi-runtime")
	srvApp := &Server{
		db:            db,
		rust:          rust,
		sec:           sec,
		term:          NewTerminalManager(rootDir, exportsDir),
		rootDir:       rootDir,
		distDir:       filepath.Join(rootDir, "ipv6-web", "dist"),
		mcsiDir:       mcsiDir,
		mcsiEmbedHTML: buildMCSIEmbedHTML(mcsiDir),
		exportsDir:    exportsDir,
		basePath:      cleanBase,
		publicMode:    *publicFlag,
		startedAt:     time.Now(),
		tlsEnabled:    tlsActive,
		socketFam:     "AF_INET6 (::1) · Go+Rust",
		backupCmd:     strings.TrimSpace(os.Getenv("CCS_BACKUP_CMD")),
	}

	var tlsCfg *tls.Config
	if tlsActive {
		cert, err := ensureLocalTLSCert(
			filepath.Join(rootDir, ".tls", "botica_cert.pem"),
			filepath.Join(rootDir, ".tls", "botica_key.pem"),
		)
		if err != nil {
			log.Fatalf("Error generando TLS: %v", err)
		}
		tlsCfg = &tls.Config{
			MinVersion:   tls.VersionTLS12,
			Certificates: []tls.Certificate{cert},
		}
	}

	httpSrv6 := &http.Server{Handler: srvApp, TLSConfig: tlsCfg}
	httpSrv4 := &http.Server{Handler: srvApp, TLSConfig: tlsCfg}

	ctx, cancel := context.WithCancel(context.Background())
	srvApp.shutdownFn = func() {
		srvApp.term.Stop()
		shCtx, c2 := context.WithTimeout(context.Background(), 2*time.Second)
		defer c2()
		_ = httpSrv6.Shutdown(shCtx)
		_ = httpSrv4.Shutdown(shCtx)
		cancel()
	}

	ln6, err6 := net.Listen("tcp6", fmt.Sprintf("[::1]:%d", *port))
	ln4, err4 := net.Listen("tcp4", fmt.Sprintf("127.0.0.1:%d", *port))
	if err6 != nil && err4 != nil {
		log.Fatalf("No se pudo abrir puerto %d en IPv6 ni IPv4: %v / %v", *port, err6, err4)
	}

	scheme := "https"
	if !tlsActive {
		scheme = "http"
	}
	if err6 == nil {
		log.Printf("[#!ccs Botica Go+Rust] Activo en %s://[::1]:%d/ (PID %d)", scheme, *port, os.Getpid())
		go func() {
			if tlsActive {
				_ = httpSrv6.Serve(tls.NewListener(ln6, tlsCfg))
			} else {
				_ = httpSrv6.Serve(ln6)
			}
		}()
	} else {
		srvApp.socketFam = "AF_INET (127.0.0.1) · Go+Rust"
	}

	if err4 == nil {
		log.Printf("[#!ccs Botica Go+Rust] Companion IPv4 activo en %s://127.0.0.1:%d/", scheme, *port)
		go func() {
			if tlsActive {
				_ = httpSrv4.Serve(tls.NewListener(ln4, tlsCfg))
			} else {
				_ = httpSrv4.Serve(ln4)
			}
		}()
	}

	<-ctx.Done()
}
