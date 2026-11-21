// Package store es la base de datos interna de OpencriptG (solo backend, sin API ni interfaz).
// SQLite en Go puro (modernc.org/sqlite) en .ocg-keys/ocg-data.db. Guarda cada operación de la API
// y todo lo generado (códigos, etiquetas y archivos). El contenido va comprimido y cifrado con
// AES-256-GCM bajo una clave derivada (HKDF) de la clave de datos del code de acceso; las columnas
// en claro son solo metadatos (fecha, ruta, acción, estado, tamaños). Cada evento se encadena con
// SHA-256 al anterior para detectar manipulaciones.
package store

import (
	"bytes"
	"compress/flate"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"sync"
	"time"

	"golang.org/x/crypto/hkdf"
	_ "modernc.org/sqlite"
)

const schemaVersion = "1"

// Event es una operación de la API.
type Event struct {
	TS       time.Time
	Method   string
	Path     string
	Action   string
	Status   int
	MS       int64
	ReqBytes int
	ResBytes int
	Req      json.RawMessage // cuerpo de la petición (ya redactado) o nil
	Res      json.RawMessage // cuerpo de la respuesta o nil
	Note     map[string]any  // datos extra (digests de cuerpos omitidos, etc.)
}

// Code es un código generado.
type Code struct {
	TS    time.Time
	Tool  string
	Type  string
	Label string
	Value string
	Meta  map[string]string
}

// File es un archivo generado por el programa.
type File struct {
	TS   time.Time
	Path string
	Tool string
	Data []byte
}

type job struct {
	sync  chan struct{}
	ev    *Event
	code  *Code
	file  *File
	label *labelJob
}

type labelJob struct {
	ref  string
	ts   time.Time
	json []byte
}

// DB es la base de datos interna.
type DB struct {
	sql    *sql.DB
	key    func() ([]byte, error)
	ch     chan job
	done   chan struct{}
	head   string
	ek     []byte // clave de cifrado derivada (cuando ya hay clave de datos)
	onKey  func()
	keyMu  sync.Mutex
	wmu    sync.Mutex
	closed bool
	mu     sync.Mutex
}

