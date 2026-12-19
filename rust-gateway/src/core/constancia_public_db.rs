//! Reading the constancia ledger the way constancia-lib.php's `constanciaDb()` opens it (SQLite under
//! `data_storage/constancia/`, or `HASHCOD_SEAL_DB`), for routes answered in Rust.
//!
//! `open` succeeds only where PHP's `constanciaDb()` would change nothing: the database file exists, is already in WAL
//! mode, holds every table and trigger PHP creates, and the store maintenance (`constanciaStoreMaintenance`) would neither
//! restore from the Supabase mirror (empty ledger with the mirror configured) nor retry queued mirror writes. Anything
//! else, PostgreSQL (`HASHCOD_SEAL_DATABASE_URL`) included, is `Step::Php`. The functions here only read, except
//! `count_hit`, which writes exactly what `constanciaCountHit()` writes.
//!
//! The calls block (SQLite waits up to 30 s for a writer, as PHP does): run them in `tokio::task::spawn_blocking`.

use std::path::PathBuf;

use rusqlite::types::ValueRef;
use rusqlite::{Connection, OpenFlags, OptionalExtension};

use super::constancia_lib as lib;
use super::env::Env;
use super::{phpjson, Step};
use crate::step;

pub struct Db {
    pub conn: Connection,
}

/// Any SQLite failure: the caller hands the request to PHP (where it happens before anything was answered).
pub type Res<T> = Result<T, rusqlite::Error>;

/// `HASHCOD_SEAL_DATABASE_URL` (getenv only): the ledger is in PostgreSQL.
fn postgres_configured() -> bool {
    std::env::var("HASHCOD_SEAL_DATABASE_URL").is_ok_and(|v| !phpjson::trim(&v).is_empty())
}

/// The SQLite file `constanciaDb()` opens.
pub fn sqlite_path(env: &Env) -> Step<PathBuf> {
    let configured = step!(lib::env(env, "HASHCOD_SEAL_DB", ""));
    if !configured.is_empty() {
        return Step::Go(PathBuf::from(configured));
    }
    Step::Go(step!(lib::data_dir(env)).join("constancias.sqlite"))
}

fn has(conn: &Connection, kind: &str, name: &str) -> Res<bool> {
    conn.query_row("SELECT COUNT(*) FROM sqlite_master WHERE type = ?1 AND name = ?2", (kind, name), |r| r.get::<_, i64>(0)).map(|n| n > 0)
}

/// `constanciaDb()` when it would change nothing (see the module comment).
pub fn open(env: &Env) -> Step<Db> {
    if postgres_configured() {
        return Step::Php;
    }
    let path = step!(sqlite_path(env));
    if !path.is_file() {
        return Step::Php;
    }
    let Ok(conn) = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX) else { return Step::Php };
    let ready = (|| -> Res<bool> {
        conn.busy_timeout(std::time::Duration::from_millis(30_000))?;
        conn.pragma_update(None, "synchronous", "FULL")?;
        let mode: String = conn.query_row("PRAGMA journal_mode", [], |r| r.get(0))?;
        if !mode.eq_ignore_ascii_case("wal") {
            return Ok(false);
        }
        for (kind, name) in [("table", "counters"), ("table", "constancias"), ("table", "ledger"), ("table", "unlock_attempts"), ("trigger", "ledger_no_update"), ("trigger", "ledger_no_delete")] {
            if !has(&conn, kind, name)? {
                return Ok(false);
            }
        }
        Ok(true)
    })();
    if !matches!(ready, Ok(true)) {
        return Step::Php;
    }
    // constanciaStoreMaintenance(): an empty ledger is restored from the mirror when one is configured; otherwise queued
    // mirror writes are retried (which rewrites mirror-pending.json).
    let Ok(entries) = conn.query_row("SELECT COUNT(*) FROM ledger", [], |r| r.get::<_, i64>(0)) else { return Step::Php };
    if entries == 0 {
        if step!(super::supabase_cfg::configured(env)) {
            return Step::Php;
        }
    } else if step!(pending_queued(env)) {
        return Step::Php;
    }
    Step::Go(Db { conn })
}

/// `constanciaPendingList()` is not empty.
fn pending_queued(env: &Env) -> Step<bool> {
    let path = step!(lib::data_dir(env)).join("mirror-pending.json");
    let Ok(raw) = std::fs::read(path) else { return Step::Go(false) };
    match phpjson::decode(&raw) {
        Ok(Some(v)) if phpjson::is_array(&v) => Step::Go(phpjson::values(&v).iter().any(|x| x.is_string())),
        Ok(_) => Step::Go(false),
        Err(_) => Step::Php,
    }
}

