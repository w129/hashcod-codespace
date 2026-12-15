package main

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"
)

const (
	sessionCookieName = "ccs_botica_session"
	maxLockoutFails   = 5
	maxDilithiumGen   = 6
)

type VaultFile struct {
	Configured      bool   `json:"configured"`
	Algorithm       string `json:"algorithm"`
	Label           string `json:"label"`
	Generation      int    `json:"generation"`
	PermanentReady  bool   `json:"permanent_ready"`
	PKB64           string `json:"pk_b64"`
	PKSHA256        string `json:"pk_sha256"`
	SaltHex         string `json:"salt_hex"`
	SKDigest        string `json:"sk_digest"`
	AutoLockMinutes int    `json:"auto_lock_minutes"`
	UpdatedAt       string `json:"updated_at"`
}

type Session struct {
	SID      string
	CSRF     string
	ClientIP string
	LastSeen time.Time
}

type FailTracker struct {
	Count int
	Until time.Time
}

type SecurityManager struct {
	mu          sync.RWMutex
	db          *BoticaDB
	rust        *RustCore
	vaultPath   string
	tlsEnabled  bool
	publicMode  bool
	publicHosts map[string]bool
	vault       VaultFile
	sessions    map[string]*Session
	failures    map[string]*FailTracker
}

func NewSecurityManager(db *BoticaDB, rust *RustCore, vaultPath string, tlsEnabled bool, publicMode bool, publicHosts []string) *SecurityManager {
	allowed := map[string]bool{}
	for _, h := range publicHosts {
		hl := strings.ToLower(strings.TrimSpace(h))
		if hl != "" {
			allowed[hl] = true
		}
	}
	sm := &SecurityManager{
		db:          db,
		rust:        rust,
		vaultPath:   vaultPath,
		tlsEnabled:  tlsEnabled,
		publicMode:  publicMode,
		publicHosts: allowed,
		sessions:    map[string]*Session{},
		failures:    map[string]*FailTracker{},
	}
	sm.vault = sm.loadVault()
	return sm
}

func (s *SecurityManager) loadVault() VaultFile {
	raw, err := os.ReadFile(s.vaultPath)
	if err == nil {
		var vf VaultFile
		if json.Unmarshal(raw, &vf) == nil && vf.Algorithm == "ML-DSA-87" && vf.PKB64 != "" && vf.SKDigest != "" {
			if vf.AutoLockMinutes <= 0 {
				vf.AutoLockMinutes = 15
			}
			return vf
		}
	}
	return VaultFile{
		Configured:      false,
		Algorithm:       "ML-DSA-87",
		Label:           "CRYSTALS-Dilithium-5 (NIST FIPS 204 ML-DSA-87)",
		AutoLockMinutes: 15,
	}
}

func (s *SecurityManager) saveVaultLocked() error {
	raw, err := json.MarshalIndent(s.vault, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(s.vaultPath, raw, 0o600)
}

func (s *SecurityManager) IsConfigured() bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.vault.Configured && s.vault.Algorithm == "ML-DSA-87" && s.vault.PKB64 != "" && s.vault.SKDigest != ""
}

