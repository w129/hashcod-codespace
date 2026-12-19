package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Store guarda objetos inmutables por cuenta (instantáneas, deltas, manifiestos), el puntero HEAD de cada cuenta y la
// bandeja de salida (outbox) que llena PHP cuando Hashcod Send entrega un código.
type Store interface {
	Get(ctx context.Context, acct, key string) ([]byte, error)
	Put(ctx context.Context, acct, key string, val []byte) error
	Delete(ctx context.Context, acct, key string) error
	List(ctx context.Context, acct, prefix string) ([]string, error)
	Head(ctx context.Context, acct string) (string, error)
	// SwapHead cambia HEAD de old a new solo si sigue en old (comparar e intercambiar): así dos escrituras a la vez nunca
	// se pisan; la que pierde vuelve a leer y reintenta.
	SwapHead(ctx context.Context, acct, old, new string) (bool, error)
	// ClaimOutbox reserva hasta n eventos pendientes de la cuenta que ya tocan (next_at <= ahora); otro consumidor no los ve.
	ClaimOutbox(ctx context.Context, acct string, n int) ([]OutboxItem, error)
	AckOutbox(ctx context.Context, acct string, id string) error
	RetryOutbox(ctx context.Context, acct string, id string, attempts int, nextAt time.Time) error
	DeadOutbox(ctx context.Context, acct string, item OutboxItem, reason string) error
	PushOutbox(ctx context.Context, acct, kind, payload string) error
	Close()
}

type OutboxItem struct {
	ID       string
	Kind     string
	Payload  string // cifrado por PHP con la clave de la cuenta
	Attempts int
}

var ErrNotFound = errors.New("not found")

func randID(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// ---- Almacén en disco (sin base de datos: desarrollo y máquinas sin PostgreSQL) ----

type FileStore struct {
	root string
	mu   sync.Mutex // protege el HEAD local (el rename ya es atómico; el mutex hace el comparar-e-intercambiar)
}

func NewFileStore(root string) (*FileStore, error) {
	if err := os.MkdirAll(root, 0o700); err != nil {
		return nil, err
	}
	return &FileStore{root: root}, nil
}

var acctRe = func(a string) bool {
	if len(a) != 32 {
		return false
	}
	for _, c := range a {
		if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f') {
			return false
		}
	}
	return true
}

func validKey(k string) bool {
	if k == "" || len(k) > 200 || strings.Contains(k, "..") || strings.HasPrefix(k, "/") {
		return false
	}
	for _, c := range k {
		if !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '/' || c == '-' || c == '_' || c == '.') {
			return false
		}
	}
	return true
}

func (f *FileStore) path(acct, key string) (string, error) {
	if !acctRe(acct) || !validKey(key) {
		return "", errors.New("clave inválida")
	}
	return filepath.Join(f.root, "acct", acct, filepath.FromSlash(key)), nil
}

func writeAtomic(path string, val []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	tmp := path + ".tmp-" + randID(6)
	if err := os.WriteFile(tmp, val, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func (f *FileStore) Get(_ context.Context, acct, key string) ([]byte, error) {
	p, err := f.path(acct, key)
	if err != nil {
		return nil, err
	}
	b, err := os.ReadFile(p)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, ErrNotFound
	}
	return b, err
}

func (f *FileStore) Put(_ context.Context, acct, key string, val []byte) error {
	p, err := f.path(acct, key)
	if err != nil {
		return err
	}
	return writeAtomic(p, val)
}

func (f *FileStore) Delete(_ context.Context, acct, key string) error {
	p, err := f.path(acct, key)
	if err != nil {
		return err
	}
	if err := os.Remove(p); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}

func (f *FileStore) List(_ context.Context, acct, prefix string) ([]string, error) {
	if !acctRe(acct) {
		return nil, errors.New("cuenta inválida")
	}
	base := filepath.Join(f.root, "acct", acct)
	var out []string
	err := filepath.WalkDir(base, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			if errors.Is(err, fs.ErrNotExist) {
				return nil
			}
			return err
		}
		if d.IsDir() || strings.Contains(d.Name(), ".tmp-") || d.Name() == "HEAD" {
			return nil
		}
		rel, _ := filepath.Rel(base, p)
		rel = filepath.ToSlash(rel)
		if strings.HasPrefix(rel, prefix) {
			out = append(out, rel)
		}
		return nil
	})
	sort.Strings(out)
	return out, err
}

func (f *FileStore) Head(_ context.Context, acct string) (string, error) {
	if !acctRe(acct) {
		return "", errors.New("cuenta inválida")
	}
	b, err := os.ReadFile(filepath.Join(f.root, "acct", acct, "HEAD"))
	if errors.Is(err, fs.ErrNotExist) {
		return "", nil
	}
	return strings.TrimSpace(string(b)), err
}

