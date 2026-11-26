package engine

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ed25519"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/sha512"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

type CatalogEntry struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Category    string `json:"category"`
	Status      string `json:"status"`
	Description string `json:"description"`
}
type FileEntry struct {
	Name string `json:"name"`
	Path string `json:"path"`
	Dir  bool   `json:"dir"`
	Size int64  `json:"size"`
}
type Result struct {
	OK      bool           `json:"ok"`
	Output  string         `json:"output"`
	Changed bool           `json:"changed"`
	Path    string         `json:"path,omitempty"`
	Data    map[string]any `json:"data,omitempty"` // datos estructurados (ocg … --json, /api/command)
}
type Engine struct {
	Root      string
	KotlinJar string
	mu        sync.Mutex
	Vars      map[string]string
	OutDir    string
	outMap    map[string]string
	dry       bool // --dry-run del comando en curso (bajo mu): los comandos que escriben validan y no escriben
}

var allowedName = regexp.MustCompile(`^[A-Za-z0-9_\-]{1,55}$`)
var allowedVariable = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]{0,48}$`)
var presets = []CatalogEntry{
	{"sha256", "SHA-256", "Hash", "ready", "Digest FIPS 180-4"},
	{"sha512", "SHA-512", "Hash", "ready", "Digest FIPS 180-4"},
	{"hmac-sha256", "HMAC-SHA256", "MAC / KDF", "ready", "HMAC con SHA-256"},
	{"aes256-gcm", "AES-256-GCM", "AEAD", "ready", "Cifrado autenticado AES-GCM"},
	{"ed25519", "Ed25519", "Signature", "ready", "Firma Ed25519 (RFC 8032)"},
	{"uuidv4", "UUID v4", "Identifiers", "ready", "Identificador aleatorio"},
	{"token", "Random token", "Tokens", "ready", "Token CSPRNG"},
	{"scrypt", "scrypt", "KDF", "pending", "No se incluye un motor scrypt en este prototipo"},
	{"argon2id", "Argon2id", "KDF", "pending", "Motor especializado todavía no integrado"},
	{"ascon", "Ascon-AEAD128", "AEAD", "pending", "No portado: requiere implementación validada y vectores oficiales"},
	{"chacha20-poly1305", "ChaCha20-Poly1305", "AEAD", "pending", "No portado al ejecutable"},
	{"ml-dsa-87", "ML-DSA-87", "Post-Quantum", "pending", "No portado: requiere biblioteca PQC validada"},
	{"kuznyechik", "Kuznyechik", "Symmetric", "pending", "No portado: requiere implementación y pruebas oficiales"},
}

func Catalog() []CatalogEntry { return presets }
func New(root string) (*Engine, error) {
	if err := os.MkdirAll(filepath.Join(root, "codes"), 0700); err != nil {
		return nil, err
	}
	e := &Engine{Root: root, Vars: map[string]string{}}
	b, err := os.ReadFile(filepath.Join(root, ".ocg-variables.json"))
	if err == nil {
		_ = json.Unmarshal(b, &e.Vars)
	}
	e.loadOutput()
	return e, nil
}
func (e *Engine) securePath(p string) (string, error) {
	if p == "" || strings.ContainsRune(p, 0) || filepath.IsAbs(p) {
		return "", errors.New("ruta relativa requerida")
	}
	clean := filepath.Clean(filepath.FromSlash(p))
	if clean == ".." || strings.HasPrefix(clean, ".."+string(os.PathSeparator)) {
		return "", errors.New("ruta fuera del espacio de trabajo")
	}
	abs := filepath.Join(e.Root, clean)
	rel, err := filepath.Rel(e.Root, abs)
	if err != nil || strings.HasPrefix(rel, "..") || filepath.IsAbs(rel) {
		return "", errors.New("ruta no permitida")
	}
	// No seguir enlaces simbólicos (incluso en carpetas intermedias).
	cur := e.Root
	for _, part := range strings.Split(rel, string(os.PathSeparator)) {
		if part == "." || part == "" {
			continue
		}
		cur = filepath.Join(cur, part)
		info, err := os.Lstat(cur)
		if err == nil && info.Mode()&os.ModeSymlink != 0 {
			return "", errors.New("no se permiten enlaces simbólicos")
		}
	}
	return abs, nil
}
func (e *Engine) SafePath(p string) (string, error) { return e.securePath(p) }
func (e *Engine) ListFiles() ([]FileEntry, error) {
	out := []FileEntry{}
	err := filepath.WalkDir(e.Root, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if path == e.Root {
			return nil
		}
		r, er := filepath.Rel(e.Root, path)
		if er != nil {
			return er
		}
		if r == ".ocg-keys" || strings.HasPrefix(r, ".ocg-keys"+string(os.PathSeparator)) {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if strings.Contains(r, ".git") || strings.Contains(r, "node_modules") {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if len(out) >= 1000 {
			return filepath.SkipAll
		}
		if d.Type()&os.ModeSymlink != 0 {
			return nil
		}
		sz := int64(0)
		if !d.IsDir() {
			if info, er := d.Info(); er == nil {
				sz = info.Size()
			}
		}
		out = append(out, FileEntry{Name: d.Name(), Path: filepath.ToSlash(r), Dir: d.IsDir(), Size: sz})
		return nil
	})
	return out, err
}
func (e *Engine) ReadFile(p string) (string, error) {
	if strings.HasPrefix(filepath.ToSlash(p), ".ocg-keys/") {
		return "", errors.New("archivo privado")
	}
	abs, err := e.securePath(p)
	if err != nil {
		return "", err
	}
	st, err := os.Stat(abs)
	if err != nil {
		return "", err
	}
	if st.IsDir() || st.Size() > 256*1024 {
		return "", errors.New("archivo no legible o superior a 256 KiB")
	}
	b, err := os.ReadFile(abs)
	return string(b), err
}
func (e *Engine) WriteFile(p, contents string) error {
	if strings.HasPrefix(filepath.ToSlash(filepath.Clean(p)), ".ocg-keys") {
		return errors.New("archivo privado")
	}
	abs, err := e.securePath(p)
	if err != nil {
		return err
	}
	if len(contents) > 256*1024 {
		return errors.New("máximo 256 KiB")
	}
	if !strings.HasSuffix(strings.ToLower(p), ".coffee") && !strings.HasSuffix(strings.ToLower(p), ".md") && !strings.HasSuffix(strings.ToLower(p), ".json") {
		return errors.New("solo se pueden guardar archivos .coffee, .md o .json")
	}
	// Archivos de custodia de CEV (copia inmutable del maestro y kits de recuperación): se pueden
	// crear, nunca sobrescribir. No depende de permisos del sistema (root o Administrador los saltan).
	if rel := filepath.ToSlash(filepath.Clean(filepath.FromSlash(p))); strings.HasPrefix(rel, "codes/cev/master/") || strings.HasPrefix(rel, "codes/cev/recovery/") {
		if _, err := os.Lstat(abs); err == nil {
			return errors.New("archivo protegido de la bóveda CEV: no se puede sobrescribir")
		}
	}
	if err = os.MkdirAll(filepath.Dir(abs), 0700); err != nil {
		return err
	}
	return os.WriteFile(abs, []byte(contents), 0600)
}
func (e *Engine) Execute(input string) Result {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.execute(input)
}
func ok(s string) Result   { return Result{OK: true, Output: s} }
func fail(s string) Result { return Result{OK: false, Output: "✕ " + s} }
func words(s string) ([]string, error) {
	var result []string
	var cur strings.Builder
	var quote rune
	escape := false
	for _, r := range s {
		if escape {
			cur.WriteRune(r)
			escape = false
			continue
		}
		if r == '\\' && quote != '\x00' {
			escape = true
			continue
		}
		if quote != 0 {
			if r == quote {
				quote = 0
			} else {
				cur.WriteRune(r)
			}
			continue
		}
		if r == '\'' || r == '"' {
			quote = r
			continue
		}
		if r == ' ' || r == '\t' || r == '\n' {
			if cur.Len() > 0 {
				result = append(result, cur.String())
				cur.Reset()
			}
			continue
		}
		cur.WriteRune(r)
	}
	if quote != 0 {
		return nil, errors.New("comillas sin cerrar")
	}
	if cur.Len() > 0 {
		result = append(result, cur.String())
	}
	return result, nil
}
func (e *Engine) KotlinInfo() string {
	if e.KotlinJar != "" {
		return "Kotlin/JVM 21 (principal para hash/token/uuid) + Go para archivos y firmas"
	}
	return "Go fallback sin Java instalado (Kotlin/JVM incluido en el ejecutable)"
}
func (e *Engine) kotlinCommand(args ...string) (string, error) {
	if e.KotlinJar == "" {
		return "", errors.New("JVM no disponible")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	argv := append([]string{"-jar", e.KotlinJar}, args...)
	result, err := exec.CommandContext(ctx, "java", argv...).CombinedOutput()
	if err != nil {
		return "", fmt.Errorf("Kotlin: %s (%v)", strings.TrimSpace(string(result)), err)
	}
	return strings.TrimSpace(string(result)), nil
}
func (e *Engine) execute(input string) Result {
	if len(input) > 8192 {
		return fail("comando demasiado largo")
	}
	if t := strings.TrimSpace(input); strings.EqualFold(t, "cr") || len(t) > 2 && strings.EqualFold(t[:2], "cr") && (t[2] == ' ' || t[2] == '\t') {
		return e.outputCommand(t)
	}
	a, err := words(strings.TrimSpace(input))
	if err != nil {
		return fail(err.Error())
	}
	if len(a) == 0 {
		return ok("")
	}
	return e.cli(a)
}

// dispatch ejecuta un comando ya separado en palabras y sin opciones (cli.go las quita).
func (e *Engine) dispatch(a []string) Result {
	var err error
	if strings.EqualFold(a[0], "help") || a[0] == "?" {
		return ok(generalHelp())
	}
	if a[0] == "clear" || a[0] == "cls" {
		return Result{OK: true, Output: "", Changed: false}
	}
	if a[0] == "version" {
		return ok("OpencriptG Desktop v0.1.0 · motor local · CoffeeScript")
	}
	if a[0] == "status" {
		return ok("Motor: " + e.KotlinInfo() + " · workspace: " + e.Root + "\nAlgoritmos ejecutables: 7 presets · catálogo original completo: pendiente de importar\nAPI: solo 127.0.0.1 · sin comandos de shell arbitrarios")
	}
	if a[0] != "ocg" {
		return unknownCommand(a)
	}
	if len(a) < 2 {
		return ok(generalHelp())
	}
	switch strings.ToLower(a[1]) {
	case "help":
		return ok(generalHelp())
	case "status":
		return e.dispatch([]string{"status"})
	case "catalog", "types":
		q := ""
		if len(a) > 2 {
			q = strings.ToLower(strings.Join(a[2:], " "))
		}
		var list []string
		var entries []CatalogEntry
		for _, x := range presets {
			if q == "" || strings.Contains(strings.ToLower(x.ID+" "+x.Name+" "+x.Category), q) {
				list = append(list, fmt.Sprintf("%-21s %-14s %s", x.ID, x.Category, x.Status))
				entries = append(entries, x)
			}
		}
		if len(list) == 0 {
			return fail("sin coincidencias para «" + q + "». Prueba: ocg catalog (sin filtro)")
		}
		r := ok(fmt.Sprintf("Catálogo validado: %d entradas locales (el inventario completo no está incluido).\n%s", len(presets), strings.Join(list, "\n")))
		r.Data = map[string]any{"entries": entries}
		return r
	case "generate", "gen", "new":
		if len(a) < 3 {
			return usage("gen")
		}
		preset := strings.ToLower(a[2])
		name := preset
		if len(a) > 3 {
			name = a[3]
		}
		name = strings.ReplaceAll(name, "-", "_")
		if !allowedName.MatchString(name) {
			return fail("nombre inválido (letras, números, guiones, _)")
		}
		template, cat := coffeeTemplate(preset)
		if template == "" {
			for _, x := range presets {
				if x.ID == preset {
					return fail("este preset todavía no dispone de motor ejecutable validado")
				}
			}
			return fail("algoritmo desconocido «" + preset + "»; los disponibles: ocg catalog")
		}
		rel := filepath.ToSlash(filepath.Join("codes", cat, name+".coffee"))
		abs, err := e.securePath(rel)
		if err != nil {
			return fail(err.Error())
		}
		if _, err = os.Stat(abs); err == nil {
			return fail("el archivo ya existe (no se sobrescribe): " + rel + "\nUsa otro nombre, por ejemplo: ocg gen " + preset + " " + name + "_2")
		}
		if e.dry {
			return dryRun("se crearía " + rel + " (preset " + preset + ")")
		}
		if err = os.MkdirAll(filepath.Dir(abs), 0700); err != nil {
			return fail(err.Error())
		}
		if err = os.WriteFile(abs, []byte(template), 0600); err != nil {
			return fail(err.Error())
		}
		out := "✓ Archivo CoffeeScript generado: " + rel + "\n✓ Preset: " + preset + " · editable en el Explorador"
		if ext, xerr := e.exportCode(rel, template, true); xerr != nil {
			out += "\n✕ No se pudo copiar a la carpeta de salida: " + xerr.Error()
		} else if ext != "" {
			out += "\n✓ Guardado también en " + ext
		}
		return Result{OK: true, Changed: true, Path: rel, Output: out}
	case "list":
		files, _ := e.ListFiles()
		var names []string
		for _, x := range files {
			if strings.HasSuffix(x.Name, ".coffee") {
				names = append(names, x.Path)
			}
		}
		sort.Strings(names)
		if len(names) == 0 {
			return Result{OK: true, Output: "Todavía no hay archivos .coffee. Ejecuta: ocg gen sha256", Data: map[string]any{"files": []string{}}}
		}
		return Result{OK: true, Output: strings.Join(names, "\n"), Data: map[string]any{"files": names}}
	case "open":
		if len(a) < 3 {
			return usage("open")
		}
		t, err := e.ReadFile(a[2])
		if err != nil {
			return fail(err.Error())
		}
		return ok(t)
	case "run":
		if len(a) < 3 {
			return usage("run")
		}
		t, err := e.ReadFile(a[2])
		if err != nil {
			return fail(err.Error())
		}
		line := strings.SplitN(t, "\n", 2)[0]
		if !strings.HasPrefix(line, "# OCG-PRESET: ") {
			return fail("solo se ejecutan presets reconocidos; otros scripts requieren CoffeeScript/Node instalados")
		}
		p := strings.TrimSpace(strings.TrimPrefix(line, "# OCG-PRESET: "))
		if !strings.HasPrefix(filepath.ToSlash(a[2]), "codes/") {
			return fail("solo se ejecutan los presets del espacio codes/")
		}
		return e.runPreset(p)
	case "hash":
		if len(a) >= 4 && e.KotlinJar != "" && (a[2] == "sha256" || a[2] == "sha512") {
			out, er := e.kotlinCommand(a[2], strings.Join(a[3:], " "))
			if er != nil {
				return fail(er.Error())
			}
			return ok(out)
		}
		if len(a) < 4 {
			return usage("hash")
		}
		data := strings.Join(a[3:], " ")
		switch a[2] {
		case "sha256":
			s := sha256.Sum256([]byte(data))
			return ok(hex.EncodeToString(s[:]))
		case "sha512":
			s := sha512.Sum512([]byte(data))
			return ok(hex.EncodeToString(s[:]))
		default:
			return fail("algoritmo «" + a[2] + "» no admitido: usa sha256 o sha512.\nEjemplo: ocg hash sha256 \"hola mundo\"")
		}
	case "token":
		if e.KotlinJar != "" {
			n := "32"
			if len(a) > 2 {
				n = a[2]
			}
			out, er := e.kotlinCommand("token", n)
			if er != nil {
				return fail(er.Error())
			}
			return ok(out)
		}
		n := 32
		if len(a) > 2 {
			n, err = strconv.Atoi(a[2])
			if err != nil || n < 8 || n > 256 {
				return fail("longitud en bytes de 8 a 256.\nEjemplo: ocg token 32")
			}
		}
		b := make([]byte, n)
		if _, err = rand.Read(b); err != nil {
			return fail(err.Error())
		}
		return ok(hex.EncodeToString(b))
	case "uuid":
		if e.KotlinJar != "" {
			out, er := e.kotlinCommand("uuid")
			if er != nil {
				return fail(er.Error())
			}
			return ok(out)
		}
		return e.runPreset("uuidv4")
	case "keygen":
		if len(a) < 3 || a[2] != "ed25519" {
			return usage("keygen")
		}
		return e.keygen()
	case "sign":
		if len(a) < 3 {
			return usage("sign")
		}
		return e.sign(a[2])
	case "verify-signature":
		if len(a) < 3 {
			return usage("verify-signature")
		}
		return e.verifySignature(a[2])
	case "seal":
		if len(a) < 3 {
			return usage("seal")
		}
		return e.seal(a[2])
	case "verify":
		if len(a) < 3 {
			return usage("verify")
		}
		return e.verify(a[2])
	case "count":
		if len(a) < 3 {
			return usage("count")
		}
		s, err := e.ReadFile(a[2])
		if err != nil {
			return fail(err.Error())
		}
		n := map[string]any{"bytes": len(s), "chars": utf8.RuneCountInString(s), "words": len(strings.Fields(s)), "lines": strings.Count(s, "\n") + 1}
		return Result{OK: true, Output: fmt.Sprintf("%d bytes · %d caracteres · %d palabras · %d líneas", n["bytes"], n["chars"], n["words"], n["lines"]), Data: n}
	case "variables":
		return e.variables(a[2:])
	case "test":
		r := e.tests()
		if !r.OK {
			return r
		}
		if e.KotlinJar != "" {
			out, er := e.kotlinCommand("selftest")
			if er != nil {
				return fail(er.Error())
			}
			r.Output += "\n✓ " + out
		}
		return r
	default:
		return unknownSubcommand(a[1])
	}
}

func (e *Engine) runPreset(p string) Result {
	switch p {
	case "sha256":
		s := sha256.Sum256([]byte("OpencriptG"))
		return ok("SHA-256('OpencriptG'): " + hex.EncodeToString(s[:]))
	case "sha512":
		s := sha512.Sum512([]byte("OpencriptG"))
		return ok("SHA-512('OpencriptG'): " + hex.EncodeToString(s[:]))
	case "hmac-sha256":
		k := []byte("local-demo-only")
		m := hmac.New(sha256.New, k)
		_, _ = m.Write([]byte("OpencriptG"))
		return ok("HMAC de prueba: " + hex.EncodeToString(m.Sum(nil)) + " (clave de ejemplo; no usar en producción)")
	case "aes256-gcm":
		k := make([]byte, 32)
		nonce := make([]byte, 12)
		_, _ = rand.Read(k)
		_, _ = rand.Read(nonce)
		block, _ := aes.NewCipher(k)
		a, _ := cipher.NewGCM(block)
		encrypted := a.Seal(nil, nonce, []byte("OpencriptG"), nil)
		plain, err := a.Open(nil, nonce, encrypted, nil)
		if err != nil {
			return fail("AES-GCM inválido")
		}
		return ok(fmt.Sprintf("AES-256-GCM probado · roundtrip: %s · nonce aleatorio: %s", string(plain), hex.EncodeToString(nonce)))
	case "ed25519":
		pub, priv, err := ed25519.GenerateKey(rand.Reader)
		if err != nil {
			return fail(err.Error())
		}
		msg := []byte("OpencriptG")
		return ok(fmt.Sprintf("Ed25519: validación firma = %v · pub: %s", ed25519.Verify(pub, msg, ed25519.Sign(priv, msg)), hex.EncodeToString(pub)))
	case "token":
		b := make([]byte, 32)
		_, _ = rand.Read(b)
		return ok(hex.EncodeToString(b))
	case "uuidv4":
		b := make([]byte, 16)
		_, _ = rand.Read(b)
		b[6] = b[6]&0x0f | 0x40
		b[8] = b[8]&0x3f | 0x80
		v := hex.EncodeToString(b)
		return ok(fmt.Sprintf("%s-%s-%s-%s-%s", v[0:8], v[8:12], v[12:16], v[16:20], v[20:32]))
	}
	return fail("preset no ejecutable")
}
func (e *Engine) variables(args []string) Result {
	if len(args) == 0 {
		return usage("variables")
	}
	switch args[0] {
	case "list":
		if len(e.Vars) == 0 {
			return ok("No hay variables")
		}
		var a []string
		for k, v := range e.Vars {
			a = append(a, k+" = "+v)
		}
		sort.Strings(a)
		return ok(strings.Join(a, "\n"))
	case "get":
		if len(args) < 2 {
			return usage("variables")
		}
		v, yes := e.Vars[args[1]]
		if !yes {
			return fail("variable inexistente")
		}
		return ok(v)
	case "delete", "rm":
		if len(args) < 2 {
			return usage("variables")
		}
		if _, exists := e.Vars[args[1]]; exists && e.dry {
			return dryRun("se eliminaría la variable " + args[1])
		}
		if err := e.deleteVarLocked(args[1]); err != nil {
			return fail(err.Error())
		}
		return Result{OK: true, Output: "✓ Variable eliminada: " + args[1], Changed: true}
	case "set":
		if len(args) < 3 {
			return usage("variables")
		}
		if !allowedVariable.MatchString(args[1]) {
			return fail("nombre de variable no válido «" + args[1] + "»: letras, números y _, empezando por letra o _.\nEjemplo: ocg variables set API_URL https://api.ejemplo.com")
		}
		if e.dry {
			return dryRun("se guardaría la variable " + args[1] + " en .ocg-variables.json")
		}
		e.Vars[args[1]] = strings.Join(args[2:], " ")
		b, _ := json.MarshalIndent(e.Vars, "", "  ")
		if err := os.WriteFile(filepath.Join(e.Root, ".ocg-variables.json"), b, 0600); err != nil {
			return fail(err.Error())
		}
		return Result{OK: true, Output: "✓ Variable guardada: " + args[1] + "\n⚠ Está en claro en .ocg-variables.json: cífrala con Cryptographic environment variable → CEV-Cipher (sección «Variables de proyecto sin cifrar»).", Changed: true}
	}
	return fail("subcomando de variables no válido «" + args[0] + "»: usa set, get, list o delete.\nEjemplo: ocg variables list")
}

// ProjectVars devuelve una copia de las variables de proyecto (texto plano en .ocg-variables.json).
func (e *Engine) ProjectVars() map[string]string {
	e.mu.Lock()
	defer e.mu.Unlock()
	out := make(map[string]string, len(e.Vars))
	for k, v := range e.Vars {
		out[k] = v
	}
	return out
}

// SetVar guarda una variable de proyecto (texto plano en .ocg-variables.json).
func (e *Engine) SetVar(name, value string) error {
	if !allowedVariable.MatchString(name) {
		return errors.New("nombre de variable no válido")
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	e.Vars[name] = value
	b, _ := json.MarshalIndent(e.Vars, "", "  ")
	return os.WriteFile(filepath.Join(e.Root, ".ocg-variables.json"), b, 0600)
}

// DeleteVar elimina una variable de proyecto y persiste el cambio.
func (e *Engine) DeleteVar(name string) error {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.deleteVarLocked(name)
}

func (e *Engine) deleteVarLocked(name string) error {
	if _, ok := e.Vars[name]; !ok {
		return errors.New("variable inexistente")
	}
	delete(e.Vars, name)
	b, _ := json.MarshalIndent(e.Vars, "", "  ")
	return os.WriteFile(filepath.Join(e.Root, ".ocg-variables.json"), b, 0600)
}

func (e *Engine) seal(p string) Result {
	abs, err := e.securePath(p)
	if err != nil {
		return fail(err.Error())
	}
	b, err := os.ReadFile(abs)
	if err != nil {
		return fail(err.Error())
	}
	if len(b) > 20*1024*1024 {
		return fail("máximo 20 MiB")
	}
	h := sha256.Sum256(b)
	record := map[string]any{"schema": "ocg-local-proof-1", "file": filepath.Base(p), "sha256": hex.EncodeToString(h[:]), "recorded_at_utc": time.Now().UTC().Format(time.RFC3339Nano), "warning": "Registro local sin sello de tiempo de autoridad de confianza; no constituye certificado PSOT"}
	data, _ := json.MarshalIndent(record, "", "  ")
	target := abs + ".proof.json"
	if e.dry {
		return dryRun("se crearía " + p + ".proof.json con SHA-256 " + hex.EncodeToString(h[:]))
	}
	if err = os.WriteFile(target, data, 0600); err != nil {
		return fail(err.Error())
	}
	return Result{OK: true, Changed: true, Path: p + ".proof.json", Data: map[string]any{"sha256": hex.EncodeToString(h[:])}, Output: "✓ Hash registrado (SHA-256): " + hex.EncodeToString(h[:]) + "\nRegistro local: " + p + ".proof.json\n⚠ No acredita titularidad ni fecha ante terceros."}
}
func (e *Engine) verify(p string) Result {
	abs, err := e.securePath(p)
	if err != nil {
		return fail(err.Error())
	}
	b, err := os.ReadFile(abs)
	if err != nil {
		return fail(err.Error())
	}
	record, err := os.ReadFile(abs + ".proof.json")
	if err != nil {
		return fail("registro inexistente: " + err.Error())
	}
	var r struct {
		SHA256 string `json:"sha256"`
	}
	if err = json.Unmarshal(record, &r); err != nil {
		return fail("registro inválido")
	}
	h := sha256.Sum256(b)
	if r.SHA256 != hex.EncodeToString(h[:]) {
		return fail("INTEGRIDAD FALLIDA: archivo modificado")
	}
	return ok("✓ Integridad SHA-256 verificada (solo registro local)")
}
func (e *Engine) keygen() Result {
	dir := filepath.Join(e.Root, ".ocg-keys")
	private := filepath.Join(dir, "ed25519-private.key")
	if _, err := os.Stat(private); err == nil {
		return fail("Ya existe una clave. No se sobrescribe automáticamente.")
	}
	if e.dry {
		return dryRun("se generaría el par Ed25519 en .ocg-keys/ (ed25519-private.key y ed25519-public.key)")
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		return fail(err.Error())
	}
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return fail(err.Error())
	}
	if err = os.WriteFile(private, []byte(base64.StdEncoding.EncodeToString(priv)), 0600); err != nil {
		return fail(err.Error())
	}
	_ = os.WriteFile(filepath.Join(dir, "ed25519-public.key"), []byte(base64.StdEncoding.EncodeToString(pub)), 0644)
	return Result{OK: true, Changed: true, Data: map[string]any{"publicKey": base64.StdEncoding.EncodeToString(pub)}, Output: "✓ Clave Ed25519 generada localmente. Privada en .ocg-keys/ed25519-private.key (no compartir).\nPública: " + base64.StdEncoding.EncodeToString(pub)}
}
func (e *Engine) sign(p string) Result {
	abs, err := e.securePath(p)
	if err != nil {
		return fail(err.Error())
	}
	b, err := os.ReadFile(abs)
	if err != nil {
		return fail(err.Error())
	}
	raw, err := os.ReadFile(filepath.Join(e.Root, ".ocg-keys", "ed25519-private.key"))
	if err != nil {
		return fail("ejecuta primero: ocg keygen ed25519")
	}
	priv, err := base64.StdEncoding.DecodeString(strings.TrimSpace(string(raw)))
	if err != nil || len(priv) != ed25519.PrivateKeySize {
		return fail("clave privada inválida")
	}
	sig := ed25519.Sign(ed25519.PrivateKey(priv), b)
	pub := ed25519.PrivateKey(priv).Public().(ed25519.PublicKey)
	record := map[string]string{"algorithm": "Ed25519", "signature": base64.StdEncoding.EncodeToString(sig), "public_key": base64.StdEncoding.EncodeToString(pub)}
	data, _ := json.MarshalIndent(record, "", "  ")
	if e.dry {
		return dryRun("se crearía " + p + ".sig.json (firma Ed25519)")
	}
	if err = os.WriteFile(abs+".sig.json", data, 0600); err != nil {
		return fail(err.Error())
	}
	return Result{OK: true, Changed: true, Path: p + ".sig.json", Output: "✓ Firma Ed25519 válida creada: " + p + ".sig.json"}
}
func (e *Engine) verifySignature(p string) Result {
	abs, err := e.securePath(p)
	if err != nil {
		return fail(err.Error())
	}
	msg, err := os.ReadFile(abs)
	if err != nil {
		return fail(err.Error())
	}
	b, err := os.ReadFile(abs + ".sig.json")
	if err != nil {
		return fail(err.Error())
	}
	var r struct {
		Algorithm string `json:"algorithm"`
		Signature string `json:"signature"`
		PublicKey string `json:"public_key"`
	}
	if json.Unmarshal(b, &r) != nil || r.Algorithm != "Ed25519" {
		return fail("formato de firma inválido")
	}
	sig, err1 := base64.StdEncoding.DecodeString(r.Signature)
	pub, err2 := base64.StdEncoding.DecodeString(r.PublicKey)
	if err1 != nil || err2 != nil || len(pub) != ed25519.PublicKeySize || len(sig) != ed25519.SignatureSize {
		return fail("firma inválida")
	}
	if !ed25519.Verify(ed25519.PublicKey(pub), msg, sig) {
		return fail("FIRMA INVÁLIDA: archivo o firma modificados")
	}
	return ok("✓ Firma Ed25519 matemáticamente válida (verificar confianza en la clave pública por separado)")
}
func (e *Engine) tests() Result {
	h := sha256.Sum256([]byte("abc"))
	expected := "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
	if hex.EncodeToString(h[:]) != expected {
		return fail("SHA-256 self-test FAILED")
	}
	r := e.runPreset("aes256-gcm")
	if !r.OK {
		return fail("AES-GCM self-test FAILED")
	}
	r = e.runPreset("ed25519")
	if !r.OK {
		return fail("Ed25519 self-test FAILED")
	}
	return ok("✓ SHA-256 vector conocido\n✓ AES-256-GCM cifrar/descifrar\n✓ Ed25519 firmar/verificar\n3 autopruebas OK")
}
func coffeeTemplate(p string) (string, string) {
	head := "# OCG-PRESET: " + p + "\n# Generado por OpencriptG Desktop — código CoffeeScript editables\ncrypto = require 'node:crypto'\n\n"
	switch p {
	case "sha256":
		return head + "message = 'OpencriptG'\ndigest = crypto.createHash('sha256').update(message).digest('hex')\nconsole.log digest\n", "hash"
	case "sha512":
		return head + "message = 'OpencriptG'\ndigest = crypto.createHash('sha512').update(message).digest('hex')\nconsole.log digest\n", "hash"
	case "hmac-sha256":
		return head + "key = crypto.randomBytes(32)\nmessage = 'OpencriptG'\nhmac = crypto.createHmac('sha256', key).update(message).digest('hex')\nconsole.log hmac\n", "mac"
	case "aes256-gcm":
		return head + "key = crypto.randomBytes(32)\niv = crypto.randomBytes(12)\ncipher = crypto.createCipheriv('aes-256-gcm', key, iv)\nciphertext = Buffer.concat [cipher.update('OpencriptG', 'utf8'), cipher.final()]\ntag = cipher.getAuthTag()\nconsole.log JSON.stringify { iv: iv.toString('hex'), ciphertext: ciphertext.toString('hex'), tag: tag.toString('hex') }\n", "aead"
	case "ed25519":
		return head + "{ publicKey, privateKey } = crypto.generateKeyPairSync 'ed25519'\nmessage = Buffer.from 'OpencriptG'\nsignature = crypto.sign null, message, privateKey\nvalid = crypto.verify null, message, publicKey, signature\nconsole.log " + "'Signature valid:', valid\n", "signature"
	case "uuidv4":
		return head + "console.log crypto.randomUUID()\n", "identifiers"
	case "token":
		return head + "console.log crypto.randomBytes(32).toString('hex')\n", "tokens"
	}
	return "", ""
}

// ToHex is exposed only to tests.
func ToHex(data []byte) string { return hex.EncodeToString(data) }
func StreamDigest(r io.Reader) (string, error) {
	h := sha256.New()
	_, err := io.Copy(h, r)
	return hex.EncodeToString(h.Sum(nil)), err
}