func clientIP(r *http.Request) string {
	if cf := strings.TrimSpace(r.Header.Get("CF-Connecting-IP")); cf != "" {
		return cf
	}
	if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
		return strings.TrimSpace(strings.Split(xff, ",")[0])
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func isRequestHTTPS(r *http.Request, tlsEnabled bool) bool {
	if tlsEnabled || r.TLS != nil {
		return true
	}
	return strings.EqualFold(strings.TrimSpace(r.Header.Get("X-Forwarded-Proto")), "https")
}

func randToken(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}

func (s *SecurityManager) pruneLocked() {
	ttl := time.Duration(s.vault.AutoLockMinutes) * time.Minute
	if ttl < time.Minute {
		ttl = 15 * time.Minute
	}
	now := time.Now()
	for sid, sess := range s.sessions {
		if now.Sub(sess.LastSeen) > ttl {
			ip := sess.ClientIP
			delete(s.sessions, sid)
			s.db.LogSecurityEvent("auto_lock", ip, "Sesión bloqueada automáticamente por inactividad.")
		}
	}
}

func (s *SecurityManager) GetActiveSession(r *http.Request) *Session {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.pruneLocked()
	ck, err := r.Cookie(sessionCookieName)
	if err == nil && ck.Value != "" {
		if sess, ok := s.sessions[ck.Value]; ok {
			sess.LastSeen = time.Now()
			return sess
		}
	}
	return nil
}

func (s *SecurityManager) EnsurePermanentStartupSession(w http.ResponseWriter, r *http.Request) *Session {
	s.mu.Lock()
	defer s.mu.Unlock()
	// En modo público o detrás de proxy externo, NUNCA autodesbloquear visitantes anónimos
	if s.publicMode || r.Header.Get("CF-Connecting-IP") != "" || r.Header.Get("X-Forwarded-For") != "" {
		return nil
	}
	if !s.vault.Configured || !s.vault.PermanentReady || s.vault.Generation < maxDilithiumGen {
		return nil
	}
	ip := clientIP(r)
	sid := randToken(32)
	csrf := randToken(32)
	sess := &Session{SID: sid, CSRF: csrf, ClientIP: ip, LastSeen: time.Now()}
	s.sessions[sid] = sess
	s.setSessionCookie(w, r, sid, false, true)
	return sess
}

func (s *SecurityManager) setSessionCookie(w http.ResponseWriter, r *http.Request, sid string, clear bool, persistent bool) {
	ck := &http.Cookie{
		Name:     sessionCookieName,
		Value:    sid,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
		Secure:   isRequestHTTPS(r, s.tlsEnabled),
	}
	if persistent && !clear {
		ck.MaxAge = 30 * 24 * 3600
	}
	if clear {
		ck.Value = ""
		ck.MaxAge = -1
	}
	http.SetCookie(w, ck)
}

func (s *SecurityManager) lockoutInfoLocked(ip string) (bool, int, int) {
	ft, ok := s.failures[ip]
	if !ok {
		return false, 0, 0
	}
	rem := int(time.Until(ft.Until).Seconds())
	if rem < 0 {
		rem = 0
	}
	return rem > 0, rem, ft.Count
}

func (s *SecurityManager) StatusWithAutoStart(w http.ResponseWriter, r *http.Request) map[string]any {
	sess := s.GetActiveSession(r)
	if sess == nil {
		sess = s.EnsurePermanentStartupSession(w, r)
	}
	return s.statusForSession(r, sess)
}

func (s *SecurityManager) Status(r *http.Request) map[string]any {
	return s.statusForSession(r, s.GetActiveSession(r))
}

func (s *SecurityManager) statusForSession(r *http.Request, sess *Session) map[string]any {
	s.mu.RLock()
	defer s.mu.RUnlock()
	ip := clientIP(r)
	lockedOut, retryAfter, fails := s.lockoutInfoLocked(ip)
	csrf := ""
	remS := 0
	if sess != nil {
		csrf = sess.CSRF
		ttl := time.Duration(s.vault.AutoLockMinutes) * time.Minute
		remS = int(ttl.Seconds() - time.Since(sess.LastSeen).Seconds())
		if remS < 0 {
			remS = 0
		}
	}
	return map[string]any{
		"ok":                  true,
		"configured":          s.vault.Configured && s.vault.PKB64 != "",
		"locked":              sess == nil,
		"csrf_token":          csrf,
		"auto_lock_minutes":   s.vault.AutoLockMinutes,
		"session_remaining_s": remS,
		"active_sessions":     len(s.sessions),
		"algorithm":           "ML-DSA-87",
		"kdf":                 "Dilithium-5 Rust (ML-DSA-87 · pk 2592B / sk 4896B)",
		"generation":          s.vault.Generation,
		"max_generation":      maxDilithiumGen,
		"permanent_ready":     s.vault.PermanentReady,
		"pk_sha256":           s.vault.PKSHA256,
		"locked_out":          lockedOut,
		"retry_after_s":       retryAfter,
		"failed_attempts":     fails,
	}
}

func (s *SecurityManager) generateAndStoreLocked(nextGen int, autoLock int) (map[string]any, error) {
	kg, err := s.rust.KeygenDilithium5(nextGen)
	if err != nil {
		return nil, err
	}
	if autoLock < 1 || autoLock > 240 {
		autoLock = s.vault.AutoLockMinutes
		if autoLock <= 0 {
			autoLock = 15
		}
	}
	s.vault = VaultFile{
		Configured:      true,
		Algorithm:       "ML-DSA-87",
		Label:           "CRYSTALS-Dilithium-5 (NIST FIPS 204 ML-DSA-87 · Rust Core)",
		Generation:      nextGen,
		PKB64:           kg.PKB64,
		PKSHA256:        kg.PKSHA256,
		SaltHex:         kg.SaltHex,
		SKDigest:        kg.SKDigest,
		AutoLockMinutes: autoLock,
		UpdatedAt:       utcNow(),
	}
	if err := s.saveVaultLocked(); err != nil {
		return nil, err
	}
	return map[string]any{
		"generation":   kg.Generation,
		"pk_sha256":    kg.PKSHA256,
		"pk_bytes":     kg.PKBytes,
		"sk_bytes":     kg.SKBytes,
		"next_key_pem": kg.NextKeyPEM,
		"filename":     kg.Filename,
	}, nil
}

func (s *SecurityManager) Setup(w http.ResponseWriter, r *http.Request, autoLockMin int) (int, map[string]any) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.vault.Configured && s.vault.PKB64 != "" {
		return 400, map[string]any{"ok": false, "error": "La bóveda Dilithium-5 ya está inicializada."}
	}
	ip := clientIP(r)
	bundle, err := s.generateAndStoreLocked(1, autoLockMin)
	if err != nil {
		return 500, map[string]any{"ok": false, "error": err.Error()}
	}
	sid := randToken(32)
	csrf := randToken(32)
	s.sessions[sid] = &Session{SID: sid, CSRF: csrf, ClientIP: ip, LastSeen: time.Now()}
	s.setSessionCookie(w, r, sid, false, false)
	s.db.LogSecurityEvent("dilithium5_init", ip, fmt.Sprintf("Bóveda Dilithium-5 (Rust ML-DSA-87) creada · Gen #1 (PK %s).", s.vault.PKSHA256[:12]))
	return 200, map[string]any{
		"ok":         true,
		"message":    "Clave Dilithium-5 (Gen #1) generada en Rust. Guárdala antes de comenzar.",
		"csrf_token": csrf,
		"locked":     false,
		"configured": true,
		"key_bundle": bundle,
	}
}

