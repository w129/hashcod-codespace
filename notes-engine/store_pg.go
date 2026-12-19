package main

import (
	"context"
	"errors"
	"sort"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// PgStore guarda todo en PostgreSQL (la misma base que HASHCOD_STATE_DATABASE_URL): así las notas sobreviven a cada
// despliegue en Railway, que borra el disco del contenedor.
type PgStore struct{ db *pgxpool.Pool }

const pgSchema = `
CREATE TABLE IF NOT EXISTS hc_notes_obj (acct TEXT NOT NULL, k TEXT NOT NULL, v BYTEA NOT NULL, created_at BIGINT NOT NULL,
  PRIMARY KEY (acct, k));
CREATE TABLE IF NOT EXISTS hc_notes_head (acct TEXT PRIMARY KEY, manifest TEXT NOT NULL, updated_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS hc_notes_outbox (id BIGSERIAL PRIMARY KEY, acct TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL,
  attempts INT NOT NULL DEFAULT 0, next_at BIGINT NOT NULL DEFAULT 0, claimed_at BIGINT NOT NULL DEFAULT 0, created_at BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS hc_notes_outbox_acct ON hc_notes_outbox (acct, next_at);`

func NewPgStore(ctx context.Context, url string) (*PgStore, error) {
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		return nil, err
	}
	cfg.MaxConns = 6
	db, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, err
	}
	if _, err := db.Exec(ctx, pgSchema); err != nil {
		db.Close()
		return nil, err
	}
	return &PgStore{db: db}, nil
}

func (p *PgStore) Close() { p.db.Close() }

func (p *PgStore) Get(ctx context.Context, acct, key string) ([]byte, error) {
	var v []byte
	err := p.db.QueryRow(ctx, `SELECT v FROM hc_notes_obj WHERE acct=$1 AND k=$2`, acct, key).Scan(&v)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	return v, err
}

func (p *PgStore) Put(ctx context.Context, acct, key string, val []byte) error {
	if !acctRe(acct) || !validKey(key) {
		return errors.New("clave inválida")
	}
	_, err := p.db.Exec(ctx, `INSERT INTO hc_notes_obj (acct,k,v,created_at) VALUES ($1,$2,$3,$4)
		ON CONFLICT (acct,k) DO UPDATE SET v=EXCLUDED.v`, acct, key, val, time.Now().UnixMilli())
	return err
}

func (p *PgStore) Delete(ctx context.Context, acct, key string) error {
	_, err := p.db.Exec(ctx, `DELETE FROM hc_notes_obj WHERE acct=$1 AND k=$2`, acct, key)
	return err
}

func (p *PgStore) List(ctx context.Context, acct, prefix string) ([]string, error) {
	rows, err := p.db.Query(ctx, `SELECT k FROM hc_notes_obj WHERE acct=$1 AND starts_with(k, $2) ORDER BY k`, acct, prefix)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

func (p *PgStore) Head(ctx context.Context, acct string) (string, error) {
	var m string
	err := p.db.QueryRow(ctx, `SELECT manifest FROM hc_notes_head WHERE acct=$1`, acct).Scan(&m)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	}
	return m, err
}

// SwapHead: un solo UPDATE condicional (o un INSERT que solo gana si no había fila) es el intercambio atómico del puntero.
func (p *PgStore) SwapHead(ctx context.Context, acct, old, new string) (bool, error) {
	now := time.Now().UnixMilli()
	if old == "" {
		tag, err := p.db.Exec(ctx, `INSERT INTO hc_notes_head (acct,manifest,updated_at) VALUES ($1,$2,$3) ON CONFLICT (acct) DO NOTHING`, acct, new, now)
		return err == nil && tag.RowsAffected() == 1, err
	}
	tag, err := p.db.Exec(ctx, `UPDATE hc_notes_head SET manifest=$3, updated_at=$4 WHERE acct=$1 AND manifest=$2`, acct, old, new, now)
	return err == nil && tag.RowsAffected() == 1, err
}

// ClaimOutbox: FOR UPDATE SKIP LOCKED es el patrón de consumidores que compiten: varios trabajadores (o réplicas) leen la
// misma cola y cada evento lo toma uno solo. Lo reservado y no confirmado en 2 minutos vuelve a estar disponible.
func (p *PgStore) ClaimOutbox(ctx context.Context, acct string, n int) ([]OutboxItem, error) {
	now := time.Now().UnixMilli()
	rows, err := p.db.Query(ctx, `UPDATE hc_notes_outbox SET claimed_at=$3 WHERE id IN (
		SELECT id FROM hc_notes_outbox WHERE acct=$1 AND next_at<=$3 AND claimed_at < $4 ORDER BY id LIMIT $2 FOR UPDATE SKIP LOCKED)
		RETURNING id, kind, payload, attempts`, acct, n, now, now-120000)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	type row struct {
		id int64
		it OutboxItem
	}
	var got []row
	for rows.Next() {
		var r row
		if err := rows.Scan(&r.id, &r.it.Kind, &r.it.Payload, &r.it.Attempts); err != nil {
			return nil, err
		}
		r.it.ID = strconv.FormatInt(r.id, 10)
		got = append(got, r)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	// RETURNING no respeta el ORDER BY de la subconsulta: se ordena aquí para aplicar los eventos en orden de llegada.
	sort.Slice(got, func(i, j int) bool { return got[i].id < got[j].id })
	out := make([]OutboxItem, len(got))
	for i, r := range got {
		out[i] = r.it
	}
	return out, nil
}

func (p *PgStore) AckOutbox(ctx context.Context, acct, id string) error {
	_, err := p.db.Exec(ctx, `DELETE FROM hc_notes_outbox WHERE acct=$1 AND id=$2`, acct, id)
	return err
}

func (p *PgStore) RetryOutbox(ctx context.Context, acct, id string, attempts int, nextAt time.Time) error {
	_, err := p.db.Exec(ctx, `UPDATE hc_notes_outbox SET attempts=$3, next_at=$4, claimed_at=0 WHERE acct=$1 AND id=$2`, acct, id, attempts, nextAt.UnixMilli())
	return err
}

func (p *PgStore) DeadOutbox(ctx context.Context, acct string, item OutboxItem, reason string) error {
	tx, err := p.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `INSERT INTO hc_notes_obj (acct,k,v,created_at) VALUES ($1,$2,$3,$4) ON CONFLICT (acct,k) DO NOTHING`,
		acct, "dlq/"+item.ID, []byte(item.Kind+"\n"+item.Payload+"\n"+reason), time.Now().UnixMilli()); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM hc_notes_outbox WHERE acct=$1 AND id=$2`, acct, item.ID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (p *PgStore) PushOutbox(ctx context.Context, acct, kind, payload string) error {
	_, err := p.db.Exec(ctx, `INSERT INTO hc_notes_outbox (acct,kind,payload,created_at) VALUES ($1,$2,$3,$4)`, acct, kind, payload, time.Now().UnixMilli())
	return err
}
