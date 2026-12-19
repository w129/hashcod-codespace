package main

// Tabla versionada de cada cuenta, con las estrategias de ingeniería de datos de las tablas abiertas (Iceberg/Delta):
//
//   - Aislamiento por instantánea: HEAD apunta a un manifiesto inmutable; quien lee toma HEAD una vez y ve un estado entero y
//     coherente, aunque otro escriba a la vez.
//   - Intercambio atómico del puntero: escribir = guardar objetos nuevos y luego cambiar HEAD con comparar-e-intercambiar.
//     Si otro ganó, se vuelve a leer y se reintenta (concurrencia optimista).
//   - Merge-on-Read: cada cambio es un delta pequeño (registro de operaciones); al leer se aplica sobre la instantánea base.
//   - Compactación: con muchos deltas, se escribe una instantánea nueva y el manifiesto queda sin deltas (Copy-on-Write puntual).
//   - Viaje en el tiempo y vuelta atrás: cada manifiesto enlaza al anterior; se puede leer cualquier versión y volver a ella
//     con un manifiesto nuevo (no se borra la historia).
//   - Vacuum: borra lo que ya no alcanza ningún manifiesto retenido.
//   - Cadena de hashes: cada manifiesto firma con SHA-256 al anterior y a sus objetos; un auditor aparte (Java) la verifica.

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"hashcod/notes-engine/codec"
)

const (
	recPage       = 1
	recOp         = 2
	compactAfter  = 16  // deltas por manifiesto antes de compactar
	keepVersions  = 300 // manifiestos que retiene el vacuum
	vacuumMinAge  = 10 * time.Minute
	maxCASRetries = 12
)

type DeltaRef struct {
	ID   string `json:"id"`
	Hash string `json:"hash"`
}

type Manifest struct {
	ID           string     `json:"id"`
	Parent       string     `json:"parent,omitempty"`
	ParentHash   string     `json:"parentHash,omitempty"`
	Seq          int64      `json:"seq"`
	At           int64      `json:"at"`
	Note         string     `json:"note"` // edit | code | compact | rollback | restore
	Snapshot     string     `json:"snapshot,omitempty"`
	SnapshotHash string     `json:"snapshotHash,omitempty"`
	Deltas       []DeltaRef `json:"deltas"`
	Touched      []string   `json:"touched,omitempty"`
	Hash         string     `json:"hash"`
}

// chainHash: exactamente la misma fórmula que NotesAudit.java.
func chainHash(m *Manifest) string {
	hs := make([]string, len(m.Deltas))
	for i, d := range m.Deltas {
		hs[i] = d.Hash
	}
	s := fmt.Sprintf("%s|%d|%d|%s|%s|%s", m.ParentHash, m.Seq, m.At, m.Note, m.SnapshotHash, strings.Join(hs, ","))
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}

func sha(b []byte) string {
	s := sha256.Sum256(b)
	return hex.EncodeToString(s[:])
}

type cached struct {
	head  string
	state *State
}

type Table struct {
	store Store
	mu    sync.Mutex
	cache map[string]cached
	now   func() time.Time
}

func NewTable(s Store) *Table {
	return &Table{store: s, cache: map[string]cached{}, now: time.Now}
}

func objID(t time.Time) string { return strconv.FormatInt(t.UnixMilli(), 10) + "-" + randID(5) }

func (t *Table) putSealed(ctx context.Context, acct string, s *sealer, key string, plain []byte) error {
	return t.store.Put(ctx, acct, key, s.seal(plain, acct+"|"+key))
}

func (t *Table) getSealed(ctx context.Context, acct string, s *sealer, key string) ([]byte, error) {
	blob, err := t.store.Get(ctx, acct, key)
	if err != nil {
		return nil, err
	}
	return s.open(blob, acct+"|"+key)
}

func (t *Table) manifest(ctx context.Context, acct string, s *sealer, id string) (*Manifest, error) {
	raw, err := t.getSealed(ctx, acct, s, "man/"+id)
	if err != nil {
		return nil, err
	}
	var m Manifest
	if err := json.Unmarshal(raw, &m); err != nil {
		return nil, err
	}
	return &m, nil
}

// segmentRecords lee un objeto (instantánea o delta), comprueba su hash contra el manifiesto y su formato (CRC en C).
func (t *Table) segmentRecords(ctx context.Context, acct string, s *sealer, key, want string) ([]codec.Record, error) {
	plain, err := t.getSealed(ctx, acct, s, key)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", key, err)
	}
	if want != "" && sha(plain) != want {
		return nil, fmt.Errorf("%s: el hash no coincide con el manifiesto", key)
	}
	return codec.Decode(plain)
}