func (f *FileStore) SwapHead(ctx context.Context, acct, old, new string) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	cur, err := f.Head(ctx, acct)
	if err != nil || cur != old {
		return false, err
	}
	return true, writeAtomic(filepath.Join(f.root, "acct", acct, "HEAD"), []byte(new))
}

// Bandeja de salida en disco: outbox/<cuenta>/<ms>-<aleatorio>.json (lo escribe PHP). Reservar = renombrar a .claimed
// (atómico: entre varios consumidores, solo uno gana el rename).
func (f *FileStore) outboxDir(acct string) string { return filepath.Join(f.root, "outbox", acct) }

type fileOutboxMeta struct {
	Attempts int   `json:"a"`
	NextAt   int64 `json:"n"`
}

func (f *FileStore) ClaimOutbox(_ context.Context, acct string, n int) ([]OutboxItem, error) {
	if !acctRe(acct) {
		return nil, errors.New("cuenta inválida")
	}
	dir := f.outboxDir(acct)
	ents, err := os.ReadDir(dir)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	now := time.Now().UnixMilli()
	var out []OutboxItem
	for _, e := range ents {
		name := e.Name()
		// Un consumidor que se cayó con un evento reservado: pasados 2 minutos el evento vuelve a la cola.
		if strings.HasSuffix(name, ".claimed") {
			if info, err := e.Info(); err == nil && time.Since(info.ModTime()) > 2*time.Minute {
				_ = os.Rename(filepath.Join(dir, name), filepath.Join(dir, strings.TrimSuffix(name, ".claimed")+".json"))
			}
			continue
		}
		if !strings.HasSuffix(name, ".json") || len(out) >= n {
			continue
		}
		id := strings.TrimSuffix(name, ".json")
		attempts, nextAt := 0, int64(0)
		if raw, err := os.ReadFile(filepath.Join(dir, id+".meta")); err == nil {
			parts := strings.SplitN(strings.TrimSpace(string(raw)), " ", 2)
			if len(parts) == 2 {
				attempts, _ = strconv.Atoi(parts[0])
				nextAt, _ = strconv.ParseInt(parts[1], 10, 64)
			}
		}
		if nextAt > now {
			continue
		}
		claimed := filepath.Join(dir, id+".claimed")
		if err := os.Rename(filepath.Join(dir, name), claimed); err != nil {
			continue // otro consumidor ganó
		}
		raw, err := os.ReadFile(claimed)
		if err != nil {
			continue
		}
		kind, payload, _ := strings.Cut(string(raw), "\n")
		out = append(out, OutboxItem{ID: id, Kind: strings.TrimSpace(kind), Payload: strings.TrimSpace(payload), Attempts: attempts})
	}
	return out, nil
}

func (f *FileStore) AckOutbox(_ context.Context, acct, id string) error {
	if !acctRe(acct) || !validKey(id) {
		return errors.New("inválido")
	}
	_ = os.Remove(filepath.Join(f.outboxDir(acct), id+".meta"))
	return os.Remove(filepath.Join(f.outboxDir(acct), id+".claimed"))
}

func (f *FileStore) RetryOutbox(_ context.Context, acct, id string, attempts int, nextAt time.Time) error {
	if !acctRe(acct) || !validKey(id) {
		return errors.New("inválido")
	}
	dir := f.outboxDir(acct)
	if err := os.WriteFile(filepath.Join(dir, id+".meta"), []byte(strconv.Itoa(attempts)+" "+strconv.FormatInt(nextAt.UnixMilli(), 10)), 0o600); err != nil {
		return err
	}
	return os.Rename(filepath.Join(dir, id+".claimed"), filepath.Join(dir, id+".json"))
}

func (f *FileStore) DeadOutbox(ctx context.Context, acct string, item OutboxItem, reason string) error {
	if err := f.Put(ctx, acct, "dlq/"+item.ID, []byte(item.Kind+"\n"+item.Payload+"\n"+reason)); err != nil {
		return err
	}
	return f.AckOutbox(ctx, acct, item.ID)
}

func (f *FileStore) PushOutbox(_ context.Context, acct, kind, payload string) error {
	if !acctRe(acct) {
		return errors.New("cuenta inválida")
	}
	// Orden de llegada: microsegundos con ceros a la izquierda + contador (PHP usa el mismo formato de nombre).
	id := fmt.Sprintf("%016d-%06d%s", time.Now().UnixMicro(), outboxSeq.Add(1)%1000000, randID(3))
	return writeAtomic(filepath.Join(f.outboxDir(acct), id+".json"), []byte(kind+"\n"+payload))
}

func (f *FileStore) Close() {}

var outboxSeq atomic.Int64
