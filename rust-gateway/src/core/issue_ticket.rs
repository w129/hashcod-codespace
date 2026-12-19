//! Issue tickets, read side (issue-ticket-lib.php, docs/ISSUE_TICKETS.md): the sealed, append-only ticket of each file
//! sent to tokenize, with its log, and the check of its seal and chain (`itkVerify`).
//!
//! Only the local SQLite store is reproduced (`HASHCOD_ISSUE_TICKETS_DB` or `data_storage/issue-tickets/tickets.sqlite`),
//! opened as `itkPdo()` opens it (the same PRAGMAs, tables and append-only triggers created when missing). With the
//! shared PostgreSQL store on, callers hand the request to PHP. Values are read with PDO's types (integers as numbers,
//! text as strings).

use std::path::PathBuf;

use rusqlite::types::ValueRef;
use rusqlite::{Connection, OpenFlags};
use serde_json::{json, Map, Value};

use super::raas_php as php;

/// Any failure PHP would meet as a `Throwable` (answered 503).
#[derive(Debug, PartialEq)]
pub struct Failed;

/// `ITK_STATUS_LABELS`.
const STATUS_LABELS: [(&str, &str); 5] =
    [("pending", "Pendiente"), ("in_progress", "En proceso"), ("delayed", "Retrasada"), ("awaiting_payment", "Esperando pago"), ("completed", "Completada")];

fn status_label(s: &str) -> Option<&'static str> {
    STATUS_LABELS.iter().find(|(k, _)| *k == s).map(|(_, v)| *v)
}

