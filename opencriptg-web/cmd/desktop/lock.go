package main

// Bloqueo de entrada. Mientras no se desbloquee, el servidor rechaza todas las APIs (423).
// Primera entrada: un archivo de acceso inicial cuyo contenido NO está en el programa; solo se guarda
// una huella Argon2id de su forma canónica. Tras entrar, el usuario crea su propio code de acceso, que se
// guarda donde él elija; a partir de ahí solo ese code abre el programa y el archivo inicial deja de valer.

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/argon2"

	"opencriptg.local/desktop/internal/eoc"
)

const (
	lockFile    = ".ocg-keys/access.json"
	lockCanonV  = "OCG-ACCESS/1|"
	argonTime   = 3
	argonMemKiB = 64 * 1024
	argonThr    = 4
)

// Huella del archivo de acceso inicial (Argon2id de su forma canónica). Reemplazable con ldflags.
var (
	bootSaltHex = "2ef36a973c1ca2bcaba8035924de13ee"
	bootHashHex = "04f3f0435b74e227c7a86e98738f228322bf6f6d109568e38899ae36495deb81"
)

type lockGate struct {
	mu      sync.Mutex
	try     sync.Mutex // un intento de entrada a la vez: la espera entre fallos vale también para intentos simultáneos y no hay varios Argon2id (64 MiB) en paralelo
	stage   string     // locked | create | open
	fails   int
	until   time.Time
	saltHex string
	hashHex string
	pathAbs string
	dk      []byte // clave de datos: solo en memoria y solo con el programa abierto
}

type accessRecord struct {
	V       int    `json:"v"`
	KDF     string `json:"kdf"`
	Salt    string `json:"salt"`
	Hash    string `json:"hash"`
	DSalt   string `json:"dataSalt,omitempty"` // sal de la clave de datos (historial, notas, sesiones)
	CodeID  string `json:"codeId"`
	Variant string `json:"variant"`
	Label   string `json:"label"`
	Created string `json:"created"`
}

func newLockGate(root string) *lockGate {
	return &lockGate{stage: "locked", saltHex: bootSaltHex, hashHex: bootHashHex, pathAbs: filepath.Join(root, filepath.FromSlash(lockFile))}
}

func (g *lockGate) isOpen() bool { g.mu.Lock(); defer g.mu.Unlock(); return g.stage == "open" }

func (g *lockGate) record() (*accessRecord, error) {
	b, err := os.ReadFile(g.pathAbs)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var r accessRecord
	if err := json.Unmarshal(b, &r); err != nil || r.V != 1 || r.Salt == "" || r.Hash == "" {
		return nil, errors.New("registro de acceso dañado")
	}
	return &r, nil
}

func kdfMatch(secret, saltHex, hashHex string) bool {
	salt, err1 := hex.DecodeString(saltHex)
	want, err2 := hex.DecodeString(hashHex)
	if err1 != nil || err2 != nil || len(want) != 32 {
		return false
	}
	got := argon2.IDKey([]byte(secret), salt, argonTime, argonMemKiB, argonThr, 32)
	return subtle.ConstantTimeCompare(got, want) == 1
}

func coffeeField(text, key string) string {
	m := regexp.MustCompile(`(?m)^\s*` + regexp.QuoteMeta(key) + `:\s*"([^"]*)"`).FindStringSubmatch(text)
	if m == nil {
		return ""
	}
	return m[1]
}

func bootCanon(text string) string {
	return lockCanonV + coffeeField(text, "exprHash") + "|" + coffeeField(text, "value") + "|" + coffeeField(text, "derivativeValue")
}

func userCanon(value string) string { return lockCanonV + "user|" + strings.TrimSpace(value) }