// Open abre (o crea) la base. key devuelve la clave de datos (error mientras está bloqueado).
func Open(path string, key func() ([]byte, error)) (*DB, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return nil, err
	}
	db, err := sql.Open("sqlite", "file:"+filepath.ToSlash(path)+"?_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(ON)")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	stmts := []string{
		`CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
		`CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, ts TEXT NOT NULL, method TEXT NOT NULL, path TEXT NOT NULL, action TEXT NOT NULL,
			status INTEGER NOT NULL, ms INTEGER NOT NULL, req_bytes INTEGER NOT NULL, res_bytes INTEGER NOT NULL, payload BLOB, payload_sha TEXT NOT NULL, chain TEXT NOT NULL)`,
		`CREATE INDEX IF NOT EXISTS events_ts ON events(ts)`,
		`CREATE INDEX IF NOT EXISTS events_path ON events(path, action)`,
		`CREATE TABLE IF NOT EXISTS codes(id INTEGER PRIMARY KEY, ts TEXT NOT NULL, tool TEXT NOT NULL, type TEXT NOT NULL, value_mac TEXT NOT NULL, payload BLOB NOT NULL, UNIQUE(value_mac, tool, type))`,
		`CREATE INDEX IF NOT EXISTS codes_ts ON codes(ts)`,
		`CREATE TABLE IF NOT EXISTS labels(ref TEXT PRIMARY KEY, ts TEXT NOT NULL, payload BLOB NOT NULL)`,
		`CREATE TABLE IF NOT EXISTS files(id INTEGER PRIMARY KEY, ts TEXT NOT NULL, tool TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL, path_mac TEXT NOT NULL, payload BLOB NOT NULL, UNIQUE(sha256, path_mac))`,
	}
	for _, s := range stmts {
		if _, err := db.Exec(s); err != nil {
			db.Close()
			return nil, err
		}
	}
	_, _ = db.Exec(`INSERT OR IGNORE INTO meta(k, v) VALUES('schema', ?), ('created', ?), ('head', '')`, schemaVersion, time.Now().UTC().Format(time.RFC3339))
	d := &DB{sql: db, key: key, ch: make(chan job, 2048), done: make(chan struct{})}
	_ = db.QueryRow(`SELECT v FROM meta WHERE k='head'`).Scan(&d.head)
	go d.writer()
	return d, nil
}

// OnKey registra una función que se ejecuta una vez cuando la clave de datos está disponible (migraciones).
func (d *DB) OnKey(f func()) { d.onKey = f }

func (d *DB) encKey() []byte {
	d.keyMu.Lock()
	defer d.keyMu.Unlock()
	if d.ek != nil {
		return d.ek
	}
	k, err := d.key()
	if err != nil || len(k) != 32 {
		return nil
	}
	ek := make([]byte, 32)
	if _, err := io.ReadFull(hkdf.New(sha256.New, k, []byte("OpencriptG/db/v1"), []byte("payload")), ek); err != nil {
		return nil
	}
	d.ek = ek
	if f := d.onKey; f != nil {
		d.onKey = nil
		go f()
	}
	return ek
}

func (d *DB) seal(aad string, v any) ([]byte, error) {
	ek := d.encKey()
	if ek == nil {
		return nil, errors.New("sin clave")
	}
	raw, err := json.Marshal(v)
	if err != nil {
		return nil, err
	}
	var z bytes.Buffer
	w, _ := flate.NewWriter(&z, flate.BestSpeed)
	_, _ = w.Write(raw)
	_ = w.Close()
	blk, _ := aes.NewCipher(ek)
	g, _ := cipher.NewGCM(blk)
	nonce := make([]byte, g.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	return append(nonce, g.Seal(nil, nonce, z.Bytes(), []byte("OCGDB1|"+aad))...), nil
}

// Open descifra un payload (uso interno y pruebas).
func (d *DB) open(aad string, blob []byte, v any) error {
	ek := d.encKey()
	if ek == nil {
		return errors.New("sin clave")
	}
	blk, _ := aes.NewCipher(ek)
	g, _ := cipher.NewGCM(blk)
	if len(blob) < g.NonceSize() {
		return errors.New("payload corto")
	}
	z, err := g.Open(nil, blob[:g.NonceSize()], blob[g.NonceSize():], []byte("OCGDB1|"+aad))
	if err != nil {
		return err
	}
	raw, err := io.ReadAll(io.LimitReader(flate.NewReader(bytes.NewReader(z)), 256<<20))
	if err != nil {
		return err
	}
	return json.Unmarshal(raw, v)
}

func (d *DB) mac(s string) string {
	ek := d.encKey()
	m := hmac.New(sha256.New, append([]byte("mac|"), ek...))
	m.Write([]byte(s))
	return hex.EncodeToString(m.Sum(nil))
}

// Log encola un evento (no bloquea la petición).
func (d *DB) Log(e Event) { d.push(job{ev: &e}) }

// AddCode encola un código generado.
func (d *DB) AddCode(c Code) { d.push(job{code: &c}) }

// AddFile encola un archivo generado.
func (d *DB) AddFile(f File) { d.push(job{file: &f}) }

// PutLabel guarda (o reemplaza) una etiqueta firmada.
func (d *DB) PutLabel(ref string, signed any) {
	b, err := json.Marshal(signed)
	if err != nil {
		return
	}
	d.push(job{label: &labelJob{ref: ref, ts: time.Now(), json: b}})
}

func (d *DB) push(j job) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.closed {
		return
	}
	select {
	case d.ch <- j:
	default: // cola llena: se escribe en línea para no perder nada
		d.write([]job{j})
	}
}

func (d *DB) writer() {
	defer close(d.done)
	t := time.NewTicker(250 * time.Millisecond)
	defer t.Stop()
	var batch []job
	for {
		select {
		case j, ok := <-d.ch:
			if !ok {
				d.write(batch)
				return
			}
			if j.sync != nil {
				d.write(batch)
				batch = nil
				close(j.sync)
				continue
			}
			batch = append(batch, j)
			if len(batch) >= 64 {
				d.write(batch)
				batch = nil
			}
		case <-t.C:
			if len(batch) > 0 {
				d.write(batch)
				batch = nil
			}
		}
	}
}

func (d *DB) write(batch []job) {
	if len(batch) == 0 {
		return
	}
	d.wmu.Lock()
	defer d.wmu.Unlock()
	tx, err := d.sql.Begin()
	if err != nil {
		return
	}
	for _, j := range batch {
		switch {
		case j.ev != nil:
			d.writeEvent(tx, j.ev)
		case j.code != nil:
			c := j.code
			if d.encKey() == nil || c.Value == "" {
				continue
			}
			mac := d.mac(c.Value)
			blob, err := d.seal("code|"+mac, c)
			if err == nil {
				_, _ = tx.Exec(`INSERT OR IGNORE INTO codes(ts, tool, type, value_mac, payload) VALUES(?,?,?,?,?)`, c.TS.UTC().Format(time.RFC3339Nano), c.Tool, c.Type, mac, blob)
			}
		case j.label != nil:
			if d.encKey() == nil {
				continue
			}
			blob, err := d.seal("label|"+j.label.ref, json.RawMessage(j.label.json))
			if err == nil {
				_, _ = tx.Exec(`INSERT INTO labels(ref, ts, payload) VALUES(?,?,?) ON CONFLICT(ref) DO UPDATE SET ts=excluded.ts, payload=excluded.payload`, j.label.ref, j.label.ts.UTC().Format(time.RFC3339Nano), blob)
			}
		case j.file != nil:
			f := j.file
			if d.encKey() == nil {
				continue
			}
			h := sha256.Sum256(f.Data)
			sum := hex.EncodeToString(h[:])
			pm := d.mac(f.Path)
			blob, err := d.seal("file|"+sum, map[string]any{"path": f.Path, "data": f.Data})
			if err == nil {
				_, _ = tx.Exec(`INSERT OR IGNORE INTO files(ts, tool, size, sha256, path_mac, payload) VALUES(?,?,?,?,?,?)`, f.TS.UTC().Format(time.RFC3339Nano), f.Tool, len(f.Data), sum, pm, blob)
			}
		}
	}
	_, _ = tx.Exec(`UPDATE meta SET v=? WHERE k='head'`, d.head)
	_ = tx.Commit()
}

func (d *DB) writeEvent(tx *sql.Tx, e *Event) {
	ts := e.TS.UTC().Format(time.RFC3339Nano)
	var blob []byte
	if e.Req != nil || e.Res != nil || len(e.Note) > 0 {
		blob, _ = d.seal("event|"+ts+"|"+e.Path, map[string]any{"req": e.Req, "res": e.Res, "note": e.Note})
	}
	ps := ""
	if blob != nil {
		h := sha256.Sum256(blob)
		ps = hex.EncodeToString(h[:])
	}
	ch := sha256.New()
	for _, s := range []string{d.head, ts, e.Method, e.Path, e.Action, itoa(e.Status), ps} {
		ch.Write([]byte(s))
		ch.Write([]byte{0x1f})
	}
	chain := hex.EncodeToString(ch.Sum(nil))
	if _, err := tx.Exec(`INSERT INTO events(ts, method, path, action, status, ms, req_bytes, res_bytes, payload, payload_sha, chain) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
		ts, e.Method, e.Path, e.Action, e.Status, e.MS, e.ReqBytes, e.ResBytes, blob, ps, chain); err == nil {
		d.head = chain
	}
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	neg := n < 0
	if neg {
		n = -n
	}
	var b []byte
	for n > 0 {
		b = append([]byte{byte('0' + n%10)}, b...)
		n /= 10
	}
	if neg {
		b = append([]byte{'-'}, b...)
	}
	return string(b)
}