impl Db {
    pub fn count(&self, sql: &str) -> Res<i64> {
        self.conn.query_row(sql, [], |r| r.get::<_, i64>(0))
    }

    pub fn table_exists(&self, name: &str) -> Res<bool> {
        has(&self.conn, "table", name)
    }

    pub fn object_exists(&self, kind: &str, name: &str) -> Res<bool> {
        has(&self.conn, kind, name)
    }

    pub fn column_exists(&self, table: &str, column: &str) -> Res<bool> {
        let mut st = self.conn.prepare(&format!("PRAGMA table_info(\"{}\")", table.replace('"', "\"\"")))?;
        let names = st.query_map([], |r| r.get::<_, String>(1))?.collect::<Res<Vec<String>>>()?;
        Ok(names.iter().any(|n| n.eq_ignore_ascii_case(column)))
    }

    /// `(string)$row['status']` of `constanciaRowByNumber($number)`: `Ok(None)` when there is no such constancia,
    /// `Ok(Some(None))` when the value is one PHP would print differently (a float).
    pub fn status(&self, number: &str) -> Res<Option<Option<String>>> {
        self.conn
            .query_row("SELECT status FROM constancias WHERE number = ?1", [number], |r| {
                Ok(match r.get_ref(0)? {
                    ValueRef::Null => Some(String::new()),
                    ValueRef::Integer(i) => Some(i.to_string()),
                    ValueRef::Text(t) | ValueRef::Blob(t) => String::from_utf8(t.to_vec()).ok(),
                    ValueRef::Real(_) => None,
                })
            })
            .optional()
    }

    /// `constanciaLedgerCheck($pdo)`: `Ok(Some(Ok(None)))` intact, `Ok(Some(Ok(Some(seq))))` first broken entry,
    /// `Ok(None)` where PHP would throw (an entry JCS cannot canonicalize) or read the values differently.
    pub fn ledger_check(&self) -> Res<Option<Option<i64>>> {
        let mut st = self.conn.prepare("SELECT seq, entry_json, prev_hash, entry_hash FROM ledger ORDER BY seq")?;
        let mut rows = st.query([])?;
        let mut prev = "0".repeat(64);
        while let Some(row) = rows.next()? {
            let seq: i64 = match row.get_ref(0)? {
                ValueRef::Integer(i) => i,
                _ => return Ok(None),
            };
            let (Some(entry_json), Some(prev_hash), Some(entry_hash)) = (text_opt(row.get_ref(1)?), text_opt(row.get_ref(2)?), text_opt(row.get_ref(3)?)) else {
                return Ok(None);
            };
            let entry = match phpjson::decode(entry_json.as_bytes()) {
                Ok(v) => v.filter(phpjson::is_array),
                Err(_) => return Ok(None),
            };
            let Some(entry) = entry else { return Ok(Some(Some(seq))) };
            if prev_hash != prev {
                return Ok(Some(Some(seq)));
            }
            let Ok(canonical) = lib::jcs(&entry) else { return Ok(None) };
            let hash = super::gates::sha256_hex(format!("{prev}{canonical}").as_bytes());
            if hash != entry_hash {
                return Ok(Some(Some(seq)));
            }
            prev = entry_hash;
        }
        Ok(Some(None))
    }

    /// `constanciaCountHit($kind)` after `constanciaDb()`: a 250 ms busy timeout, the table, the day's counter. Every
    /// failure is ignored, as PHP logs and ignores it.
    pub fn count_hit(&self, kind: &str, day: &str) {
        let _ = (|| -> Res<()> {
            self.conn.busy_timeout(std::time::Duration::from_millis(250))?;
            self.conn.execute_batch("CREATE TABLE IF NOT EXISTS public_hits (day TEXT NOT NULL, kind TEXT NOT NULL, count BIGINT NOT NULL DEFAULT 0, PRIMARY KEY (day, kind))")?;
            self.conn.execute(
                "INSERT INTO public_hits (day, kind, count) VALUES (?, ?, ?) ON CONFLICT (day, kind) DO UPDATE SET count = public_hits.count + excluded.count",
                (day, kind, 1i64),
            )?;
            Ok(())
        })();
    }
}

/// A TEXT value as PHP's PDO returns it (integers as their digits).
fn text_opt(v: ValueRef<'_>) -> Option<String> {
    match v {
        ValueRef::Text(t) | ValueRef::Blob(t) => String::from_utf8(t.to_vec()).ok(),
        ValueRef::Integer(i) => Some(i.to_string()),
        ValueRef::Null | ValueRef::Real(_) => None,
    }
}