// unlock comprueba el archivo. Con registro de usuario solo vale su code; sin registro, solo el archivo inicial.
func (g *lockGate) unlock(text string) (string, error) {
	g.try.Lock()
	defer g.try.Unlock()
	g.mu.Lock()
	if w := time.Until(g.until); w > 0 {
		g.mu.Unlock()
		return "", fmt.Errorf("espera %d s antes de volver a intentarlo", int(w.Seconds())+1)
	}
	g.mu.Unlock()
	rec, err := g.record()
	if err != nil {
		return "", err
	}
	ok, next := false, "open"
	var dk []byte
	if rec != nil {
		v := coffeeField(text, "value")
		ok = v != "" && kdfMatch(userCanon(v), rec.Salt, rec.Hash)
		if ok {
			if dk, err = g.dataKey(rec, v); err != nil {
				return "", err
			}
		}
	} else {
		ok = coffeeField(text, "value") != "" && kdfMatch(bootCanon(text), g.saltHex, g.hashHex)
		next = "create"
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	if !ok {
		g.fails++
		d := time.Duration(1<<min(g.fails, 6)) * 500 * time.Millisecond // 1 s, 2 s, 4 s … 32 s
		g.until = time.Now().Add(d)
		return "", errors.New("code de acceso no válido")
	}
	g.fails, g.until, g.stage, g.dk = 0, time.Time{}, next, dk
	return next, nil
}

func (a *api) registerLock(mux *http.ServeMux) {
	g := a.lock
	mux.HandleFunc("/api/lock/status", a.tokenGuard(func(w http.ResponseWriter, r *http.Request) {
		g.mu.Lock()
		st := g.stage
		g.mu.Unlock()
		jsonOut(w, 200, map[string]string{"stage": st})
	}))
	mux.HandleFunc("/api/lock/unlock", a.tokenGuard(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" {
			http.Error(w, "method", 405)
			return
		}
		var q struct {
			Text string `json:"text"`
		}
		if er := decode(w, r, &q); er != nil {
			return
		}
		st, err := g.unlock(q.Text)
		if err != nil {
			jsonOut(w, 401, map[string]string{"error": err.Error()})
			return
		}
		jsonOut(w, 200, g.withResume(map[string]any{"stage": st}))
	}))
	// Reanudar tras un reinicio del servidor (despliegue): el pase que se entregó al desbloquear, válido 24 h.
	mux.HandleFunc("/api/lock/resume", a.tokenGuard(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" {
			http.Error(w, "method", 405)
			return
		}
		var q struct {
			Pass string `json:"pass"`
		}
		if er := decode(w, r, &q); er != nil {
			return
		}
		if err := g.resume(q.Pass); err != nil {
			jsonOut(w, 401, map[string]string{"error": err.Error()})
			return
		}
		jsonOut(w, 200, map[string]string{"stage": "open"})
	}))
	mux.HandleFunc("/api/lock/create", a.tokenGuard(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" {
			http.Error(w, "method", 405)
			return
		}
		var q struct {
			Value   string `json:"value"`
			CodeID  string `json:"codeId"`
			Variant string `json:"variant"`
			Label   string `json:"label"`
			Mode    string `json:"mode"` // saveas | downloads
		}
		if er := decode(w, r, &q); er != nil {
			return
		}
		res, status, err := a.lockCreate(q.Value, q.CodeID, q.Variant, q.Label, q.Mode)
		if err != nil {
			jsonOut(w, status, map[string]string{"error": err.Error()})
			return
		}
		jsonOut(w, 200, res)
	}))
}

