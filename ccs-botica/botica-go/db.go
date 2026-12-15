package main

import (
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"time"

	_ "modernc.org/sqlite"
)

type BoticaDB struct {
	mu   sync.RWMutex
	db   *sql.DB
	path string
}

type Capsule struct {
	IPv6         string           `json:"ipv6"`
	Hash         string           `json:"hash"`
	CommitHash   string           `json:"commit_hash"`
	Row          int              `json:"row"`
	Repo         string           `json:"repo"`
	URL          string           `json:"url"`
	Author       string           `json:"author"`
	Subject      string           `json:"subject"`
	EerType      string           `json:"eer_type"`
	Filename     string           `json:"filename"`
	AesGcmHash   string           `json:"aes_gcm_hash"`
	Status       string           `json:"status"`
	Tags         []string         `json:"tags"`
	Description  string           `json:"description"`
	McsiNotes    string           `json:"mcsi_notes"`
	RawCode      string           `json:"raw_code,omitempty"`
	Coffeescript string           `json:"coffeescript,omitempty"`
	CSharp       string           `json:"csharp,omitempty"`
	YAML         string           `json:"yaml,omitempty"`
	Bars         []map[string]any `json:"bars"`
	SHA256       string           `json:"sha256"`
	Verified     bool             `json:"verified"`
	SourceFile   string           `json:"source_file"`
	CreatedAt    string           `json:"created_at"`
	UpdatedAt    string           `json:"updated_at"`
	CodeSize     int              `json:"code_size"`
	Snippet      string           `json:"snippet,omitempty"`
	Diff         map[string]any   `json:"diff,omitempty"`
	Integrity    map[string]any   `json:"integrity,omitempty"`
}

type Formula struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	Description string   `json:"description"`
	CapsuleIDs  []string `json:"capsule_ids"`
	McsiNotes   string   `json:"mcsi_notes"`
	CreatedAt   string   `json:"created_at"`
	UpdatedAt   string   `json:"updated_at"`
}

type AuditEvent struct {
	ID       int64  `json:"id"`
	TS       string `json:"ts"`
	Event    string `json:"event"`
	ClientIP string `json:"client_ip"`
	Detail   string `json:"detail"`
}

func utcNow() string {
	return time.Now().UTC().Format(time.RFC3339Nano)
}

func sha256Text(s string) string {
	h := sha256.Sum256([]byte(s))
	return hex.EncodeToString(h[:])
}

func sanitizeFTS(q string) string {
	fields := strings.Fields(strings.ReplaceAll(q, `"`, " "))
	var out []string
	for _, f := range fields {
		var b strings.Builder
		for _, r := range f {
			if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '_' || r == '-' || r == '.' {
				b.WriteRune(r)
			}
		}
		if b.Len() > 0 {
			out = append(out, `"`+b.String()+`"*`)
		}
	}
	return strings.Join(out, " ")
}

func OpenBoticaDB(path string) (*BoticaDB, error) {
	db, err := sql.Open("sqlite", path)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	bdb := &BoticaDB{db: db, path: path}
	if err := bdb.initSchema(); err != nil {
		db.Close()
		return nil, err
	}
	return bdb, nil
}

func (b *BoticaDB) Close() error {
	return b.db.Close()
}