func (s *SecurityManager) UnlockAndRotate(w http.ResponseWriter, r *http.Request, rawKey string) (int, map[string]any) {
	s.mu.Lock()
	defer s.mu.Unlock()
	ip := clientIP(r)
	if !s.vault.Configured || s.vault.PKB64 == "" {
		return 400, map[string]any{"ok": false, "error": "Inicializa primero la bóveda Dilithium-5."}
	}
	lockedOut, retryAfter, fails := s.lockoutInfoLocked(ip)
	if lockedOut {
		return 429, map[string]any{
			"ok": false, "error": fmt.Sprintf("Demasiados intentos fallidos. Espera %ds.", retryAfter),
			"locked_out": true, "retry_after_s": retryAfter, "failed_attempts": fails,
		}
	}

	ver, err := s.rust.VerifyDilithium5(rawKey, s.vault.PKB64, s.vault.SaltHex, s.vault.SKDigest)
	if err == nil && ver.Valid {
		delete(s.failures, ip)
		prevGen := s.vault.Generation
		sid := randToken(32)
		csrf := randToken(32)
		s.sessions[sid] = &Session{SID: sid, CSRF: csrf, ClientIP: ip, LastSeen: time.Now()}

		// Al llegar a la Generación #6, esa clave queda fija y habilitada desde el inicio (sin rotar a Gen #7)
		if prevGen >= maxDilithiumGen {
			s.vault.PermanentReady = true
			s.vault.UpdatedAt = utcNow()
			_ = s.saveVaultLocked()
			s.setSessionCookie(w, r, sid, false, true)
			s.db.LogSecurityEvent("unlock_permanent_gen6", ip, fmt.Sprintf("Clave definitiva Dilithium-5 Gen #%d verificada y habilitada desde el inicio.", prevGen))
			return 200, map[string]any{
				"ok":              true,
				"message":         fmt.Sprintf("Clave definitiva Gen #%d verificada. Botica habilitada desde el inicio con esta clave.", prevGen),
				"csrf_token":      csrf,
				"locked":          false,
				"configured":      true,
				"permanent_ready": true,
				"key_bundle":      nil,
			}
		}

		nextGen := prevGen + 1
		bundle, err := s.generateAndStoreLocked(nextGen, s.vault.AutoLockMinutes)
		if err != nil {
			return 500, map[string]any{"ok": false, "error": err.Error()}
		}
		s.setSessionCookie(w, r, sid, false, false)
		s.db.LogSecurityEvent("unlock_and_rotate", ip, fmt.Sprintf("Acceso verificado ML-DSA-87 Gen #%d → rotada a Gen #%d/%d.", prevGen, nextGen, maxDilithiumGen))
		msg := fmt.Sprintf("Acceso verificado (Gen #%d invalidada). Guarda la nueva clave Gen #%d/%d para tu próxima entrada.", prevGen, nextGen, maxDilithiumGen)
		if nextGen == maxDilithiumGen {
			msg = fmt.Sprintf("¡Última rotación! Guarda tu clave definitiva Dilithium-5 Gen #%d/%d. A partir de tu próxima entrada quedarás habilitado desde el inicio con esta clave.", nextGen, maxDilithiumGen)
		}
		return 200, map[string]any{
			"ok":         true,
			"message":    msg,
			"csrf_token": csrf,
			"locked":     false,
			"configured": true,
			"key_bundle": bundle,
		}
	}

	ft, ok := s.failures[ip]
	if !ok {
		ft = &FailTracker{}
		s.failures[ip] = ft
	}
	ft.Count++
	if ft.Count >= maxLockoutFails {
		step := ft.Count - maxLockoutFails
		if step > 4 {
			step = 4
		}
		waitS := 30 * (1 << step)
		if waitS > 300 {
			waitS = 300
		}
		ft.Until = time.Now().Add(time.Duration(waitS) * time.Second)
		s.db.LogSecurityEvent("lockout_triggered", ip, fmt.Sprintf("Bloqueo temporal de %ds tras %d fallos.", waitS, ft.Count))
		return 429, map[string]any{
			"ok": false, "error": fmt.Sprintf("Bloqueo de seguridad activado por %ds.", waitS),
			"locked_out": true, "retry_after_s": waitS, "failed_attempts": ft.Count,
		}
	}
	left := maxLockoutFails - ft.Count
	s.db.LogSecurityEvent("unlock_fail", ip, fmt.Sprintf("Clave Dilithium-5 inválida (%d/%d).", ft.Count, maxLockoutFails))
	return 401, map[string]any{
		"ok": false, "error": fmt.Sprintf("Clave Dilithium-5 inválida o ya usada. Intentos restantes: %d.", left),
		"locked_out": false, "retry_after_s": 0, "failed_attempts": ft.Count,
	}
}