// Flush0 escribe ya lo que está en cola y espera a que termine (antes de buscar).
func (d *DB) Flush0() {
	c := make(chan struct{})
	d.mu.Lock()
	if d.closed {
		d.mu.Unlock()
		return
	}
	d.ch <- job{sync: c}
	d.mu.Unlock()
	select {
	case <-c:
	case <-time.After(5 * time.Second):
	}
}

// Flush espera a que se escriba lo pendiente (pruebas y cierre).
func (d *DB) Flush() {
	for i := 0; i < 200 && len(d.ch) > 0; i++ {
		time.Sleep(10 * time.Millisecond)
	}
	time.Sleep(300 * time.Millisecond)
}

// Close vacía la cola y cierra la base.
func (d *DB) Close() error {
	d.mu.Lock()
	if d.closed {
		d.mu.Unlock()
		return nil
	}
	d.closed = true
	close(d.ch)
	d.mu.Unlock()
	<-d.done
	return d.sql.Close()
}

// Stats cuenta filas por tabla.
func (d *DB) Stats() map[string]int {
	out := map[string]int{}
	for _, t := range []string{"events", "codes", "labels", "files"} {
		var n int
		_ = d.sql.QueryRow(`SELECT COUNT(*) FROM ` + t).Scan(&n)
		out[t] = n
	}
	return out
}