// Materialize arma el estado de un manifiesto: instantánea base + deltas en orden (merge-on-read).
func (t *Table) Materialize(ctx context.Context, acct string, s *sealer, m *Manifest) (*State, error) {
	st := newState()
	if m == nil {
		return st, nil
	}
	if m.Snapshot != "" {
		recs, err := t.segmentRecords(ctx, acct, s, "snap/"+m.Snapshot, m.SnapshotHash)
		if err != nil {
			return nil, err
		}
		for _, r := range recs {
			if r.Type != recPage {
				continue
			}
			var p Page
			if err := json.Unmarshal(r.Payload, &p); err != nil {
				return nil, err
			}
			st.Pages[p.ID] = &p
		}
	}
	for _, d := range m.Deltas {
		recs, err := t.segmentRecords(ctx, acct, s, "delta/"+d.ID, d.Hash)
		if err != nil {
			return nil, err
		}
		for _, r := range recs {
			if r.Type != recOp {
				continue
			}
			var op Op
			if err := json.Unmarshal(r.Payload, &op); err != nil {
				return nil, err
			}
			st.Apply(op)
		}
	}
	return st, nil
}

// Load devuelve el manifiesto HEAD y su estado (de la caché si HEAD no cambió). El estado devuelto es solo de lectura.
func (t *Table) Load(ctx context.Context, acct string, s *sealer) (*Manifest, *State, error) {
	head, err := t.store.Head(ctx, acct)
	if err != nil {
		return nil, nil, err
	}
	if head == "" {
		return nil, newState(), nil
	}
	m, err := t.manifest(ctx, acct, s, head)
	if err != nil {
		return nil, nil, err
	}
	t.mu.Lock()
	c, ok := t.cache[acct]
	t.mu.Unlock()
	if ok && c.head == head {
		return m, c.state, nil
	}
	st, err := t.Materialize(ctx, acct, s, m)
	if err != nil {
		return nil, nil, err
	}
	t.remember(acct, head, st)
	return m, st, nil
}

func (t *Table) remember(acct, head string, st *State) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if len(t.cache) >= 256 {
		for k := range t.cache { // desalojo al azar: el orden de los mapas en Go ya es aleatorio
			delete(t.cache, k)
			break
		}
	}
	t.cache[acct] = cached{head: head, state: st}
}

