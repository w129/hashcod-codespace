// Package cev implementa CEV — Cryptographic Environment Variable — en OpencriptG.
//
// Núcleo de seguridad (CEV-Key, CEV-Cipher, CEV-Verify), solo con primitivas estándar de la
// biblioteca de Go (crypto/hmac, crypto/sha256, crypto/aes, crypto/cipher):
//
//	K_M  = HKDF-SHA256(IKM = bytes del código maestro, sal_bóveda, "CEV/1|master", 32)
//	K_i  = HKDF-SHA256(K_M, s_i, info_i(purpose=cipher),   32)     → cifrado
//	K_Ai = HKDF-SHA256(K_M, s_i, info_i(purpose=analysis), 32)     → análisis (clave separada)
//	(C_i, T_i) = AES-256-GCM.Enc(K_i, N_i, M_i, A_i)              (NIST SP 800-38D)
//	Dec(...) = M_i si la etiqueta es válida, ⊥ si no
//
// Los subsistemas de análisis (Basis, Geometry, Spectrum, Statistics) trabajan sobre
// B = HMAC_{K_A}(A ‖ N ‖ C ‖ T) y nunca sobre el secreto ni sobre K_i.
package cev

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strings"
	"time"
)

const Protocol = "CEV/1"

// ── HKDF (RFC 5869) y HMAC ──

func hmacSHA256(key []byte, parts ...[]byte) []byte {
	m := hmac.New(sha256.New, key)
	for _, p := range parts {
		m.Write(p)
	}
	return m.Sum(nil)
}

// HKDF devuelve (PRK, OKM) según RFC 5869 con SHA-256.
func HKDF(ikm, salt, info []byte, L int) ([]byte, []byte) {
	if len(salt) == 0 {
		salt = make([]byte, sha256.Size)
	}
	prk := hmacSHA256(salt, ikm)
	var okm, t []byte
	for i := byte(1); len(okm) < L; i++ {
		t = hmacSHA256(prk, t, info, []byte{i})
		okm = append(okm, t...)
	}
	return prk, okm[:L]
}

func Info(project, env, name string, version int, purpose string) string {
	return fmt.Sprintf("CEV/1|project=%s|env=%s|var=%s|version=%d|purpose=%s", project, env, name, version, purpose)
}

// KeyFP identifica una clave sin revelarla: HMAC(K, "CEV/1|key-fingerprint")[0..8].
func KeyFP(k []byte) string {
	return hex.EncodeToString(hmacSHA256(k, []byte("CEV/1|key-fingerprint"))[:8])
}

func MasterKey(code, salt []byte) []byte {
	_, k := HKDF(code, salt, []byte("CEV/1|master"), 32)
	return k
}

// ── Bóveda ──

type Master struct {
	Source  string `json:"source,omitempty"`  // archivo del que se tomó el código (puede cambiar)
	Removed bool   `json:"removed,omitempty"` // el usuario quitó las copias en claro del disco
	CodeID  string `json:"codeId"`
	Variant string `json:"variant"`
	Label   string `json:"label"`
	File    string `json:"file"`
	Salt    string `json:"salt"`
	FP      string `json:"fp"`
	Bytes   int    `json:"bytes"`
}

type RecoveryRef struct {
	File    string `json:"file"`
	Created string `json:"created"`
}

type Record struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Project     string `json:"project"`
	Env         string `json:"env"`
	Version     int    `json:"version"`
	Status      string `json:"status"`
	Salt        string `json:"salt"`
	Nonce       string `json:"nonce"`
	CT          string `json:"ct"`
	Tag         string `json:"tag"`
	AAD         string `json:"aad"`
	KeyFP       string `json:"keyFp"`
	Created     string `json:"created"`
	RotatedFrom string `json:"rotatedFrom,omitempty"`
	Size        int    `json:"size"`
}

type Audit struct {
	TS      string `json:"ts"`
	Action  string `json:"action"`
	Record  string `json:"record,omitempty"`
	Name    string `json:"name,omitempty"`
	Project string `json:"project,omitempty"`
	Env     string `json:"env,omitempty"`
	Version int    `json:"version,omitempty"`
	Prev    string `json:"prev"`
	Hash    string `json:"hash"`
}

type Store struct {
	Protocol string        `json:"protocol"`
	Created  string        `json:"created"`
	Master   Master        `json:"master"`
	Records  []Record      `json:"records"`
	Recovery []RecoveryRef `json:"recovery,omitempty"`
	Audit    []Audit       `json:"audit"`
}