func (b *BoticaDB) initSchema() error {
	stmts := []string{
		`PRAGMA journal_mode=WAL;`,
		`PRAGMA busy_timeout=5000;`,
		`CREATE TABLE IF NOT EXISTS capsules (
			ipv6 TEXT PRIMARY KEY,
			hash TEXT NOT NULL,
			commit_hash TEXT NOT NULL DEFAULT '',
			row_num INTEGER NOT NULL DEFAULT 1,
			repo TEXT NOT NULL DEFAULT 'local',
			url TEXT NOT NULL DEFAULT '',
			author TEXT NOT NULL DEFAULT 'unknown',
			subject TEXT NOT NULL DEFAULT '',
			eer_type TEXT NOT NULL DEFAULT 'commit',
			filename TEXT NOT NULL DEFAULT 'commit.coffee',
			aes_gcm_hash TEXT NOT NULL DEFAULT '',
			status TEXT NOT NULL DEFAULT 'borrador',
			tags_json TEXT NOT NULL DEFAULT '[]',
			description TEXT NOT NULL DEFAULT '',
			mcsi_notes TEXT NOT NULL DEFAULT '',
			raw_code TEXT NOT NULL DEFAULT '',
			coffeescript TEXT NOT NULL DEFAULT '',
			yaml_text TEXT NOT NULL DEFAULT '',
			bars_json TEXT NOT NULL DEFAULT '[]',
			sha256 TEXT NOT NULL DEFAULT '',
			verified INTEGER NOT NULL DEFAULT 0,
			source_file TEXT NOT NULL DEFAULT '',
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL
		);`,
		`CREATE VIRTUAL TABLE IF NOT EXISTS capsules_fts USING fts5(
			ipv6 UNINDEXED, hash, repo, author, subject, eer_type, tags, description, raw_code
		);`,
		`CREATE TABLE IF NOT EXISTS formulas (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			description TEXT NOT NULL DEFAULT '',
			capsule_ids_json TEXT NOT NULL DEFAULT '[]',
			mcsi_notes TEXT NOT NULL DEFAULT '',
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS security_events (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			ts TEXT NOT NULL,
			event TEXT NOT NULL,
			client_ip TEXT NOT NULL,
			detail TEXT NOT NULL DEFAULT ''
		);`,
		`CREATE TABLE IF NOT EXISTS workspace_state (
			key TEXT PRIMARY KEY,
			value_json TEXT NOT NULL,
			updated_at TEXT NOT NULL
		);`,
	}
	for _, s := range stmts {
		if _, err := b.db.Exec(s); err != nil {
			return err
		}
	}
	// Migración idempotente para bases existentes sin columna csharp_code
	_, _ = b.db.Exec(`ALTER TABLE capsules ADD COLUMN csharp_code TEXT NOT NULL DEFAULT '';`)
	return nil
}