func (t *Table) writeSnapshot(ctx context.Context, acct string, s *sealer, st *State) (string, string, error) {
	ids := make([]string, 0, len(st.Pages))
	for id := range st.Pages {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	recs := make([]codec.Record, 0, len(ids))
	for _, id := range ids {
		raw, _ := json.Marshal(st.Pages[id])
		recs = append(recs, codec.Record{Type: recPage, Payload: raw})
	}
	seg, err := codec.Encode(recs)
	if err != nil {
		return "", "", err
	}
	id := objID(t.now())
	return id, sha(seg), t.putSealed(ctx, acct, s, "snap/"+id, seg)
}

func (t *Table) writeManifest(ctx context.Context, acct string, s *sealer, parent *Manifest, m *Manifest) (bool, error) {
	if parent != nil {
		m.Parent, m.ParentHash, m.Seq = parent.ID, parent.Hash, parent.Seq+1
	} else {
		m.Seq = 1
	}
	m.At = t.now().UnixMilli()
	m.ID = fmt.Sprintf("%012d-%d-%s", m.Seq, m.At, randID(4))
	m.Hash = chainHash(m)
	raw, _ := json.Marshal(m)
	if err := t.putSealed(ctx, acct, s, "man/"+m.ID, raw); err != nil {
		return false, err
	}
	old := ""
	if parent != nil {
		old = parent.ID
	}
	ok, err := t.store.SwapHead(ctx, acct, old, m.ID)
	if err != nil || !ok {
		_ = t.store.Delete(ctx, acct, "man/"+m.ID) // perdió la carrera: este manifiesto nunca fue visible
	}
	return ok, err
}

// ErrConflict: después de varios reintentos otra escritura seguía ganando.
var ErrConflict = errors.New("conflicto de escritura: inténtalo otra vez")

// Commit escribe un cambio. build recibe el estado exacto sobre el que se escribe (una copia) y devuelve las operaciones;
// si otra escritura gana la carrera, build se vuelve a llamar con el estado nuevo.
func (t *Table) Commit(ctx context.Context, acct string, s *sealer, note string, build func(st *State) ([]Op, error)) (*Manifest, *State, error) {
	for attempt := 0; attempt < maxCASRetries; attempt++ {
		if attempt > 0 {
			// Perdió la carrera: espera un poco al azar para no volver a chocar con la misma escritura.
			if err := sleepCtx(ctx, Backoff(2*time.Millisecond, attempt-1, 150*time.Millisecond)); err != nil {
				return nil, nil, err
			}
		}
		head, st, err := t.Load(ctx, acct, s)
		if err != nil {
			return nil, nil, err
		}
		next := st.clone()
		ops, err := build(next.clone())
		if err != nil {
			return nil, nil, err
		}
		if len(ops) == 0 {
			return head, st, nil
		}
		recs := make([]codec.Record, 0, len(ops))
		touched := map[string]bool{}
		now := t.now().UnixMilli()
		for i := range ops {
			ops[i].At = now
			next.Apply(ops[i])
			raw, _ := json.Marshal(ops[i])
			recs = append(recs, codec.Record{Type: recOp, Payload: raw})
			if id := ops[i].Touched(); id != "" {
				touched[id] = true
			}
		}
		m := &Manifest{Note: note}
		for id := range touched {
			m.Touched = append(m.Touched, id)
		}
		sort.Strings(m.Touched)
		var prevDeltas []DeltaRef
		if head != nil {
			m.Snapshot, m.SnapshotHash = head.Snapshot, head.SnapshotHash
			prevDeltas = head.Deltas
		}
		if len(prevDeltas)+1 > compactAfter {
			// Compactación en la misma escritura: instantánea nueva con todo, sin deltas.
			id, h, err := t.writeSnapshot(ctx, acct, s, next)
			if err != nil {
				return nil, nil, err
			}
			m.Snapshot, m.SnapshotHash, m.Deltas = id, h, []DeltaRef{}
		} else {
			seg, err := codec.Encode(recs)
			if err != nil {
				return nil, nil, err
			}
			did := objID(t.now())
			if err := t.putSealed(ctx, acct, s, "delta/"+did, seg); err != nil {
				return nil, nil, err
			}
			m.Deltas = append(append([]DeltaRef{}, prevDeltas...), DeltaRef{ID: did, Hash: sha(seg)})
		}
		ok, err := t.writeManifest(ctx, acct, s, head, m)
		if err != nil {
			return nil, nil, err
		}
		if ok {
			t.remember(acct, m.ID, next)
			return m, next, nil
		}
	}
	return nil, nil, ErrConflict
}

// Compact fuerza una instantánea nueva (la usa el vacuum y la prueba de compactación).
func (t *Table) Compact(ctx context.Context, acct string, s *sealer) (*Manifest, error) {
	for attempt := 0; attempt < maxCASRetries; attempt++ {
		head, st, err := t.Load(ctx, acct, s)
		if err != nil || head == nil || len(head.Deltas) == 0 {
			return head, err
		}
		id, h, err := t.writeSnapshot(ctx, acct, s, st)
		if err != nil {
			return nil, err
		}
		m := &Manifest{Note: "compact", Snapshot: id, SnapshotHash: h, Deltas: []DeltaRef{}}
		ok, err := t.writeManifest(ctx, acct, s, head, m)
		if err != nil {
			return nil, err
		}
		if ok {
			t.remember(acct, m.ID, st)
			return m, nil
		}
	}
	return nil, ErrConflict
}

// Version es una entrada del historial.
type Version struct {
	ID      string   `json:"id"`
	Seq     int64    `json:"seq"`
	At      int64    `json:"at"`
	Note    string   `json:"note"`
	Touched []string `json:"touched,omitempty"`
}

// History recorre la cadena desde HEAD. Con page, solo las versiones que tocaron esa página.
func (t *Table) History(ctx context.Context, acct string, s *sealer, page string, limit int) ([]Version, error) {
	head, err := t.store.Head(ctx, acct)
	if err != nil {
		return nil, err
	}
	var out []Version
	for id, walked := head, 0; id != "" && len(out) < limit && walked < keepVersions; walked++ {
		m, err := t.manifest(ctx, acct, s, id)
		if errors.Is(err, ErrNotFound) {
			break // el vacuum ya recortó lo más viejo
		}
		if err != nil {
			return nil, err
		}
		match := page == ""
		for _, p := range m.Touched {
			if p == page || p == "*" {
				match = true
			}
		}
		if match && m.Note != "compact" {
			out = append(out, Version{ID: m.ID, Seq: m.Seq, At: m.At, Note: m.Note, Touched: m.Touched})
		}
		id = m.Parent
	}
	return out, nil
}

// StateAt: viaje en el tiempo a un manifiesto cualquiera.
func (t *Table) StateAt(ctx context.Context, acct string, s *sealer, manifestID string) (*State, error) {
	if !validKey("man/" + manifestID) {
		return nil, ErrNotFound
	}
	m, err := t.manifest(ctx, acct, s, manifestID)
	if err != nil {
		return nil, err
	}
	return t.Materialize(ctx, acct, s, m)
}

// Rollback vuelve todo el espacio a un manifiesto anterior con un manifiesto nuevo: la historia no se pierde.
func (t *Table) Rollback(ctx context.Context, acct string, s *sealer, manifestID string) (*Manifest, error) {
	target, err := t.manifest(ctx, acct, s, manifestID)
	if err != nil {
		return nil, err
	}
	st, err := t.Materialize(ctx, acct, s, target)
	if err != nil {
		return nil, err
	}
	for attempt := 0; attempt < maxCASRetries; attempt++ {
		head, _, err := t.Load(ctx, acct, s)
		if err != nil {
			return nil, err
		}
		m := &Manifest{Note: "rollback", Snapshot: target.Snapshot, SnapshotHash: target.SnapshotHash,
			Deltas: append([]DeltaRef{}, target.Deltas...), Touched: []string{"*"}}
		ok, err := t.writeManifest(ctx, acct, s, head, m)
		if err != nil {
			return nil, err
		}
		if ok {
			t.remember(acct, m.ID, st)
			return m, nil
		}
	}
	return nil, ErrConflict
}

// Vacuum borra manifiestos más allá de los keep más nuevos y los objetos que ya no alcanza ninguno retenido. Nunca toca
// objetos de menos de vacuumMinAge: podrían ser de una escritura en curso que aún no cambió HEAD.
func (t *Table) Vacuum(ctx context.Context, acct string, s *sealer, keep int) (int, error) {
	head, err := t.store.Head(ctx, acct)
	if err != nil || head == "" {
		return 0, err
	}
	live := map[string]bool{}
	for id, n := head, 0; id != "" && n < keep; n++ {
		m, err := t.manifest(ctx, acct, s, id)
		if errors.Is(err, ErrNotFound) {
			break
		}
		if err != nil {
			return 0, err
		}
		live["man/"+m.ID] = true
		if m.Snapshot != "" {
			live["snap/"+m.Snapshot] = true
		}
		for _, d := range m.Deltas {
			live["delta/"+d.ID] = true
		}
		id = m.Parent
	}
	cutoff := t.now().Add(-vacuumMinAge).UnixMilli()
	removed := 0
	for _, prefix := range []string{"man/", "snap/", "delta/"} {
		keys, err := t.store.List(ctx, acct, prefix)
		if err != nil {
			return removed, err
		}
		for _, k := range keys {
			if live[k] || objAge(k) > cutoff {
				continue
			}
			if err := t.store.Delete(ctx, acct, k); err != nil {
				return removed, err
			}
			removed++
		}
	}
	return removed, nil
}

// objAge saca el momento de creación del nombre del objeto: snap/<ms>-x, delta/<ms>-x, man/<seq>-<ms>-x.
func objAge(k string) int64 {
	_, rest, _ := strings.Cut(k, "/")
	parts := strings.Split(rest, "-")
	i := 0
	if strings.HasPrefix(k, "man/") {
		i = 1
	}
	if len(parts) <= i {
		return 0
	}
	ms, _ := strconv.ParseInt(parts[i], 10, 64)
	return ms
}

// AuditInput arma lo que lee el auditor en Java: una línea por manifiesto y una por objeto con sus bytes en base64, para que
// el auditor calcule los hashes por su cuenta.
func (t *Table) AuditInput(ctx context.Context, acct string, s *sealer, limit int) (string, error) {
	head, err := t.store.Head(ctx, acct)
	if err != nil {
		return "", err
	}
	var b strings.Builder
	seen := map[string]bool{}
	obj := func(kind, id, want string) error {
		key := kind + "/" + id
		if seen[key] {
			return nil
		}
		seen[key] = true
		plain, err := t.getSealed(ctx, acct, s, key)
		if err != nil {
			fmt.Fprintf(&b, "X %s %s %s\n", kind, id, want)
			return nil
		}
		fmt.Fprintf(&b, "O %s %s %s %s\n", kind, id, want, base64.StdEncoding.EncodeToString(plain))
		return nil
	}
	for id, n := head, 0; id != "" && n < limit; n++ {
		m, err := t.manifest(ctx, acct, s, id)
		if errors.Is(err, ErrNotFound) {
			break
		}
		if err != nil {
			return "", err
		}
		hs := make([]string, len(m.Deltas))
		for i, d := range m.Deltas {
			hs[i] = d.Hash
		}
		dl := strings.Join(hs, ",")
		fmt.Fprintf(&b, "M %s %s %s %d %d %s %s %s %s\n", m.ID, orDash(m.Parent), orDash(m.ParentHash), m.Seq, m.At, m.Note,
			orDash(m.SnapshotHash), orDash(dl), m.Hash)
		if m.Snapshot != "" {
			_ = obj("snap", m.Snapshot, m.SnapshotHash)
		}
		for _, d := range m.Deltas {
			_ = obj("delta", d.ID, d.Hash)
		}
		id = m.Parent
	}
	return b.String(), nil
}

func orDash(s string) string {
	if s == "" {
		return "-"
	}
	return s
}