func (a *api) lockCreate(value, codeID, variant, label, mode string) (map[string]any, int, error) {
	g := a.lock
	g.try.Lock() // dos «crear» a la vez dejarían guardado un archivo cuyo code ya no vale (gana el último)
	defer g.try.Unlock()
	g.mu.Lock()
	st := g.stage
	g.mu.Unlock()
	if st != "create" {
		return nil, 403, errors.New("no autorizado")
	}
	value = strings.TrimSpace(value)
	if b, _, _ := eoc.Decode(value); len(b) < 16 || strings.ContainsAny(value, "\"\n\r") {
		return nil, 400, errors.New("elige un code de al menos 128 bits (16 bytes), por ejemplo AES-256, SHA-256 o un token largo")
	}
	if rec, _ := g.record(); rec != nil {
		return nil, 409, errors.New("ya existe un code de acceso")
	}
	id := reIadID.ReplaceAllString(codeID, "_")
	if id == "" {
		id = "code"
	}
	name := fmt.Sprintf("OpencriptG_acceso_%s_%s.coffee", id, time.Now().Format("20060102_150405"))
	sum := sha256.Sum256([]byte(value))
	body := strings.Join([]string{"# OpencriptG by Hashcod · code de acceso",
		"# Este archivo es la llave para entrar en OpencriptG. Guárdalo en un lugar seguro y no lo compartas.",
		"", "module.exports =", "  tool: \"OpencriptG access\"", "  id: " + coffeeStr(codeID), "  variant: " + coffeeStr(variant), "  name: " + coffeeStr(label),
		"  value: " + coffeeStr(value), "  fp: " + coffeeStr(hex.EncodeToString(sum[:8])), "  created: " + coffeeStr(time.Now().UTC().Format(time.RFC3339)), ""}, "\n")
	target, cancelled, status, err := saveExternal(name, []byte(body), mode)
	if err != nil {
		return nil, status, err
	}
	if cancelled {
		return map[string]any{"cancelled": true}, 200, nil
	}
	// Solo después de guardar el archivo se activa el code (y el acceso inicial deja de valer).
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return nil, 500, err
	}
	dsalt := make([]byte, 16)
	if _, err := rand.Read(dsalt); err != nil {
		return nil, 500, err
	}
	rec := accessRecord{V: 1, DSalt: hex.EncodeToString(dsalt), KDF: fmt.Sprintf("argon2id t=%d m=%dKiB p=%d", argonTime, argonMemKiB, argonThr), Salt: hex.EncodeToString(salt),
		Hash: hex.EncodeToString(argon2.IDKey([]byte(userCanon(value)), salt, argonTime, argonMemKiB, argonThr, 32)), CodeID: codeID, Variant: variant, Label: label, Created: time.Now().UTC().Format(time.RFC3339)}
	b, _ := json.MarshalIndent(rec, "", "  ")
	if err := os.MkdirAll(filepath.Dir(g.pathAbs), 0700); err != nil {
		return nil, 500, err
	}
	tmp := g.pathAbs + ".tmp"
	if err := os.WriteFile(tmp, b, 0600); err != nil {
		return nil, 500, err
	}
	if err := os.Rename(tmp, g.pathAbs); err != nil {
		return nil, 500, err
	}
	dk, err := g.dataKey(&rec, value)
	if err != nil {
		return nil, 500, err
	}
	g.mu.Lock()
	g.stage, g.dk = "open", dk
	g.mu.Unlock()
	return g.withResume(map[string]any{"saved": target}), 200, nil
}

// lockAllowed: rutas que funcionan con el programa bloqueado.
func lockAllowed(p string) bool {
	return p == "/api/session" || strings.HasPrefix(p, "/api/lock/")
}

// dataKey deriva la clave de datos del code de acceso: Argon2id(«…|data|» ‖ code, sal propia).
// Registros antiguos sin sal de datos reciben una al primer desbloqueo.
func (g *lockGate) dataKey(rec *accessRecord, value string) ([]byte, error) {
	if rec.DSalt == "" {
		s := make([]byte, 16)
		if _, err := rand.Read(s); err != nil {
			return nil, err
		}
		rec.DSalt = hex.EncodeToString(s)
		b, _ := json.MarshalIndent(rec, "", "  ")
		tmp := g.pathAbs + ".tmp"
		if err := os.WriteFile(tmp, b, 0600); err != nil {
			return nil, err
		}
		if err := os.Rename(tmp, g.pathAbs); err != nil {
			return nil, err
		}
	}
	salt, err := hex.DecodeString(rec.DSalt)
	if err != nil {
		return nil, errors.New("registro de acceso dañado")
	}
	return argon2.IDKey([]byte(lockCanonV+"data|"+strings.TrimSpace(value)), salt, argonTime, argonMemKiB, argonThr, 32), nil
}