func (b *BoticaDB) syncFTSLocked(ipv6 string) {
	_, _ = b.db.Exec(`DELETE FROM capsules_fts WHERE ipv6 = ?`, ipv6)
	var hash, repo, author, subject, eerType, tagsJSON, desc, rawCode, coffee string
	err := b.db.QueryRow(
		`SELECT hash, repo, author, subject, eer_type, tags_json, description, raw_code, coffeescript FROM capsules WHERE ipv6 = ?`,
		ipv6,
	).Scan(&hash, &repo, &author, &subject, &eerType, &tagsJSON, &desc, &rawCode, &coffee)
	if err != nil {
		return
	}
	var tags []string
	_ = json.Unmarshal([]byte(tagsJSON), &tags)
	code := rawCode
	if code == "" {
		code = coffee
	}
	_, _ = b.db.Exec(
		`INSERT INTO capsules_fts (ipv6, hash, repo, author, subject, eer_type, tags, description, raw_code) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		ipv6, hash, repo, author, subject, eerType, strings.Join(tags, " "), desc, code,
	)
}

func scanCapsuleRow(scanner interface{ Scan(dest ...any) error }, includeHeavy bool) (Capsule, error) {
	var c Capsule
	var tagsJSON, barsJSON, rawCode, coffee, csharpCode, yamlText string
	var verified int
	err := scanner.Scan(
		&c.IPv6, &c.Hash, &c.CommitHash, &c.Row, &c.Repo, &c.URL, &c.Author, &c.Subject,
		&c.EerType, &c.Filename, &c.AesGcmHash, &c.Status, &tagsJSON, &c.Description,
		&c.McsiNotes, &rawCode, &coffee, &csharpCode, &yamlText, &barsJSON, &c.SHA256, &verified,
		&c.SourceFile, &c.CreatedAt, &c.UpdatedAt,
	)
	if err != nil {
		return c, err
	}
	c.Verified = verified != 0
	c.Tags = []string{}
	_ = json.Unmarshal([]byte(tagsJSON), &c.Tags)
	c.Bars = []map[string]any{}
	_ = json.Unmarshal([]byte(barsJSON), &c.Bars)
	if rawCode != "" {
		c.CodeSize = len(rawCode)
	} else {
		c.CodeSize = len(coffee)
	}
	if includeHeavy {
		c.RawCode = rawCode
		c.Coffeescript = coffee
		if strings.TrimSpace(csharpCode) == "" {
			c.CSharp = buildCSharpWrapper(c)
		} else {
			c.CSharp = csharpCode
		}
		c.YAML = yamlText
	}
	return c, nil
}

const capsuleCols = `ipv6, hash, commit_hash, row_num, repo, url, author, subject, eer_type, filename, aes_gcm_hash, status, tags_json, description, mcsi_notes, raw_code, coffeescript, csharp_code, yaml_text, bars_json, sha256, verified, source_file, created_at, updated_at`

func (b *BoticaDB) CountCapsules() int {
	b.mu.RLock()
	defer b.mu.RUnlock()
	var n int
	_ = b.db.QueryRow(`SELECT COUNT(*) FROM capsules`).Scan(&n)
	return n
}

func (b *BoticaDB) GetCapsule(key string, includeHeavy bool) (*Capsule, error) {
	b.mu.RLock()
	defer b.mu.RUnlock()
	row := b.db.QueryRow(`SELECT `+capsuleCols+` FROM capsules WHERE ipv6 = ? OR hash = ? OR commit_hash = ? LIMIT 1`, key, key, key)
	c, err := scanCapsuleRow(row, includeHeavy)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &c, nil
}

func (b *BoticaDB) UpsertCapsule(c Capsule) (*Capsule, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	now := utcNow()
	if c.CreatedAt == "" {
		c.CreatedAt = now
	}
	c.UpdatedAt = now
	if c.Status != "borrador" && c.Status != "verificada" && c.Status != "archivada" {
		if c.Verified {
			c.Status = "verificada"
		} else {
			c.Status = "borrador"
		}
	}
	if c.SHA256 == "" {
		if c.RawCode != "" {
			c.SHA256 = sha256Text(c.RawCode)
		} else if c.Coffeescript != "" {
			c.SHA256 = sha256Text(c.Coffeescript)
		} else {
			c.SHA256 = sha256Text(c.YAML)
		}
	}
	tagsBytes, _ := json.Marshal(c.Tags)
	barsBytes, _ := json.Marshal(c.Bars)
	ver := 0
	if c.Verified {
		ver = 1
	}

	if strings.TrimSpace(c.CSharp) == "" {
		c.CSharp = buildCSharpWrapper(c)
	}
	_, err := b.db.Exec(
		`INSERT INTO capsules (`+capsuleCols+`) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT(ipv6) DO UPDATE SET
			hash=excluded.hash, commit_hash=excluded.commit_hash, row_num=excluded.row_num,
			repo=excluded.repo, url=excluded.url, author=excluded.author, subject=excluded.subject,
			eer_type=excluded.eer_type, filename=excluded.filename, aes_gcm_hash=excluded.aes_gcm_hash,
			status=excluded.status, tags_json=excluded.tags_json, description=excluded.description,
			mcsi_notes=excluded.mcsi_notes, raw_code=excluded.raw_code, coffeescript=excluded.coffeescript,
			csharp_code=excluded.csharp_code, yaml_text=excluded.yaml_text, bars_json=excluded.bars_json, sha256=excluded.sha256,
			verified=excluded.verified, source_file=excluded.source_file, updated_at=excluded.updated_at`,
		c.IPv6, c.Hash, c.CommitHash, c.Row, c.Repo, c.URL, c.Author, c.Subject,
		c.EerType, c.Filename, c.AesGcmHash, c.Status, string(tagsBytes), c.Description,
		c.McsiNotes, c.RawCode, c.Coffeescript, c.CSharp, c.YAML, string(barsBytes), c.SHA256, ver,
		c.SourceFile, c.CreatedAt, c.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	b.syncFTSLocked(c.IPv6)
	row := b.db.QueryRow(`SELECT `+capsuleCols+` FROM capsules WHERE ipv6 = ?`, c.IPv6)
	saved, err := scanCapsuleRow(row, true)
	return &saved, err
}

func (b *BoticaDB) ListCapsules(q, repo, author, eerType, status, tag string, limit, offset int) (int, []Capsule, map[string]any, error) {
	b.mu.RLock()
	defer b.mu.RUnlock()
	if limit <= 0 || limit > 500 {
		limit = 200
	}
	if offset < 0 {
		offset = 0
	}
	var where []string
	var args []any
	if repo != "" {
		where = append(where, "c.repo = ?")
		args = append(args, repo)
	}
	if author != "" {
		where = append(where, "c.author = ?")
		args = append(args, author)
	}
	if eerType != "" {
		where = append(where, "c.eer_type = ?")
		args = append(args, eerType)
	}
	if status != "" {
		where = append(where, "c.status = ?")
		args = append(args, status)
	}
	if tag != "" {
		where = append(where, "c.tags_json LIKE ?")
		args = append(args, `%"`+tag+`"%`)
	}
	if fts := sanitizeFTS(q); fts != "" {
		where = append(where, "c.ipv6 IN (SELECT ipv6 FROM capsules_fts WHERE capsules_fts MATCH ?)")
		args = append(args, fts)
	}
	wsql := ""
	if len(where) > 0 {
		wsql = "WHERE " + strings.Join(where, " AND ")
	}
	var total int
	if err := b.db.QueryRow("SELECT COUNT(*) FROM capsules c "+wsql, args...).Scan(&total); err != nil {
		return 0, nil, nil, err
	}
	qArgs := append(append([]any{}, args...), limit, offset)
	rows, err := b.db.Query("SELECT "+capsuleCols+" FROM capsules c "+wsql+" ORDER BY c.updated_at DESC LIMIT ? OFFSET ?", qArgs...)
	if err != nil {
		return 0, nil, nil, err
	}
	defer rows.Close()
	items := []Capsule{}
	for rows.Next() {
		c, err := scanCapsuleRow(rows, false)
		if err == nil {
			items = append(items, c)
		}
	}
	facets := b.facetsLocked()
	return total, items, facets, nil
}

func (b *BoticaDB) facetsLocked() map[string]any {
	distinct := func(col string) []string {
		out := []string{}
		rows, err := b.db.Query(fmt.Sprintf("SELECT DISTINCT %s FROM capsules WHERE %s != '' ORDER BY %s", col, col, col))
		if err != nil {
			return out
		}
		defer rows.Close()
		for rows.Next() {
			var v string
			if rows.Scan(&v) == nil {
				out = append(out, v)
			}
		}
		return out
	}
	statuses := map[string]int{}
	if rows, err := b.db.Query("SELECT status, COUNT(*) FROM capsules GROUP BY status"); err == nil {
		defer rows.Close()
		for rows.Next() {
			var k string
			var v int
			if rows.Scan(&k, &v) == nil {
				statuses[k] = v
			}
		}
	}
	tagSet := map[string]struct{}{}
	if rows, err := b.db.Query("SELECT tags_json FROM capsules"); err == nil {
		defer rows.Close()
		for rows.Next() {
			var tj string
			if rows.Scan(&tj) == nil {
				var ts []string
				_ = json.Unmarshal([]byte(tj), &ts)
				for _, t := range ts {
					if strings.TrimSpace(t) != "" {
						tagSet[strings.TrimSpace(t)] = struct{}{}
					}
				}
			}
		}
	}
	tags := make([]string, 0, len(tagSet))
	for t := range tagSet {
		tags = append(tags, t)
	}
	return map[string]any{
		"repos":     distinct("repo"),
		"authors":   distinct("author"),
		"eer_types": distinct("eer_type"),
		"statuses":  statuses,
		"tags":      tags,
	}
}

func (b *BoticaDB) SearchCapsules(q string, limit int) ([]Capsule, error) {
	b.mu.RLock()
	defer b.mu.RUnlock()
	fts := sanitizeFTS(q)
	if fts == "" {
		return []Capsule{}, nil
	}
	if limit <= 0 || limit > 100 {
		limit = 25
	}
	rows, err := b.db.Query(
		`SELECT c.`+strings.ReplaceAll(capsuleCols, ", ", ", c.")+`, snippet(capsules_fts, 8, '«', '»', '…', 18)
		FROM capsules_fts JOIN capsules c ON c.ipv6 = capsules_fts.ipv6
		WHERE capsules_fts MATCH ? ORDER BY bm25(capsules_fts) LIMIT ?`,
		fts, limit,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Capsule{}
	for rows.Next() {
		var c Capsule
		var tagsJSON, barsJSON, rawCode, coffee, csharpCode, yamlText, snip string
		var verified int
		if err := rows.Scan(
			&c.IPv6, &c.Hash, &c.CommitHash, &c.Row, &c.Repo, &c.URL, &c.Author, &c.Subject,
			&c.EerType, &c.Filename, &c.AesGcmHash, &c.Status, &tagsJSON, &c.Description,
			&c.McsiNotes, &rawCode, &coffee, &csharpCode, &yamlText, &barsJSON, &c.SHA256, &verified,
			&c.SourceFile, &c.CreatedAt, &c.UpdatedAt, &snip,
		); err == nil {
			c.Verified = verified != 0
			_ = json.Unmarshal([]byte(tagsJSON), &c.Tags)
			_ = json.Unmarshal([]byte(barsJSON), &c.Bars)
			c.CodeSize = len(rawCode)
			c.Snippet = snip
			out = append(out, c)
		}
	}
	return out, nil
}

func (b *BoticaDB) UpdateCapsule(key string, patch map[string]any) (*Capsule, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	row := b.db.QueryRow(`SELECT `+capsuleCols+` FROM capsules WHERE ipv6 = ? OR hash = ? LIMIT 1`, key, key)
	cur, err := scanCapsuleRow(row, true)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}

	if v, ok := patch["description"].(string); ok {
		cur.Description = v
	}
	if v, ok := patch["status"].(string); ok && (v == "borrador" || v == "verificada" || v == "archivada") {
		cur.Status = v
	}
	if v, ok := patch["mcsi_notes"].(string); ok {
		cur.McsiNotes = v
	}
	if v, ok := patch["verified"].(bool); ok {
		cur.Verified = v
	}
	if v, ok := patch["tags"].([]any); ok {
		var ts []string
		for _, item := range v {
			if s, ok := item.(string); ok && strings.TrimSpace(s) != "" {
				ts = append(ts, strings.TrimSpace(s))
			}
		}
		cur.Tags = ts
	}
	if v, ok := patch["subject"].(string); ok {
		cur.Subject = v
	}
	if v, ok := patch["repo"].(string); ok && strings.TrimSpace(v) != "" {
		cur.Repo = strings.TrimSpace(v)
	}
	if v, ok := patch["author"].(string); ok && strings.TrimSpace(v) != "" {
		cur.Author = strings.TrimSpace(v)
	}
	if v, ok := patch["eer_type"].(string); ok && strings.TrimSpace(v) != "" {
		cur.EerType = strings.TrimSpace(v)
	}
	codeChanged := false
	if v, ok := patch["raw_code"].(string); ok {
		cur.RawCode = v
		cur.Bars = computeDiffBars(v)
		codeChanged = true
	}
	if v, ok := patch["coffeescript"].(string); ok {
		cur.Coffeescript = v
		codeChanged = true
	}
	if v, ok := patch["csharp"].(string); ok {
		cur.CSharp = v
		codeChanged = true
	}
	if v, ok := patch["yaml"].(string); ok {
		cur.YAML = v
		codeChanged = true
	}
	if codeChanged {
		if cur.RawCode != "" {
			cur.SHA256 = sha256Text(cur.RawCode)
		} else if cur.Coffeescript != "" {
			cur.SHA256 = sha256Text(cur.Coffeescript)
		} else if cur.CSharp != "" {
			cur.SHA256 = sha256Text(cur.CSharp)
		} else {
			cur.SHA256 = sha256Text(cur.YAML)
		}
	}

	tagsBytes, _ := json.Marshal(cur.Tags)
	barsBytes, _ := json.Marshal(cur.Bars)
	ver := 0
	if cur.Verified {
		ver = 1
	}
	cur.UpdatedAt = utcNow()
	_, err = b.db.Exec(
		`UPDATE capsules SET description=?, tags_json=?, status=?, mcsi_notes=?, verified=?,
		 subject=?, repo=?, author=?, eer_type=?, raw_code=?, coffeescript=?, csharp_code=?, yaml_text=?,
		 sha256=?, bars_json=?, updated_at=? WHERE ipv6=?`,
		cur.Description, string(tagsBytes), cur.Status, cur.McsiNotes, ver,
		cur.Subject, cur.Repo, cur.Author, cur.EerType, cur.RawCode, cur.Coffeescript, cur.CSharp, cur.YAML,
		cur.SHA256, string(barsBytes), cur.UpdatedAt, cur.IPv6,
	)
	if err != nil {
		return nil, err
	}
	b.syncFTSLocked(cur.IPv6)
	return &cur, nil
}

func (b *BoticaDB) DeleteCapsule(key string) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	var ipv6 string
	if err := b.db.QueryRow(`SELECT ipv6 FROM capsules WHERE ipv6 = ? OR hash = ? LIMIT 1`, key, key).Scan(&ipv6); err != nil {
		return false
	}
	_, _ = b.db.Exec(`DELETE FROM capsules WHERE ipv6 = ?`, ipv6)
	_, _ = b.db.Exec(`DELETE FROM capsules_fts WHERE ipv6 = ?`, ipv6)
	return true
}

func (b *BoticaDB) ListFormulas() ([]Formula, error) {
	b.mu.RLock()
	defer b.mu.RUnlock()
	rows, err := b.db.Query(`SELECT id, name, description, capsule_ids_json, mcsi_notes, created_at, updated_at FROM formulas ORDER BY updated_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Formula{}
	for rows.Next() {
		var f Formula
		var idsJSON string
		if rows.Scan(&f.ID, &f.Name, &f.Description, &idsJSON, &f.McsiNotes, &f.CreatedAt, &f.UpdatedAt) == nil {
			f.CapsuleIDs = []string{}
			_ = json.Unmarshal([]byte(idsJSON), &f.CapsuleIDs)
			out = append(out, f)
		}
	}
	return out, nil
}

func (b *BoticaDB) SaveFormula(f Formula) (Formula, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	now := utcNow()
	if strings.TrimSpace(f.ID) == "" {
		rb := make([]byte, 5)
		_, _ = rand.Read(rb)
		f.ID = "frm-" + hex.EncodeToString(rb)
	}
	if strings.TrimSpace(f.Name) == "" {
		f.Name = "Fórmula sin título"
	}
	if f.CreatedAt == "" {
		f.CreatedAt = now
	}
	f.UpdatedAt = now
	idsBytes, _ := json.Marshal(f.CapsuleIDs)
	_, err := b.db.Exec(
		`INSERT INTO formulas (id, name, description, capsule_ids_json, mcsi_notes, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET name=excluded.name, description=excluded.description,
		capsule_ids_json=excluded.capsule_ids_json, mcsi_notes=excluded.mcsi_notes, updated_at=excluded.updated_at`,
		f.ID, f.Name, f.Description, string(idsBytes), f.McsiNotes, f.CreatedAt, f.UpdatedAt,
	)
	return f, err
}

func (b *BoticaDB) DeleteFormula(id string) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	res, err := b.db.Exec(`DELETE FROM formulas WHERE id = ?`, id)
	if err != nil {
		return false
	}
	n, _ := res.RowsAffected()
	return n > 0
}