var (
	reName = regexp.MustCompile(`^[A-Z_][A-Z0-9_]{0,63}$`)
	reTag  = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]{0,31}$`)
)

const MaxValue = 32 * 1024

func rnd(n int) []byte {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic("CSPRNG no disponible: " + err.Error()) // sin aleatoriedad segura no se puede continuar
	}
	return b
}

func now() string { return time.Now().UTC().Format(time.RFC3339Nano) }

// NewStore crea una bóveda vinculada a un código maestro.
func NewStore(code []byte, m Master) (*Store, []byte, error) {
	if len(code) < 16 {
		return nil, nil, errors.New("el código maestro debe aportar al menos 16 bytes (128 bits); usa p. ej. «AES-256 Key»")
	}
	salt := rnd(32)
	km := MasterKey(code, salt)
	m.Salt, m.FP, m.Bytes = hex.EncodeToString(salt), KeyFP(km), len(code)
	s := &Store{Protocol: Protocol, Created: now(), Master: m}
	s.log(Audit{Action: "init"})
	return s, km, nil
}

// Unlock deriva K_M del código y comprueba su huella.
func (s *Store) Unlock(code []byte) ([]byte, error) {
	salt, err := hex.DecodeString(s.Master.Salt)
	if err != nil {
		return nil, errors.New("bóveda dañada: sal maestra inválida")
	}
	km := MasterKey(code, salt)
	if !hmac.Equal([]byte(KeyFP(km)), []byte(s.Master.FP)) {
		return nil, errors.New("este código no es el maestro de la bóveda (huella distinta)")
	}
	return km, nil
}

func auditHash(a Audit) string {
	a.Hash = ""
	b, _ := json.Marshal(a)
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}

// Log añade una entrada a la auditoría encadenada.
func (s *Store) Log(action string) { s.log(Audit{Action: action}) }

func (s *Store) log(a Audit) {
	a.TS = now()
	a.Prev = strings.Repeat("0", 64)
	if n := len(s.Audit); n > 0 {
		a.Prev = s.Audit[n-1].Hash
	}
	a.Hash = auditHash(a)
	s.Audit = append(s.Audit, a)
}

// AuditOK verifica la cadena de hashes del registro de auditoría (detecta borrados o ediciones).
func (s *Store) AuditOK() (bool, int) {
	prev := strings.Repeat("0", 64)
	for i, a := range s.Audit {
		if a.Prev != prev || auditHash(a) != a.Hash {
			return false, i
		}
		prev = a.Hash
	}
	return true, -1
}

// AAD canónico: JSON con claves ordenadas de los metadatos autenticados.
func AAD(r Record) string {
	m := map[string]any{"protocol": Protocol, "id": r.ID, "project": r.Project, "env": r.Env, "name": r.Name, "version": r.Version}
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var b strings.Builder
	b.WriteByte('{')
	for i, k := range keys {
		if i > 0 {
			b.WriteByte(',')
		}
		kb, _ := json.Marshal(k)
		vb, _ := json.Marshal(m[k])
		b.Write(kb)
		b.WriteByte(':')
		b.Write(vb)
	}
	b.WriteByte('}')
	return b.String()
}

func Keys(km []byte, r Record) (ki, ka []byte, err error) {
	salt, err := hex.DecodeString(r.Salt)
	if err != nil || len(salt) != 32 {
		return nil, nil, errors.New("sal de registro inválida")
	}
	_, ki = HKDF(km, salt, []byte(Info(r.Project, r.Env, r.Name, r.Version, "cipher")), 32)
	_, ka = HKDF(km, salt, []byte(Info(r.Project, r.Env, r.Name, r.Version, "analysis")), 32)
	return ki, ka, nil
}

func gcm(k []byte) (cipher.AEAD, error) {
	b, err := aes.NewCipher(k)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(b)
}

// Set cifra una variable. Si ya existe activa con el mismo proyecto/entorno/nombre, se rota:
// la versión anterior se retira y la nueva usa versión + 1, sal, clave y nonce nuevos.
func (s *Store) Set(km []byte, project, env, name string, value []byte) (Record, error) {
	switch {
	case !reName.MatchString(name):
		return Record{}, errors.New("nombre de variable: MAYÚSCULAS, dígitos y _ (p. ej. DATABASE_PASSWORD)")
	case !reTag.MatchString(project) || !reTag.MatchString(env):
		return Record{}, errors.New("proyecto y entorno: minúsculas, dígitos, . _ - (p. ej. hashcod / production)")
	case len(value) == 0 || len(value) > MaxValue:
		return Record{}, fmt.Errorf("el valor debe tener entre 1 y %d bytes", MaxValue)
	}
	r := Record{ID: hex.EncodeToString(rnd(8)), Name: name, Project: project, Env: env, Version: 1, Status: "active", Created: now(), Size: len(value)}
	for i := range s.Records {
		o := &s.Records[i]
		if o.Status == "active" && o.Project == project && o.Env == env && o.Name == name {
			o.Status = "retired"
			r.Version, r.RotatedFrom = o.Version+1, o.ID
		}
	}
	r.Salt = hex.EncodeToString(rnd(32))
	ki, _, err := Keys(km, r)
	if err != nil {
		return Record{}, err
	}
	nonce := rnd(12)
	r.AAD = AAD(r)
	a, err := gcm(ki)
	if err != nil {
		return Record{}, err
	}
	sealed := a.Seal(nil, nonce, value, []byte(r.AAD))
	r.Nonce, r.CT, r.Tag = hex.EncodeToString(nonce), hex.EncodeToString(sealed[:len(sealed)-16]), hex.EncodeToString(sealed[len(sealed)-16:])
	r.KeyFP = KeyFP(ki)
	s.Records = append(s.Records, r)
	act := "set"
	if r.RotatedFrom != "" {
		act = "rotate"
	}
	s.log(Audit{Action: act, Record: r.ID, Name: name, Project: project, Env: env, Version: r.Version})
	return r, nil
}

func (s *Store) Find(id string) (*Record, error) {
	for i := range s.Records {
		if s.Records[i].ID == id {
			return &s.Records[i], nil
		}
	}
	return nil, errors.New("variable no encontrada")
}

// Open descifra y autentica. flip ≥ 0 altera ese bit del texto cifrado (demostración de integridad).
func Open(km []byte, r Record, flip int) ([]byte, error) {
	ki, _, err := Keys(km, r)
	if err != nil {
		return nil, err
	}
	if AAD(r) != r.AAD {
		return nil, errors.New("⊥ metadatos alterados: el AAD no corresponde al registro")
	}
	nonce, e1 := hex.DecodeString(r.Nonce)
	ct, e2 := hex.DecodeString(r.CT)
	tag, e3 := hex.DecodeString(r.Tag)
	if e1 != nil || e2 != nil || e3 != nil || len(nonce) != 12 || len(tag) != 16 {
		return nil, errors.New("⊥ registro con campos dañados")
	}
	if flip >= 0 && len(ct) > 0 {
		ct[(flip/8)%len(ct)] ^= 1 << (7 - uint(flip%8))
	}
	a, err := gcm(ki)
	if err != nil {
		return nil, err
	}
	pt, err := a.Open(nil, nonce, append(ct, tag...), []byte(r.AAD))
	if err != nil {
		return nil, errors.New("⊥ autenticación AES-GCM fallida: el texto cifrado, la etiqueta o los metadatos fueron modificados")
	}
	return pt, nil
}

func (s *Store) Reveal(km []byte, id string) ([]byte, error) {
	r, err := s.Find(id)
	if err != nil {
		return nil, err
	}
	pt, err := Open(km, *r, -1)
	if err == nil {
		s.log(Audit{Action: "reveal", Record: r.ID, Name: r.Name, Project: r.Project, Env: r.Env, Version: r.Version})
	}
	return pt, err
}

func (s *Store) Retire(id string) error {
	r, err := s.Find(id)
	if err != nil {
		return err
	}
	if r.Status == "retired" {
		return errors.New("la variable ya estaba retirada")
	}
	r.Status = "retired"
	s.log(Audit{Action: "retire", Record: r.ID, Name: r.Name, Project: r.Project, Env: r.Env, Version: r.Version})
	return nil
}

// AnalysisBytes: B = HMAC_{K_A}(A‖N‖C‖T) ‖ HMAC_{K_A}(A‖N‖C‖T‖u32be(1)) ‖ … hasta n bytes.
// El primer bloque es exactamente la definición del modelo CEV.
func AnalysisBytes(ka []byte, r Record, n int) ([]byte, error) {
	nonce, e1 := hex.DecodeString(r.Nonce)
	ct, e2 := hex.DecodeString(r.CT)
	tag, e3 := hex.DecodeString(r.Tag)
	if e1 != nil || e2 != nil || e3 != nil {
		return nil, errors.New("registro dañado")
	}
	msg := append(append(append([]byte(r.AAD), nonce...), ct...), tag...)
	out := hmacSHA256(ka, msg)
	for k := uint32(1); len(out) < n; k++ {
		var c [4]byte
		binary.BigEndian.PutUint32(c[:], k)
		out = append(out, hmacSHA256(ka, msg, c[:])...)
	}
	return out[:n], nil
}