// VerifyChain recorre los eventos y comprueba la cadena de hashes.
func (d *DB) VerifyChain() (int, error) {
	rows, err := d.sql.Query(`SELECT id, ts, method, path, action, status, payload, payload_sha, chain FROM events ORDER BY id`)
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	prev, n := "", 0
	for rows.Next() {
		var id int64
		var ts, method, p, action, ps, chain string
		var status int
		var blob []byte
		if err := rows.Scan(&id, &ts, &method, &p, &action, &status, &blob, &ps, &chain); err != nil {
			return n, err
		}
		if blob != nil {
			h := sha256.Sum256(blob)
			if hex.EncodeToString(h[:]) != ps {
				return n, errors.New("payload alterado en el evento " + itoa(int(id)))
			}
		}
		ch := sha256.New()
		for _, s := range []string{prev, ts, method, p, action, itoa(status), ps} {
			ch.Write([]byte(s))
			ch.Write([]byte{0x1f})
		}
		if hex.EncodeToString(ch.Sum(nil)) != chain {
			return n, errors.New("cadena rota en el evento " + itoa(int(id)))
		}
		prev = chain
		n++
	}
	return n, rows.Err()
}

// EventPayload descifra el contenido de un evento (pruebas y herramientas internas).
func (d *DB) EventPayload(id int64) (map[string]any, error) {
	var ts, p string
	var blob []byte
	if err := d.sql.QueryRow(`SELECT ts, path, payload FROM events WHERE id=?`, id).Scan(&ts, &p, &blob); err != nil {
		return nil, err
	}
	var v map[string]any
	if blob == nil {
		return nil, nil
	}
	return v, d.open("event|"+ts+"|"+p, blob, &v)
}

// SQL expone la conexión para consultas internas del backend.
func (d *DB) SQL() *sql.DB { return d.sql }

// ── lectura (solo para el buscador interno del backend) ──

// EventRow es un evento descifrado.
type EventRow struct {
	ID       int64
	TS       string
	Method   string
	Path     string
	Action   string
	Status   int
	MS       int64
	ReqBytes int
	ResBytes int
	Payload  map[string]any
}

// CodeRow es un código descifrado.
type CodeRow struct {
	ID   int64
	TS   string
	Code Code
}

// LabelRow es una etiqueta guardada.
type LabelRow struct {
	ID   int64
	Ref  string
	TS   string
	JSON json.RawMessage
}

// FileRow es un archivo guardado.
type FileRow struct {
	ID     int64
	TS     string
	Tool   string
	Size   int
	SHA256 string
	Path   string
	Data   []byte
}