// ── Sesión de 24 h en el panel ──
// El desbloqueo vive en memoria y se pierde al reiniciar el servidor (cada despliegue). En modo web, al desbloquear se entrega al
// navegador un pase: la clave de datos y su caducidad (24 h), cifradas con AES-256-GCM bajo .ocg-keys/resume.key, que no sale del
// servidor. El pase no contiene el code de acceso; sin el pase el disco no basta y sin el disco el pase no sirve. Queda ligado al
// registro de acceso actual: un code nuevo invalida los pases anteriores.
const resumeTTL = 24 * time.Hour

func (g *lockGate) resumeAEAD() (cipher.AEAD, error) {
	p := filepath.Join(filepath.Dir(g.pathAbs), "resume.key")
	k, err := os.ReadFile(p)
	if err != nil || len(k) != 32 {
		k = make([]byte, 32)
		if _, err := rand.Read(k); err != nil {
			return nil, err
		}
		if err := os.MkdirAll(filepath.Dir(p), 0700); err != nil {
			return nil, err
		}
		if err := os.WriteFile(p+".tmp", k, 0600); err != nil {
			return nil, err
		}
		if err := os.Rename(p+".tmp", p); err != nil {
			return nil, err
		}
	}
	b, err := aes.NewCipher(k)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(b)
}

// withResume añade el pase a la respuesta cuando el programa queda abierto (solo en el panel web).
func (g *lockGate) withResume(out map[string]any) map[string]any {
	if !webEnabled() {
		return out
	}
	g.mu.Lock()
	dk, open := append([]byte(nil), g.dk...), g.stage == "open"
	g.mu.Unlock()
	rec, _ := g.record()
	if !open || len(dk) != 32 || rec == nil {
		return out
	}
	aead, err := g.resumeAEAD()
	if err != nil {
		return out
	}
	exp := time.Now().Add(resumeTTL)
	plain, _ := json.Marshal(map[string]any{"dk": hex.EncodeToString(dk), "exp": exp.Unix(), "rec": rec.Hash})
	nonce := make([]byte, aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return out
	}
	out["pass"] = base64.RawURLEncoding.EncodeToString(aead.Seal(nonce, nonce, plain, []byte("ocg-resume/1")))
	out["passUntil"] = exp.UTC().Format(time.RFC3339)
	return out
}

func (g *lockGate) resume(pass string) error {
	g.try.Lock()
	defer g.try.Unlock()
	g.mu.Lock()
	if g.stage == "open" {
		g.mu.Unlock()
		return nil
	}
	if w := time.Until(g.until); w > 0 {
		g.mu.Unlock()
		return fmt.Errorf("espera %d s antes de volver a intentarlo", int(w.Seconds())+1)
	}
	g.mu.Unlock()
	fail := func() error {
		g.mu.Lock()
		g.fails++
		g.until = time.Now().Add(time.Duration(1<<min(g.fails, 6)) * 500 * time.Millisecond)
		g.mu.Unlock()
		return errors.New("la sesión caducó: vuelve a entrar con tu code de acceso")
	}
	if !webEnabled() {
		return fail()
	}
	raw, err := base64.RawURLEncoding.DecodeString(pass)
	aead, err2 := g.resumeAEAD()
	rec, _ := g.record()
	if err != nil || err2 != nil || rec == nil || len(raw) < aead.NonceSize()+aead.Overhead() {
		return fail()
	}
	plain, err := aead.Open(nil, raw[:aead.NonceSize()], raw[aead.NonceSize():], []byte("ocg-resume/1"))
	if err != nil {
		return fail()
	}
	var p struct {
		DK  string `json:"dk"`
		Exp int64  `json:"exp"`
		Rec string `json:"rec"`
	}
	if json.Unmarshal(plain, &p) != nil {
		return fail()
	}
	dk, _ := hex.DecodeString(p.DK)
	if len(dk) != 32 || time.Now().Unix() >= p.Exp || subtle.ConstantTimeCompare([]byte(p.Rec), []byte(rec.Hash)) != 1 {
		return fail()
	}
	g.mu.Lock()
	g.fails, g.until, g.stage, g.dk = 0, time.Time{}, "open", dk
	g.mu.Unlock()
	return nil
}