const DDL: &str = "CREATE TABLE IF NOT EXISTS hc_issue_tickets (seq INTEGER PRIMARY KEY AUTOINCREMENT, number TEXT NOT NULL UNIQUE, request_id TEXT NOT NULL UNIQUE,
            owner_uid TEXT NOT NULL, owner_email TEXT NOT NULL, file_id TEXT NOT NULL, file_name TEXT NOT NULL, file_mime TEXT NOT NULL,
            file_size INTEGER NOT NULL, created_at INTEGER NOT NULL, seal TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS hc_issue_tickets_owner ON hc_issue_tickets (owner_uid, seq);
        CREATE TABLE IF NOT EXISTS hc_issue_ticket_events (request_id TEXT NOT NULL REFERENCES hc_issue_tickets(request_id), n INTEGER NOT NULL,
            at_ms INTEGER NOT NULL, kind TEXT NOT NULL, label TEXT NOT NULL, detail TEXT NOT NULL, prev TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (request_id, n));
        CREATE TRIGGER IF NOT EXISTS hc_issue_tickets_no_update BEFORE UPDATE ON hc_issue_tickets BEGIN SELECT RAISE(ABORT, \"issue tickets are append-only\"); END;
        CREATE TRIGGER IF NOT EXISTS hc_issue_tickets_no_delete BEFORE DELETE ON hc_issue_tickets BEGIN SELECT RAISE(ABORT, \"issue tickets are append-only\"); END;
        CREATE TRIGGER IF NOT EXISTS hc_issue_ticket_events_no_update BEFORE UPDATE ON hc_issue_ticket_events BEGIN SELECT RAISE(ABORT, \"issue tickets are append-only\"); END;
        CREATE TRIGGER IF NOT EXISTS hc_issue_ticket_events_no_delete BEFORE DELETE ON hc_issue_ticket_events BEGIN SELECT RAISE(ABORT, \"issue tickets are append-only\"); END;";

/// `itkValidNumber($n)`.
pub fn valid_number(n: &str) -> bool {
    let b = n.as_bytes();
    b.len() == 14 && n.starts_with("TK-") && b[8] == b'-' && b[3..8].iter().chain(&b[9..]).all(|c| c.is_ascii_digit() || (b'A'..=b'F').contains(c))
}

/// A row as PDO hands it over: column name → value (`Null`, integer, or string; `bad_text` marks text that is not
/// UTF-8, which `json_encode` would refuse).
struct Row {
    cols: Map<String, Value>,
}

impl Row {
    fn get(&self, k: &str) -> &Value {
        self.cols.get(k).unwrap_or(&Value::Null)
    }
    /// `strval($row[$k])`.
    fn s(&self, k: &str) -> String {
        match self.get(k) {
            Value::String(s) => s.clone(),
            Value::Number(n) => n.to_string(),
            _ => String::new(),
        }
    }
    /// `(int)$row[$k]`.
    fn i(&self, k: &str) -> Result<i64, Failed> {
        match php::int_cast(Some(self.get(k))) {
            super::Step::Go(i) => Ok(i),
            _ => Err(Failed),
        }
    }
}

/// The open store and the MAC key.
pub struct Store {
    conn: Connection,
    key: [u8; 32],
    /// Some text read was not UTF-8: PHP's `json_encode` would print nothing.
    pub bad_text: bool,
}

/// `itkPdo()` (SQLite).
pub fn open(app: &std::path::Path, access_key: &[u8; 32]) -> Result<Store, Failed> {
    let env = php::getenv("HASHCOD_ISSUE_TICKETS_DB");
    let path = if env.is_empty() || env == "0" { app.join("data_storage/issue-tickets/tickets.sqlite") } else { PathBuf::from(env) };
    if let Some(dir) = path.parent() {
        if !dir.is_dir() {
            php::mkdir_0700(dir);
        }
    }
    let conn = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE | OpenFlags::SQLITE_OPEN_NO_MUTEX).map_err(|_| Failed)?;
    conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=30000; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;").map_err(|_| Failed)?;
    conn.execute_batch(DDL).map_err(|_| Failed)?;
    Ok(Store { conn, key: php::hkdf32(access_key, "hashcod-issue-ticket-v1"), bad_text: false })
}

impl Store {
    fn rows(&mut self, sql: &str, params: &[&str]) -> Result<Vec<Row>, Failed> {
        let mut st = self.conn.prepare(sql).map_err(|_| Failed)?;
        let names: Vec<String> = st.column_names().iter().map(|s| s.to_string()).collect();
        let mut q = st.query(rusqlite::params_from_iter(params.iter())).map_err(|_| Failed)?;
        let mut out = Vec::new();
        let mut bad = false;
        while let Some(r) = q.next().map_err(|_| Failed)? {
            let mut cols = Map::new();
            for (i, n) in names.iter().enumerate() {
                let v = match r.get_ref(i).map_err(|_| Failed)? {
                    ValueRef::Null => Value::Null,
                    ValueRef::Integer(i) => json!(i),
                    ValueRef::Text(t) | ValueRef::Blob(t) => match std::str::from_utf8(t) {
                        Ok(s) => Value::String(s.to_string()),
                        Err(_) => {
                            bad = true;
                            Value::String(String::from_utf8_lossy(t).into_owned())
                        }
                    },
                    ValueRef::Real(_) => return Err(Failed),
                };
                cols.insert(n.clone(), v);
            }
            out.push(Row { cols });
        }
        self.bad_text |= bad;
        Ok(out)
    }

    fn mac(&self, fields: &[String]) -> String {
        php::hex(&php::hmac_sha256(&self.key, fields.join("\x1f").as_bytes()))
    }

    /// `itkSeal($t)`.
    fn seal(&self, t: &Row) -> Result<String, Failed> {
        let f = ["itk-v1".to_string(), t.s("request_id"), t.s("owner_uid"), t.s("owner_email"), t.s("file_id"), t.s("file_name"), t.s("file_mime"), t.i("file_size")?.to_string(), t.i("created_at")?.to_string()];
        Ok(self.mac(&f))
    }

    /// `itkEventHash($e, $prev)`.
    fn event_hash(&self, e: &Row, prev: &str) -> Result<String, Failed> {
        let f = ["itk-ev-v1".to_string(), e.i("n")?.to_string(), e.i("at_ms")?.to_string(), e.s("kind"), e.s("label"), e.s("detail"), prev.to_string()];
        Ok(self.mac(&f))
    }

    /// `itkVerify($row, $events)`: `(intact, problem, at)`.
    fn verify(&self, row: &Row, events: &[Row]) -> Result<(bool, Value, i64), Failed> {
        let seal = row.s("seal");
        if !php::hash_equals(&self.seal(row)?, &seal) {
            return Ok((false, json!("Los datos del ticket no coinciden con su sello."), 0));
        }
        if !php::hash_equals(&number_of(&seal), &row.s("number")) {
            return Ok((false, json!("El número del ticket no coincide con su sello."), 0));
        }
        if events.is_empty() {
            return Ok((false, json!("Falta el log del ticket."), 0));
        }
        let mut prev = seal;
        for (i, e) in events.iter().enumerate() {
            let n = e.i("n")?;
            if n != i as i64 + 1 {
                return Ok((false, json!(format!("Falta un paso del log antes del paso {n}.")), n));
            }
            if !php::hash_equals(&prev, &e.s("prev")) || !php::hash_equals(&self.event_hash(e, &prev)?, &e.s("hash")) {
                return Ok((false, json!(format!("El paso {n} del log fue alterado.")), n));
            }
            prev = e.s("hash");
        }
        Ok((true, Value::Null, 0))
    }

    fn events(&mut self, request: &str) -> Result<Vec<Row>, Failed> {
        self.rows("SELECT n, at_ms, kind, label, detail, prev, hash FROM hc_issue_ticket_events WHERE request_id = ? ORDER BY n", &[request])
    }

    /// `itkPublic($row, $events, $withLog)`.
    fn public(&self, row: &Row, events: &[Row], with_log: bool) -> Result<Value, Failed> {
        let (intact, problem, at) = self.verify(row, events)?;
        let mut status = "pending".to_string();
        for e in events {
            if e.get("kind") == &json!("status") {
                if let Some(m) = paren_tail(&e.s("detail")) {
                    if status_label(&m).is_some() {
                        status = m;
                    }
                }
            }
        }
        let last = events.last();
        let email = row.s("owner_email");
        let account = if !email.is_empty() {
            row.get("owner_email").clone()
        } else {
            let uid = row.s("owner_uid");
            let cut = &uid.as_bytes()[..uid.len().min(8)];
            json!(format!("Cuenta {}", String::from_utf8_lossy(cut)))
        };
        let mut out = Map::new();
        out.insert("number".into(), row.get("number").clone());
        out.insert("requestId".into(), row.get("request_id").clone());
        out.insert("account".into(), account);
        out.insert("file".into(), json!({"name": row.get("file_name"), "mime": row.get("file_mime"), "size": row.i("file_size")?}));
        out.insert("createdAt".into(), json!(row.i("created_at")?));
        out.insert("status".into(), json!(status));
        out.insert("statusLabel".into(), json!(status_label(&status).unwrap_or("")));
        out.insert("steps".into(), json!(events.len()));
        out.insert("updatedAt".into(), json!(match last { Some(l) => l.i("at_ms")?, None => row.i("created_at")?.wrapping_mul(1000) }));
        out.insert("lastStep".into(), json!(last.map(|l| l.s("label")).unwrap_or_default()));
        out.insert("seal".into(), row.get("seal").clone());
        out.insert("head".into(), last.map(|l| l.get("hash").clone()).unwrap_or(json!("")));
        out.insert("intact".into(), json!(intact));
        out.insert("problem".into(), problem);
        out.insert("brokenAt".into(), json!(at));
        if with_log {
            let mut log = Vec::new();
            for e in events {
                log.push(json!({"n": e.i("n")?, "at": e.i("at_ms")?, "kind": e.get("kind"), "label": e.get("label"), "detail": e.get("detail")}));
            }
            out.insert("log".into(), Value::Array(log));
        }
        Ok(Value::Object(out))
    }

    /// `itkGet($number, $ownerUid)`.
    pub fn get(&mut self, number: &str, owner: Option<&str>) -> Result<Option<Value>, Failed> {
        if !valid_number(number) {
            return Ok(None);
        }
        let lower = owner.map(str::to_ascii_lowercase);
        let rows = match &lower {
            Some(o) => self.rows("SELECT * FROM hc_issue_tickets WHERE number = ? AND owner_uid = ?", &[number, o])?,
            None => self.rows("SELECT * FROM hc_issue_tickets WHERE number = ?", &[number])?,
        };
        let Some(row) = rows.into_iter().next() else { return Ok(None) };
        let events = self.events(&row.s("request_id"))?;
        Ok(Some(self.public(&row, &events, true)?))
    }

    /// `itkList($ownerUid)` (60 most recent).
    pub fn list(&mut self, owner: Option<&str>) -> Result<Vec<Value>, Failed> {
        let lower = owner.map(str::to_ascii_lowercase);
        let rows = match &lower {
            Some(o) => self.rows("SELECT * FROM hc_issue_tickets WHERE owner_uid = ? ORDER BY seq DESC LIMIT 60", &[o])?,
            None => self.rows("SELECT * FROM hc_issue_tickets ORDER BY seq DESC LIMIT 60", &[])?,
        };
        let mut out = Vec::new();
        for row in rows {
            let events = self.events(&row.s("request_id"))?;
            out.push(self.public(&row, &events, false)?);
        }
        Ok(out)
    }
}

/// `itkNumber($seal)`.
fn number_of(seal: &str) -> String {
    let h: String = seal.chars().take(10).collect::<String>().to_ascii_uppercase();
    let b = h.as_bytes();
    format!("TK-{}-{}", String::from_utf8_lossy(&b[..b.len().min(5)]), String::from_utf8_lossy(&b[b.len().min(5)..b.len().min(10)]))
}

/// `preg_match('/\(([a-z_]+)\)$/', $detail, $m)` (no `/D`: a final newline may follow).
fn paren_tail(detail: &str) -> Option<String> {
    let d = detail.strip_suffix('\n').unwrap_or(detail);
    let inner = d.strip_suffix(')')?;
    let start = inner.rfind('(')?;
    let word = &inner[start + 1..];
    (!word.is_empty() && word.bytes().all(|b| b.is_ascii_lowercase() || b == b'_')).then(|| word.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_and_status() {
        assert!(valid_number("TK-0A1B2-C3D4E") && !valid_number("TK-0a1b2-C3D4E") && !valid_number("TK-0A1B2C3D4E"));
        assert_eq!(number_of("abcdef0123456789"), "TK-ABCDE-F0123");
        assert_eq!(paren_tail("Actualizado por el administrador (in_progress)").as_deref(), Some("in_progress"));
        assert_eq!(paren_tail("x (done)\n").as_deref(), Some("done"));
        assert_eq!(paren_tail("x (Done)"), None);
        assert_eq!(paren_tail("x ()"), None);
    }
}