// EventsAfter devuelve los eventos con id > after (con contenido descifrado si hay clave).
func (d *DB) EventsAfter(after int64, limit int) ([]EventRow, error) {
	rows, err := d.sql.Query(`SELECT id, ts, method, path, action, status, ms, req_bytes, res_bytes, payload FROM events WHERE id > ? ORDER BY id LIMIT ?`, after, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []EventRow
	for rows.Next() {
		var e EventRow
		var blob []byte
		if err := rows.Scan(&e.ID, &e.TS, &e.Method, &e.Path, &e.Action, &e.Status, &e.MS, &e.ReqBytes, &e.ResBytes, &blob); err != nil {
			return out, err
		}
		if blob != nil {
			_ = d.open("event|"+e.TS+"|"+e.Path, blob, &e.Payload)
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

// CodesAfter devuelve los códigos con id > after.
func (d *DB) CodesAfter(after int64, limit int) ([]CodeRow, error) {
	rows, err := d.sql.Query(`SELECT id, ts, value_mac, payload FROM codes WHERE id > ? ORDER BY id LIMIT ?`, after, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []CodeRow
	for rows.Next() {
		var c CodeRow
		var mac string
		var blob []byte
		if err := rows.Scan(&c.ID, &c.TS, &mac, &blob); err != nil {
			return out, err
		}
		if d.open("code|"+mac, blob, &c.Code) == nil {
			out = append(out, c)
		}
	}
	return out, rows.Err()
}

// Labels devuelve todas las etiquetas.
func (d *DB) Labels() ([]LabelRow, error) {
	rows, err := d.sql.Query(`SELECT rowid, ref, ts, payload FROM labels ORDER BY ts`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []LabelRow
	for rows.Next() {
		var l LabelRow
		var blob []byte
		if err := rows.Scan(&l.ID, &l.Ref, &l.TS, &blob); err != nil {
			return out, err
		}
		if d.open("label|"+l.Ref, blob, &l.JSON) == nil {
			out = append(out, l)
		}
	}
	return out, rows.Err()
}

// FilesAfter devuelve los archivos con id > after (con su contenido).
func (d *DB) FilesAfter(after int64, limit int) ([]FileRow, error) {
	rows, err := d.sql.Query(`SELECT id, ts, tool, size, sha256, payload FROM files WHERE id > ? ORDER BY id LIMIT ?`, after, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []FileRow
	for rows.Next() {
		var f FileRow
		var blob []byte
		if err := rows.Scan(&f.ID, &f.TS, &f.Tool, &f.Size, &f.SHA256, &blob); err != nil {
			return out, err
		}
		var p struct {
			Path string `json:"path"`
			Data []byte `json:"data"`
		}
		if d.open("file|"+f.SHA256, blob, &p) == nil {
			f.Path, f.Data = p.Path, p.Data
			out = append(out, f)
		}
	}
	return out, rows.Err()
}

// File devuelve un archivo por id.
func (d *DB) File(id int64) (*FileRow, error) {
	r, err := d.FilesAfter(id-1, 1)
	if err != nil || len(r) == 0 || r[0].ID != id {
		return nil, errors.New("archivo no encontrado")
	}
	return &r[0], nil
}

// Size devuelve el tamaño en disco de la base (incluido el registro WAL).
func (d *DB) Size(path string) int64 {
	var n int64
	for _, s := range []string{"", "-wal"} {
		if st, err := os.Stat(path + s); err == nil {
			n += st.Size()
		}
	}
	return n
}

// ── documentos convertidos a Markdown ──

// DocRecord es un documento de la biblioteca (todo su contenido va cifrado).
type DocRecord struct {
	ID       int64           `json:"id"`
	TS       string          `json:"ts"`
	Name     string          `json:"name"`
	Size     int             `json:"size"`
	Format   string          `json:"format"`
	Title    string          `json:"title"`
	Pages    int             `json:"pages"`
	Words    int             `json:"words"`
	Warnings []string        `json:"warnings"`
	FileSHA  string          `json:"fileSha"`
	Markdown string          `json:"markdown"`
	FP       json.RawMessage `json:"fp"`
}

func (d *DB) docsSchema() {
	_, _ = d.sql.Exec(`CREATE TABLE IF NOT EXISTS docs(id INTEGER PRIMARY KEY, ts TEXT NOT NULL, size INTEGER NOT NULL, file_mac TEXT NOT NULL, payload BLOB NOT NULL)`)
	_, _ = d.sql.Exec(`CREATE TABLE IF NOT EXISTS doc_files(id INTEGER PRIMARY KEY, payload BLOB NOT NULL)`)
}

// AddDoc guarda un documento y su archivo original (se escribe ya, no en la cola).
func (d *DB) AddDoc(r DocRecord, orig []byte) (int64, error) {
	d.docsSchema()
	if d.encKey() == nil {
		return 0, errors.New("base bloqueada")
	}
	d.wmu.Lock()
	defer d.wmu.Unlock()
	tx, err := d.sql.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	res, err := tx.Exec(`INSERT INTO docs(ts, size, file_mac, payload) VALUES(?,?,?,x'')`, r.TS, r.Size, d.mac(r.FileSHA))
	if err != nil {
		return 0, err
	}
	id, _ := res.LastInsertId()
	r.ID = id
	blob, err := d.seal("doc|"+itoa(int(id)), r)
	if err != nil {
		return 0, err
	}
	if _, err := tx.Exec(`UPDATE docs SET payload=? WHERE id=?`, blob, id); err != nil {
		return 0, err
	}
	if len(orig) > 0 {
		fb, err := d.seal("docfile|"+itoa(int(id)), orig)
		if err != nil {
			return 0, err
		}
		if _, err := tx.Exec(`INSERT INTO doc_files(id, payload) VALUES(?,?)`, id, fb); err != nil {
			return 0, err
		}
	}
	return id, tx.Commit()
}

// Docs devuelve todos los documentos descifrados.
func (d *DB) Docs() ([]DocRecord, error) {
	d.docsSchema()
	rows, err := d.sql.Query(`SELECT id, payload FROM docs ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []DocRecord
	for rows.Next() {
		var id int64
		var blob []byte
		if err := rows.Scan(&id, &blob); err != nil {
			return out, err
		}
		var r DocRecord
		if d.open("doc|"+itoa(int(id)), blob, &r) == nil {
			r.ID = id
			out = append(out, r)
		}
	}
	return out, rows.Err()
}

// DocFile devuelve el archivo original de un documento.
func (d *DB) DocFile(id int64) ([]byte, error) {
	d.docsSchema()
	var blob []byte
	if err := d.sql.QueryRow(`SELECT payload FROM doc_files WHERE id=?`, id).Scan(&blob); err != nil {
		return nil, errors.New("archivo original no disponible")
	}
	var b []byte
	return b, d.open("docfile|"+itoa(int(id)), blob, &b)
}

// DeleteDoc borra un documento y su archivo.
func (d *DB) DeleteDoc(id int64) error {
	d.docsSchema()
	d.wmu.Lock()
	defer d.wmu.Unlock()
	if _, err := d.sql.Exec(`DELETE FROM doc_files WHERE id=?`, id); err != nil {
		return err
	}
	_, err := d.sql.Exec(`DELETE FROM docs WHERE id=?`, id)
	return err
}

// ── hojas de cálculo (Univer) ──

// SheetRecord es un libro de la herramienta de hojas de cálculo; el libro (formato de Univer) va cifrado.
type SheetRecord struct {
	ID       int64           `json:"id"`
	TS       string          `json:"ts"`
	Created  string          `json:"created"`
	Name     string          `json:"name"`
	Source   string          `json:"source"`
	Sheets   int             `json:"sheets"`
	Cells    int             `json:"cells"`
	SHA      string          `json:"sha"`
	Snapshot json.RawMessage `json:"snapshot,omitempty"`
}

func (d *DB) sheetsSchema() {
	_, _ = d.sql.Exec(`CREATE TABLE IF NOT EXISTS sheets(id INTEGER PRIMARY KEY, ts TEXT NOT NULL, payload BLOB NOT NULL)`)
}

// PutSheet crea (ID 0) o reemplaza un libro y devuelve su ID.
func (d *DB) PutSheet(r SheetRecord) (int64, error) {
	d.sheetsSchema()
	if d.encKey() == nil {
		return 0, errors.New("base bloqueada")
	}
	d.wmu.Lock()
	defer d.wmu.Unlock()
	tx, err := d.sql.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	id := r.ID
	if id == 0 {
		res, err := tx.Exec(`INSERT INTO sheets(ts, payload) VALUES(?, x'')`, r.TS)
		if err != nil {
			return 0, err
		}
		id, _ = res.LastInsertId()
	} else {
		var one int
		if err := tx.QueryRow(`SELECT 1 FROM sheets WHERE id=?`, id).Scan(&one); err != nil {
			return 0, errors.New("hoja no encontrada")
		}
	}
	r.ID = id
	blob, err := d.seal("sheet|"+itoa(int(id)), r)
	if err != nil {
		return 0, err
	}
	if _, err := tx.Exec(`UPDATE sheets SET ts=?, payload=? WHERE id=?`, r.TS, blob, id); err != nil {
		return 0, err
	}
	return id, tx.Commit()
}

// SheetList devuelve los libros sin su contenido, del más reciente al más antiguo.
func (d *DB) SheetList() ([]SheetRecord, error) {
	d.sheetsSchema()
	rows, err := d.sql.Query(`SELECT id, payload FROM sheets ORDER BY ts DESC, id DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []SheetRecord{}
	for rows.Next() {
		var id int64
		var blob []byte
		if err := rows.Scan(&id, &blob); err != nil {
			return out, err
		}
		var r SheetRecord
		if d.open("sheet|"+itoa(int(id)), blob, &r) == nil {
			r.ID, r.Snapshot = id, nil
			out = append(out, r)
		}
	}
	return out, rows.Err()
}

// Sheet devuelve un libro con su contenido.
func (d *DB) Sheet(id int64) (*SheetRecord, error) {
	d.sheetsSchema()
	var blob []byte
	if err := d.sql.QueryRow(`SELECT payload FROM sheets WHERE id=?`, id).Scan(&blob); err != nil {
		return nil, errors.New("hoja no encontrada")
	}
	var r SheetRecord
	if err := d.open("sheet|"+itoa(int(id)), blob, &r); err != nil {
		return nil, err
	}
	r.ID = id
	return &r, nil
}

// DeleteSheet borra un libro.
func (d *DB) DeleteSheet(id int64) error {
	d.sheetsSchema()
	d.wmu.Lock()
	defer d.wmu.Unlock()
	_, err := d.sql.Exec(`DELETE FROM sheets WHERE id=?`, id)
	return err
}

// ── reuniones (notas de reunión) ──

// MeetingRecord es una reunión; sus notas, transcripción y audio van cifrados.
type MeetingRecord struct {
	ID         int64           `json:"id"`
	TS         string          `json:"ts"`
	Created    string          `json:"created"`
	Title      string          `json:"title"`
	Language   string          `json:"language,omitempty"`
	Duration   float64         `json:"duration,omitempty"`
	Words      int             `json:"words"`
	Speakers   []string        `json:"speakers,omitempty"`
	Actions    int             `json:"actions"`
	AudioType  string          `json:"audioType,omitempty"`
	AudioBytes int             `json:"audioBytes,omitempty"`
	SHA        string          `json:"sha"`
	Markdown   string          `json:"markdown,omitempty"`
	Transcript json.RawMessage `json:"transcript,omitempty"`
	Notes      json.RawMessage `json:"notes,omitempty"`
}

func (d *DB) meetingsSchema() {
	_, _ = d.sql.Exec(`CREATE TABLE IF NOT EXISTS meetings(id INTEGER PRIMARY KEY, ts TEXT NOT NULL, payload BLOB NOT NULL)`)
	_, _ = d.sql.Exec(`CREATE TABLE IF NOT EXISTS meeting_audio(id INTEGER PRIMARY KEY, payload BLOB NOT NULL)`)
}

// PutMeeting crea (ID 0) o reemplaza una reunión; el audio solo se guarda cuando se pasa.
func (d *DB) PutMeeting(r MeetingRecord, audio []byte) (int64, error) {
	d.meetingsSchema()
	if d.encKey() == nil {
		return 0, errors.New("base bloqueada")
	}
	d.wmu.Lock()
	defer d.wmu.Unlock()
	tx, err := d.sql.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	id := r.ID
	if id == 0 {
		res, err := tx.Exec(`INSERT INTO meetings(ts, payload) VALUES(?, x'')`, r.TS)
		if err != nil {
			return 0, err
		}
		id, _ = res.LastInsertId()
	}
	r.ID = id
	blob, err := d.seal("meeting|"+itoa(int(id)), r)
	if err != nil {
		return 0, err
	}
	if _, err := tx.Exec(`UPDATE meetings SET ts=?, payload=? WHERE id=?`, r.TS, blob, id); err != nil {
		return 0, err
	}
	if len(audio) > 0 {
		ab, err := d.seal("meetingaudio|"+itoa(int(id)), audio)
		if err != nil {
			return 0, err
		}
		if _, err := tx.Exec(`INSERT OR REPLACE INTO meeting_audio(id, payload) VALUES(?,?)`, id, ab); err != nil {
			return 0, err
		}
	}
	return id, tx.Commit()
}

// MeetingList devuelve las reuniones sin notas ni transcripción, de la más reciente a la más antigua.
func (d *DB) MeetingList() ([]MeetingRecord, error) {
	d.meetingsSchema()
	rows, err := d.sql.Query(`SELECT id, payload FROM meetings ORDER BY ts DESC, id DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []MeetingRecord{}
	for rows.Next() {
		var id int64
		var blob []byte
		if err := rows.Scan(&id, &blob); err != nil {
			return out, err
		}
		var r MeetingRecord
		if d.open("meeting|"+itoa(int(id)), blob, &r) == nil {
			r.ID, r.Markdown, r.Transcript, r.Notes = id, "", nil, nil
			out = append(out, r)
		}
	}
	return out, rows.Err()
}

// Meeting devuelve una reunión completa.
func (d *DB) Meeting(id int64) (*MeetingRecord, error) {
	d.meetingsSchema()
	var blob []byte
	if err := d.sql.QueryRow(`SELECT payload FROM meetings WHERE id=?`, id).Scan(&blob); err != nil {
		return nil, errors.New("reunión no encontrada")
	}
	var r MeetingRecord
	if err := d.open("meeting|"+itoa(int(id)), blob, &r); err != nil {
		return nil, err
	}
	r.ID = id
	return &r, nil
}

// MeetingAudio devuelve el audio original de una reunión.
func (d *DB) MeetingAudio(id int64) ([]byte, error) {
	d.meetingsSchema()
	var blob []byte
	if err := d.sql.QueryRow(`SELECT payload FROM meeting_audio WHERE id=?`, id).Scan(&blob); err != nil {
		return nil, errors.New("sin audio guardado")
	}
	var b []byte
	return b, d.open("meetingaudio|"+itoa(int(id)), blob, &b)
}

// DeleteMeeting borra una reunión y su audio.
func (d *DB) DeleteMeeting(id int64) error {
	d.meetingsSchema()
	d.wmu.Lock()
	defer d.wmu.Unlock()
	_, _ = d.sql.Exec(`DELETE FROM meeting_audio WHERE id=?`, id)
	_, err := d.sql.Exec(`DELETE FROM meetings WHERE id=?`, id)
	return err
}