func (s *SecurityManager) Lock(w http.ResponseWriter, r *http.Request, lockAll bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	ip := clientIP(r)
	if lockAll {
		s.sessions = map[string]*Session{}
		s.vault.PermanentReady = false
		_ = s.saveVaultLocked()
		s.db.LogSecurityEvent("manual_lock_all", ip, "Todas las sesiones fueron revocadas.")
	} else {
		if ck, err := r.Cookie(sessionCookieName); err == nil {
			delete(s.sessions, ck.Value)
		}
		s.vault.PermanentReady = false
		_ = s.saveVaultLocked()
		s.db.LogSecurityEvent("manual_lock", ip, "Bóveda bloqueada manualmente.")
	}
	s.setSessionCookie(w, r, "", true, false)
}

func (s *SecurityManager) UpdateSettings(r *http.Request, autoLock int, rotateNow bool) (int, map[string]any) {
	s.mu.Lock()
	defer s.mu.Unlock()
	ip := clientIP(r)
	if autoLock >= 1 && autoLock <= 240 {
		s.vault.AutoLockMinutes = autoLock
	}
	var bundle map[string]any
	if rotateNow {
		nextGen := s.vault.Generation + 1
		var err error
		bundle, err = s.generateAndStoreLocked(nextGen, s.vault.AutoLockMinutes)
		if err != nil {
			return 500, map[string]any{"ok": false, "error": err.Error()}
		}
		s.db.LogSecurityEvent("manual_rotate", ip, fmt.Sprintf("Clave Dilithium-5 rotada manualmente a Gen #%d.", nextGen))
	} else {
		s.vault.UpdatedAt = utcNow()
		_ = s.saveVaultLocked()
		s.db.LogSecurityEvent("settings_updated", ip, fmt.Sprintf("Autobloqueo actualizado a %d min.", s.vault.AutoLockMinutes))
	}
	return 200, map[string]any{
		"ok":                true,
		"message":           "Configuración de seguridad actualizada.",
		"auto_lock_minutes": s.vault.AutoLockMinutes,
		"generation":        s.vault.Generation,
		"key_bundle":        bundle,
	}
}