func (b *BoticaDB) LogSecurityEvent(event, clientIP, detail string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if len(detail) > 300 {
		detail = detail[:300]
	}
	_, _ = b.db.Exec(`INSERT INTO security_events (ts, event, client_ip, detail) VALUES (?, ?, ?, ?)`, utcNow(), event, clientIP, detail)
	_, _ = b.db.Exec(`DELETE FROM security_events WHERE id NOT IN (SELECT id FROM security_events ORDER BY id DESC LIMIT 200)`)
}

func (b *BoticaDB) GetAuditEvents(limit int) []AuditEvent {
	b.mu.RLock()
	defer b.mu.RUnlock()
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	rows, err := b.db.Query(`SELECT id, ts, event, client_ip, detail FROM security_events ORDER BY id DESC LIMIT ?`, limit)
	if err != nil {
		return []AuditEvent{}
	}
	defer rows.Close()
	out := []AuditEvent{}
	for rows.Next() {
		var e AuditEvent
		if rows.Scan(&e.ID, &e.TS, &e.Event, &e.ClientIP, &e.Detail) == nil {
			out = append(out, e)
		}
	}
	return out
}

func (b *BoticaDB) GetWorkspaceState() (map[string]any, string) {
	b.mu.RLock()
	defer b.mu.RUnlock()
	state := map[string]any{}
	lastUpdated := ""
	rows, err := b.db.Query(`SELECT key, value_json, updated_at FROM workspace_state`)
	if err != nil {
		return state, lastUpdated
	}
	defer rows.Close()
	for rows.Next() {
		var k, raw, ts string
		if rows.Scan(&k, &raw, &ts) == nil {
			var v any
			if json.Unmarshal([]byte(raw), &v) == nil {
				state[k] = v
			}
			if ts > lastUpdated {
				lastUpdated = ts
			}
		}
	}
	return state, lastUpdated
}

func (b *BoticaDB) SaveWorkspaceState(patch map[string]any) (map[string]any, string, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	now := utcNow()
	for k, v := range patch {
		k = strings.TrimSpace(k)
		if k == "" || len(k) > 64 {
			continue
		}
		raw, err := json.Marshal(v)
		if err != nil || len(raw) > 256*1024 {
			continue
		}
		if _, err := b.db.Exec(
			`INSERT INTO workspace_state (key, value_json, updated_at) VALUES (?, ?, ?)
			ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at`,
			k, string(raw), now,
		); err != nil {
			return nil, now, err
		}
	}
	state := map[string]any{}
	rows, err := b.db.Query(`SELECT key, value_json FROM workspace_state`)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var k, raw string
			if rows.Scan(&k, &raw) == nil {
				var v any
				if json.Unmarshal([]byte(raw), &v) == nil {
					state[k] = v
				}
			}
		}
	}
	return state, now, nil
}