func (s *SecurityManager) CheckOriginAndCSRF(r *http.Request, requireCSRF bool) (bool, int, string) {
	ip := clientIP(r)
	secSite := strings.ToLower(strings.TrimSpace(r.Header.Get("Sec-Fetch-Site")))
	if secSite != "" && secSite != "same-origin" && secSite != "none" {
		s.db.LogSecurityEvent("origin_blocked", ip, "Sec-Fetch-Site rechazado: "+secSite)
		return false, 403, "Petición cross-site bloqueada (Sec-Fetch-Site)."
	}
	origin := strings.TrimSpace(r.Header.Get("Origin"))
	host := strings.TrimSpace(r.Header.Get("X-Forwarded-Host"))
	if host == "" {
		host = strings.TrimSpace(r.Host)
	}
	if origin != "" && host != "" {
		u, err := url.Parse(origin)
		if err != nil {
			return false, 403, "Origin inválido."
		}
		originHost := strings.ToLower(u.Host)
		allowed := map[string]bool{
			strings.ToLower(host):       true,
			strings.ToLower(r.Host):     true,
		}
		for ph := range s.publicHosts {
			allowed[ph] = true
		}
		if strings.HasPrefix(host, "[::1]:") {
			allowed["127.0.0.1:"+strings.TrimPrefix(host, "[::1]:")] = true
		} else if strings.HasPrefix(host, "127.0.0.1:") {
			allowed["[::1]:"+strings.TrimPrefix(host, "127.0.0.1:")] = true
		}
		if !allowed[originHost] && !strings.HasSuffix(originHost, ".trycloudflare.com") {
			s.db.LogSecurityEvent("origin_blocked", ip, "Origin no autorizado: "+origin)
			return false, 403, "Origen no autorizado."
		}
	}
	if requireCSRF {
		sess := s.GetActiveSession(r)
		if sess == nil {
			return false, 423, "La bóveda está bloqueada."
		}
		sent := strings.TrimSpace(r.Header.Get("X-Botica-CSRF"))
		if sent == "" || subtle.ConstantTimeCompare([]byte(sent), []byte(sess.CSRF)) != 1 {
			s.db.LogSecurityEvent("csrf_blocked", ip, "Token X-Botica-CSRF faltante o inválido.")
			return false, 403, "Token CSRF inválido o ausente."
		}
	}
	return true, 200, "OK"
}
