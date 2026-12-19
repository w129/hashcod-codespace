//! The constancia ledger as PHP reads it (constancia-lib.php, -db, -store, -maintenance, -ledger-anchor, -ots,
//! -content-credential, -hsc, -hsc-ownership, -transparency, -projects, -server-links, -requests): the SQLite database
//! under `data_storage/constancia/`, the issuer key and DID document, and the read-only views the public and account
//! routes answer with.
//!
//! `open` decides, before anything is written, whether a request can be answered here at all; it is `Err(NeedsPhp)`
//! whenever PHP would do more than read on this request:
//!   - the ledger lives in PostgreSQL (`HASHCOD_SEAL_DATABASE_URL`), the SQLite file or one of its tables, triggers or
//!     its WAL mode is missing (PHP creates them), or the database cannot be opened;
//!   - `constanciaStoreMaintenance` would restore an empty ledger from the mirror or retry queued mirror writes;
//!   - `constanciaMaintenanceTick` would claim the hourly slot (it writes, then calls the OpenTimestamps calendars and
//!     the webhooks after the response);
//!   - the issuer key or its public-key list does not exist yet (PHP generates and mirrors them).
//! Each view also checks the tables its PHP code would `CREATE … IF NOT EXISTS`, and is `Err` when one is missing.

use std::path::{Path, PathBuf};

use rusqlite::types::ValueRef;
use rusqlite::{Connection, OpenFlags, ToSql};
use serde_json::{json, Map, Value};

use super::constancia::{self as c, NeedsPhp, R};
use super::phpjson;
use super::router_steps::{php_string, php_trim};
use super::Ctx;

/* ---------------------------------------------------------------- rows ---------------------------------------------------------------- */

/// One column as PDO (sqlite, PHP 8.1+) returns it: by its storage class.
#[derive(Debug, Clone, PartialEq)]
pub enum V {
    Null,
    Int(i64),
    Real(f64),
    Text(String),
    Blob(Vec<u8>),
}

impl V {
    /// `(string)$v`.
    pub fn s(&self) -> String {
        match self {
            V::Null => String::new(),
            V::Int(i) => i.to_string(),
            V::Real(f) => c::php_float_str(*f),
            V::Text(t) => t.clone(),
            V::Blob(b) => String::from_utf8_lossy(b).into_owned(),
        }
    }
    pub fn bytes(&self) -> Vec<u8> {
        match self {
            V::Blob(b) => b.clone(),
            V::Text(t) => t.as_bytes().to_vec(),
            other => other.s().into_bytes(),
        }
    }
    /// `(int)$v`.
    pub fn int(&self) -> i64 {
        match self {
            V::Null => 0,
            V::Int(i) => *i,
            V::Real(f) => phpjson::float_to_int(*f),
            V::Text(t) => super::router_steps::php_intval_str(t),
            V::Blob(b) => super::router_steps::php_intval_str(&String::from_utf8_lossy(b)),
        }
    }
    /// The value as JSON (a byte string that is not UTF-8 is not reproduced).
    pub fn json(&self) -> R<Value> {
        Ok(match self {
            V::Null => Value::Null,
            V::Int(i) => Value::from(*i),
            V::Real(f) => phpjson::num(*f),
            V::Text(t) => Value::String(t.clone()),
            V::Blob(b) => Value::String(String::from_utf8(b.clone()).map_err(|_| NeedsPhp)?),
        })
    }
    /// PHP truthiness of a string/int column (`!empty($v)`, `$v ?:`).
    pub fn truthy(&self) -> bool {
        match self {
            V::Null => false,
            V::Int(i) => *i != 0,
            V::Real(f) => *f != 0.0,
            V::Text(t) => !t.is_empty() && t != "0",
            V::Blob(b) => !b.is_empty() && b != b"0",
        }
    }
    pub fn is_null(&self) -> bool {
        matches!(self, V::Null)
    }
    /// `$v === 'literal'`.
    pub fn is(&self, s: &str) -> bool {
        matches!(self, V::Text(t) if t == s)
    }
}

#[derive(Debug, Clone, Default)]
pub struct Row(pub Vec<(String, V)>);

static NULL: V = V::Null;

impl Row {
    pub fn get(&self, k: &str) -> &V {
        self.0.iter().find(|(n, _)| n == k).map(|(_, v)| v).unwrap_or(&NULL)
    }
    pub fn s(&self, k: &str) -> String {
        self.get(k).s()
    }
}

/* ---------------------------------------------------------------- environment ---------------------------------------------------------------- */

/// `constanciaEnv($name, $default)`.
pub fn cenv(ctx: &Ctx, name: &str, default: &str) -> R<String> {
    match ctx.env.secret(name) {
        Err(_) => Err(NeedsPhp),
        Ok(v) if !v.is_empty() => Ok(php_trim(&v).to_string()),
        Ok(_) => Ok(match std::env::var(name) {
            Ok(v) if !v.is_empty() => php_trim(&v).to_string(),
            _ => default.to_string(),
        }),
    }
}

fn re_charset(s: &str, min: usize, max: usize, ok: impl Fn(u8) -> bool) -> R<bool> {
    // These patterns end in `$` without D: a single final "\n" would also match; such values are not reproduced.
    if s.ends_with('\n') && s[..s.len() - 1].bytes().all(&ok) {
        return Err(NeedsPhp);
    }
    Ok((min..=max).contains(&s.len()) && s.bytes().all(ok))
}

/// `/^[A-Za-z0-9._-]{3,60}$/`.
pub fn re_key_id(s: &str) -> R<bool> {
    re_charset(s, 3, 60, |b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
}

/// `/^HC-\d{4}-\d{6}$/D`.
pub fn is_number(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 14 && s.starts_with("HC-") && b[7] == b'-' && b[3..7].iter().all(u8::is_ascii_digit) && b[8..].iter().all(u8::is_ascii_digit)
}

/* ---------------------------------------------------------------- the store ---------------------------------------------------------------- */

pub struct Store {
    pub conn: Connection,
    pub data_dir: PathBuf,
    domain_v: String,
    /// Whether `constanciaDomain()` ran on this request (only then may PHP pin the host: see `commit_pin`).
    domain_used: std::cell::Cell<bool>,
    /// `domain.txt` to write (`constanciaDomain` pins the public host the first time it is seen): done by `commit_pin`.
    pin: Option<(PathBuf, String)>,
    seed: [u8; 32],
    key_id: String,
    did_doc: std::cell::OnceCell<Value>,
    app_dir: PathBuf,
    ca_file: Option<String>,
    ledger_break: Option<Option<i64>>,
    projects_domain: Option<String>,
}

const BASE_OBJECTS: &[(&str, &str)] = &[
    ("table", "counters"),
    ("table", "constancias"),
    ("table", "ledger"),
    ("table", "unlock_attempts"),
    ("trigger", "ledger_no_update"),
    ("trigger", "ledger_no_delete"),
];

fn sql_err<T>(_: T) -> NeedsPhp {
    NeedsPhp
}

/// strict `base64_decode($s, true)` of a canonical value; `Err` for a spelling PHP might read differently.
fn b64_strict(s: &str) -> R<Option<Vec<u8>>> {
    use base64::Engine;
    if s.is_empty() {
        return Ok(Some(Vec::new()));
    }
    match base64::engine::general_purpose::STANDARD.decode(s) {
        Ok(v) => Ok(Some(v)),
        Err(_) => {
            if s.bytes().all(|b| b.is_ascii_alphanumeric() || b"+/=".contains(&b)) || s.bytes().any(|b| b.is_ascii_whitespace()) {
                Err(NeedsPhp) // padding or whitespace variants PHP's decoder may accept
            } else {
                Ok(None)
            }
        }
    }
}

pub fn now() -> i64 {
    super::auth::now()
}

impl Store {
    /// `constanciaDb()` plus `constanciaMaintenanceTick()`, both as far as they only read (see the module notes).
    pub fn open(ctx: &Ctx) -> R<Store> {
        if std::env::var("HASHCOD_SEAL_DATABASE_URL").map(|v| !php_trim(&v).is_empty()).unwrap_or(false) {
            return Err(NeedsPhp);
        }
        let dd = cenv(ctx, "HASHCOD_SEAL_DATA_DIR", "")?;
        let data_dir = if dd.is_empty() { ctx.env.app_dir.join("data_storage/constancia") } else { PathBuf::from(dd) };
        if !data_dir.is_dir() {
            return Err(NeedsPhp);
        }
        let db = cenv(ctx, "HASHCOD_SEAL_DB", "")?;
        let db_path = if db.is_empty() { data_dir.join("constancias.sqlite") } else { PathBuf::from(db) };
        if !db_path.is_file() {
            return Err(NeedsPhp);
        }
        let conn = Connection::open_with_flags(&db_path, OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX).map_err(sql_err)?;
        conn.busy_timeout(std::time::Duration::from_millis(30000)).map_err(sql_err)?;
        let mode: String = conn.query_row("PRAGMA journal_mode", [], |r| r.get(0)).map_err(sql_err)?;
        if !mode.eq_ignore_ascii_case("wal") {
            return Err(NeedsPhp);
        }
        conn.execute_batch("PRAGMA synchronous=FULL;").map_err(sql_err)?;
        let mut store = Store {
            conn,
            data_dir,
            domain_v: String::new(),
            domain_used: std::cell::Cell::new(false),
            pin: None,
            seed: [0; 32],
            key_id: String::new(),
            did_doc: std::cell::OnceCell::new(),
            app_dir: ctx.env.app_dir.clone(),
            ca_file: None,
            ledger_break: None,
            projects_domain: None,
        };
        for (kind, name) in BASE_OBJECTS {
            store.require(kind, name)?;
        }
        // constanciaStoreMaintenance
        if store.count("SELECT COUNT(*) FROM ledger", &[])? == 0 {
            return Err(NeedsPhp);
        }
        let pending = store.data_dir.join("mirror-pending.json");
        if let Ok(raw) = std::fs::read(&pending) {
            match phpjson::decode(&raw)? {
                Some(v) if phpjson::is_array(&v) => {
                    if phpjson::values(&v).iter().any(|x| x.is_string()) {
                        return Err(NeedsPhp);
                    }
                }
                _ => {}
            }
        }
        // constanciaMaintenanceTick
        if std::env::var("HASHCOD_MAINTENANCE").as_deref() != Ok("off") {
            if !store.has("table", "maintenance_runs")? {
                return Err(NeedsPhp);
            }
            let rows = store.rows("SELECT at FROM maintenance_runs WHERE name = 'hourly'", &[])?;
            let Some(row) = rows.first() else { return Err(NeedsPhp) };
            if now() - row.get("at").int() >= 3600 {
                return Err(NeedsPhp);
            }
        }
        store.domain_v = store.domain_for(ctx)?;
        store.load_key(ctx)?;
        let ca = cenv(ctx, "HASHCOD_TSA_CA_FILE", "")?;
        store.ca_file = [ca, "/etc/ssl/certs/ca-certificates.crt".to_string()].into_iter().find(|f| !f.is_empty() && c::readable(f));
        store.load_projects_cfg(ctx)?;
        Ok(store)
    }

    /// Writes `domain.txt` the way `constanciaDomain` does (`@file_put_contents($pin, "$host\n", LOCK_EX)`), when PHP
    /// would on this request. Call once the request is past every gate.
    pub fn commit_pin(&mut self) {
        if !self.domain_used.get() {
            return;
        }
        if let Some((path, host)) = self.pin.take() {
            let _ = put_locked(&path, format!("{host}\n").as_bytes());
        }
    }

    pub fn has(&self, kind: &str, name: &str) -> R<bool> {
        Ok(self.count("SELECT COUNT(*) FROM sqlite_master WHERE type = ?1 AND name = ?2", &[&kind, &name])? > 0)
    }

    pub fn require(&self, kind: &str, name: &str) -> R<()> {
        if self.has(kind, name)? { Ok(()) } else { Err(NeedsPhp) }
    }

    pub fn require_columns(&self, table: &str, columns: &[&str]) -> R<()> {
        self.require("table", table)?;
        let rows = self.rows(&format!("PRAGMA table_info({table})"), &[])?;
        for col in columns {
            if !rows.iter().any(|r| r.get("name").is(col)) {
                return Err(NeedsPhp);
            }
        }
        Ok(())
    }

    pub fn rows(&self, sql: &str, params: &[&dyn ToSql]) -> R<Vec<Row>> {
        let mut st = self.conn.prepare(sql).map_err(sql_err)?;
        let names: Vec<String> = st.column_names().iter().map(|s| s.to_string()).collect();
        let mut q = st.query(params).map_err(sql_err)?;
        let mut out = Vec::new();
        while let Some(r) = q.next().map_err(sql_err)? {
            let mut row = Vec::with_capacity(names.len());
            for (i, n) in names.iter().enumerate() {
                let v = match r.get_ref(i).map_err(sql_err)? {
                    ValueRef::Null => V::Null,
                    ValueRef::Integer(i) => V::Int(i),
                    ValueRef::Real(f) => V::Real(f),
                    ValueRef::Text(t) => match std::str::from_utf8(t) {
                        Ok(s) => V::Text(s.to_string()),
                        Err(_) => V::Blob(t.to_vec()),
                    },
                    ValueRef::Blob(b) => V::Blob(b.to_vec()),
                };
                // PDO::FETCH_ASSOC: a repeated column name keeps the later value in the earlier place.
                match row.iter_mut().find(|(k, _): &&mut (String, V)| k == n) {
                    Some(slot) => slot.1 = v,
                    None => row.push((n.clone(), v)),
                }
            }
            out.push(Row(row));
        }
        Ok(out)
    }

    pub fn row(&self, sql: &str, params: &[&dyn ToSql]) -> R<Option<Row>> {
        Ok(self.rows(sql, params)?.into_iter().next())
    }

    pub fn count(&self, sql: &str, params: &[&dyn ToSql]) -> R<i64> {
        Ok(self.row(sql, params)?.and_then(|r| r.0.into_iter().next()).map(|(_, v)| v.int()).unwrap_or(0))
    }

    /* ---------------- configuration ---------------- */

    /// `constanciaDomain()`.
    fn domain_for(&mut self, ctx: &Ctx) -> R<String> {
        let ok = |s: &str| re_charset(s, 3, 120, |b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'-');
        let env = cenv(ctx, "HASHCOD_SEAL_DOMAIN", "")?.to_ascii_lowercase();
        if ok(&env)? {
            return Ok(env);
        }
        let pin = self.data_dir.join("domain.txt");
        let pinned = std::fs::read(&pin).map(|b| php_trim(&String::from_utf8_lossy(&b)).to_ascii_lowercase()).unwrap_or_default();
        if ok(&pinned)? {
            return Ok(pinned);
        }
        let host = public_host(ctx);
        if !host.is_empty() {
            self.pin = Some((pin, host.clone()));
            return Ok(host);
        }
        Ok("hashcodcodespace.dev".into())
    }

    /// `constanciaDomain()`.
    pub fn domain(&self) -> &str {
        self.domain_used.set(true);
        &self.domain_v
    }

    pub fn issuer_did(&self) -> String {
        format!("did:web:{}", self.domain())
    }

    /// `constanciaIssuerKeypair()` and `constanciaKeyId()`.
    fn load_key(&mut self, ctx: &Ctx) -> R<()> {
        let env_seed = b64_strict(&cenv(ctx, "HASHCOD_SEAL_ED25519_SEED_B64", "")?)?.filter(|s| s.len() == 32);
        if let Some(seed) = env_seed {
            self.seed.copy_from_slice(&seed);
            let k = cenv(ctx, "HASHCOD_SEAL_KEY_ID", "key-2026-01")?;
            self.key_id = if re_key_id(&k)? { k } else { "key-2026-01".into() };
            return Ok(());
        }
        // constanciaAutoKeypair: only an existing, valid seed file (PHP creates and mirrors a new one).
        let raw = std::fs::read(self.data_dir.join("issuer.seed")).map_err(sql_err)?;
        let text = String::from_utf8(raw).map_err(sql_err)?;
        let seed = b64_strict(php_trim(&text))?.filter(|s| s.len() == 32).ok_or(NeedsPhp)?;
        self.seed.copy_from_slice(&seed);
        let public = c::ed25519_public(&self.seed).ok_or(NeedsPhp)?;
        self.key_id = format!("auto-{}", &c::sha256_hex(&public)[..10]);
        // the auto key must already be listed in keys.json (otherwise PHP adds it and mirrors the list)
        let keys = public_keys(&self.data_dir)?;
        if !keys.iter().any(|k| k.get("id").and_then(Value::as_str) == Some(self.key_id.as_str())) {
            return Err(NeedsPhp);
        }
        Ok(())
    }

    /// `constanciaDidDocument()`.
    pub fn did(&self) -> R<&Value> {
        if self.did_doc.get().is_none() {
            let v = self.build_did()?;
            let _ = self.did_doc.set(v);
        }
        self.did_doc.get().ok_or(NeedsPhp)
    }

    fn build_did(&self) -> R<Value> {
        let did = self.issuer_did();
        let mut methods: Vec<(String, Value)> = Vec::new();
        let mut active: Vec<String> = Vec::new();
        let public = c::ed25519_public(&self.seed).ok_or(NeedsPhp)?;
        let id = format!("{did}#{}", self.key_id);
        methods.push((id.clone(), json!({"id": id, "type": "Multikey", "controller": did, "publicKeyMultibase": c::multikey(&public)})));
        active.push(id);
        let history_path = self.app_dir.join("config/seal-did-keys.json");
        let mut rows: Vec<Value> = match std::fs::read(&history_path) {
            Ok(raw) => match phpjson::decode(&raw)? {
                Some(v) if phpjson::is_array(&v) => phpjson::values(&v).into_iter().cloned().collect(),
                _ => Vec::new(),
            },
            Err(_) => Vec::new(),
        };
        rows.extend(public_keys(&self.data_dir)?);
        for row in rows {
            let field = |k: &str| match &row {
                Value::Object(m) => m.get(k),
                _ => None,
            };
            let kid = php_string(field("id")).ok_or(NeedsPhp)?;
            let mb = php_string(field("publicKeyMultibase")).ok_or(NeedsPhp)?;
            if !re_key_id(&kid)? || c::public_key_from_multikey(&mb).is_none() {
                continue;
            }
            let id = format!("{did}#{kid}");
            if !methods.iter().any(|(k, _)| *k == id) {
                methods.push((id.clone(), json!({"id": id, "type": "Multikey", "controller": did, "publicKeyMultibase": mb})));
            }
            if !phpjson::empty(field("active")) && !active.contains(&id) {
                active.push(id);
            }
        }
        Ok(json!({
            "@context": ["https://www.w3.org/ns/did/v1", "https://w3id.org/security/multikey/v1"], "id": did,
            "verificationMethod": methods.into_iter().map(|(_, m)| m).collect::<Vec<_>>(), "assertionMethod": active,
        }))
    }

    pub fn verify_url(&self, number: &str, fingerprint: Option<&str>) -> String {
        let h = fingerprint.filter(|f| !f.is_empty() && *f != "0").map(|f| format!("?h={}", substr(f, 32))).unwrap_or_default();
        format!("https://{}/verify/{number}{h}", self.domain())
    }

    /* ---------------- credentials ---------------- */

    /// `constanciaVerifySignature($signed, $didDoc)`.
    pub fn verify_signature(&self, signed: &Value, did: &Value) -> R<(bool, &'static str)> {
        let proof = match signed.get("proof") {
            Some(p @ (Value::Object(_) | Value::Array(_))) => p,
            _ => return Ok((false, "proof")),
        };
        if proof.get("type").and_then(Value::as_str) != Some("DataIntegrityProof") || proof.get("cryptosuite").and_then(Value::as_str) != Some("eddsa-jcs-2022") {
            return Ok((false, "proof"));
        }
        let vm = php_string(proof.get("verificationMethod")).ok_or(NeedsPhp)?;
        let mut public: Option<Vec<u8>> = None;
        for m in did.get("verificationMethod").and_then(Value::as_array).into_iter().flatten() {
            if m.get("id").and_then(Value::as_str) == Some(vm.as_str()) {
                public = c::public_key_from_multikey(&php_string(m.get("publicKeyMultibase")).ok_or(NeedsPhp)?);
            }
        }
        let Some(public) = public else { return Ok((false, "key_not_in_did")) };
        let pv = php_string(proof.get("proofValue")).ok_or(NeedsPhp)?;
        let sig = c::base58_decode(pv.as_bytes().get(1..).unwrap_or(b""));
        let Some(sig) = sig.filter(|s| s.len() == 64 && pv.starts_with('z')) else { return Ok((false, "bad_signature_encoding")) };
        let mut document = signed.clone();
        if let Value::Object(m) = &mut document {
            m.shift_remove("proof");
        }
        let created = php_string(proof.get("created")).ok_or(NeedsPhp)?;
        let config = c::proof_config(&document, &vm, &created);
        let data = c::proof_hash_data(&document, &config)?;
        Ok(if c::ed25519_verify(&public, &data, &sig) { (true, "ok") } else { (false, "signature_mismatch") })
    }

    /// Signs `$document` as `constanciaSignCredential` does, with a fixed `created`.
    pub fn sign_document(&self, document: Value, created: &str) -> R<Value> {
        let vm = format!("{}#{}", self.issuer_did(), self.key_id);
        let mut config = c::proof_config(&document, &vm, created);
        let sig = c::ed25519_sign(&self.seed, &c::proof_hash_data(&document, &config)?).ok_or(NeedsPhp)?;
        if let Value::Object(m) = &mut config {
            m.shift_remove("@context");
            m.insert("proofValue".into(), Value::String(format!("z{}", c::base58_encode(&sig))));
        }
        let mut out = document;
        if let Value::Object(m) = &mut out {
            if !m.contains_key("proof") {
                m.insert("proof".into(), config);
            }
        }
        Ok(out)
    }

    /// `constanciaVerifyPackage($files, $didDoc, $caFile)`.
    pub fn verify_package(&self, files: &[(String, Vec<u8>)]) -> R<Value> {
        let decode = |name: &str| -> R<Option<Value>> {
            match c::cod_file(files, name) {
                Some(b) => phpjson::decode(b),
                None => Ok(None),
            }
        };
        let signed = decode("credential.json")?.filter(phpjson::is_array);
        let receipt = decode("receipt.json")?.filter(phpjson::is_array);
        let mut checks: Vec<Value> = Vec::new();
        let add = |checks: &mut Vec<Value>, id: &str, label: &str, ok: bool, detail: String| {
            checks.push(json!({"id": id, "label": label, "ok": ok, "detail": detail}));
        };
        let (Some(signed), Some(receipt)) = (signed, receipt) else {
            add(&mut checks, "package", "Paquete .cod legible", false, "Faltan credential.json o receipt.json".into());
            return Ok(json!({"ok": false, "checks": checks}));
        };
        let did = self.did()?;
        let (sig_ok, why) = self.verify_signature(&signed, did)?;
        let vm = php_string(dig(&signed, &["proof", "verificationMethod"])).ok_or(NeedsPhp)?;
        add(&mut checks, "signature", "Firma Ed25519 (eddsa-jcs-2022) válida contra el DID", sig_ok, if sig_ok { vm.clone() } else { why.into() });

        let fingerprint = c::sha512_hex(c::jcs(&signed)?.as_bytes());
        let rfp = php_string(receipt.get("fingerprint")).ok_or(NeedsPhp)?;
        add(&mut checks, "jcs_hash", "Huella = SHA-512 de la credencial canonicalizada (JCS)", c::hash_equals(&fingerprint, &rfp), format!("{}…", &fingerprint[..32]));

        let asset = dig(&signed, &["credentialSubject", "asset"]);
        let digest = php_string(asset.and_then(|a| dig(a, &["digest", "value"]))).ok_or(NeedsPhp)?;
        let merkle = asset.and_then(|a| dig(a, &["merkleRoot"])).filter(|v| !v.is_null());
        let mut commit = c::is_hex(&digest, 128);
        let mut detail = "SHA-512 del activo".to_string();
        if let Some(raw) = c::cod_file(files, "manifest.json") {
            let manifest = phpjson::decode(raw)?;
            if commit {
                match manifest.as_ref().filter(|m| phpjson::is_array(m)) {
                    None => {
                        commit = false;
                        detail = "Raíz Merkle recalculada del manifiesto".into();
                    }
                    Some(m) => match c::merkle_root(m)? {
                        None => {
                            commit = false;
                            detail = "Manifiesto inválido".into();
                        }
                        Some(root) => {
                            commit = c::hash_equals(&root, &digest) && merkle.and_then(Value::as_str) == Some(digest.as_str());
                            detail = "Raíz Merkle recalculada del manifiesto".into();
                        }
                    },
                }
            } else {
                // `$commit && …` short-circuits: the root is not computed, the detail still changes
                detail = "Raíz Merkle recalculada del manifiesto".into();
            }
        } else if merkle.is_some() {
            commit = false;
            detail = "Falta el manifiesto".into();
        }
        add(&mut checks, "commitment", "Compromiso reproducible (hash / raíz Merkle del activo)", commit, detail);

        let ca = self.ca_file.as_deref();
        let (ok, chain, gen, note) = c::tsa_verify(c::cod_file(files, "timestamp.tsr").unwrap_or(b""), &fingerprint, ca)?;
        let gen_shown = if gen.is_empty() { "—".to_string() } else { gen.clone() };
        let tsa_detail = format!("{gen_shown}{}", if chain { " · cadena verificada".to_string() } else { format!(" · cadena sin verificar ({note})") });
        add(&mut checks, "timestamp", "Sello de tiempo RFC 3161 sobre la huella", ok, tsa_detail);
        if let Some(anchor) = c::cod_file(files, "anchor-2.tsr") {
            let (aok, achain, agen, _) = c::tsa_verify(anchor, &fingerprint, ca)?;
            let shown = if agen.is_empty() { "—".to_string() } else { agen };
            add(&mut checks, "anchor", "Anclaje externo: segunda TSA independiente", aok, format!("{shown}{}", if achain { " · cadena verificada" } else { " · cadena sin verificar" }));
        }
        let issuer = php_string(signed.get("issuer")).ok_or(NeedsPhp)?;
        let holder = php_string(dig(&signed, &["credentialSubject", "holder", "id"])).ok_or(NeedsPhp)?;
        let mut controller = String::new();
        for m in did.get("verificationMethod").and_then(Value::as_array).into_iter().flatten() {
            if m.get("id").and_then(Value::as_str) == Some(vm.as_str()) {
                controller = php_string(m.get("controller")).ok_or(NeedsPhp)?;
            }
        }
        let in_assert = did.get("assertionMethod").and_then(Value::as_array).is_some_and(|a| a.iter().any(|x| x.as_str() == Some(vm.as_str())));
        let roles = !issuer.is_empty() && Some(issuer.as_str()) == did.get("id").and_then(Value::as_str) && controller == issuer && holder != issuer && in_assert;
        add(&mut checks, "roles", "Separación de roles (emisor ≠ titular; llave controlada por el emisor)", roles, issuer);
        let all = checks.iter().all(|c| c["ok"] == Value::Bool(true));
        Ok(json!({"ok": all, "checks": checks, "fingerprint": fingerprint, "genTime": gen, "chain": chain}))
    }

    /// `constanciaLedgerCheck($pdo)`, memoized for the request (as PHP's static).
    pub fn ledger_check(&mut self) -> R<Option<i64>> {
        if let Some(v) = self.ledger_break {
            return Ok(v);
        }
        let mut prev = "0".repeat(64);
        let mut out = None;
        for row in self.rows("SELECT seq, entry_json, prev_hash, entry_hash FROM ledger ORDER BY seq", &[])? {
            let entry = phpjson::decode(&row.get("entry_json").bytes())?.filter(phpjson::is_array);
            let broken = match entry {
                None => true,
                Some(e) => {
                    if !row.get("prev_hash").is(&prev) {
                        true
                    } else {
                        let V::Text(h) = row.get("entry_hash") else { return Err(NeedsPhp) };
                        !c::hash_equals(&c::ledger_hash(&prev, &e)?, h)
                    }
                }
            };
            if broken {
                out = Some(row.get("seq").int());
                break;
            }
            prev = row.s("entry_hash");
        }
        self.ledger_break = Some(out);
        Ok(out)
    }

    /// `constanciaRowByNumber($pdo, $number)` (the number already checked).
    pub fn row_by_number(&self, number: &str) -> R<Option<Row>> {
        self.row("SELECT * FROM constancias WHERE number = ?1", &[&number])
    }

    /// `constanciaPublicView($row, $h)`.
    pub fn public_view(&mut self, row: &Row, h: Option<&str>) -> R<Value> {
        let cod = c::read_cod(&row.get("cod").bytes())?.unwrap_or_default();
        let verify = self.verify_package(&cod)?;
        let ledger_break = self.ledger_check()?;
        let public = row.get("visibility").is("public");
        let fp = row.s("fingerprint");
        let tsa = if row.get("tsa_name").truthy() {
            row.get("tsa_name").json()?
        } else {
            match super::auth::parse_url_parts(row.s("tsa_url").as_bytes()) {
                None => Value::Bool(false),
                Some((_, None, _)) => Value::Null,
                Some((_, Some(h), _)) => Value::String(String::from_utf8(h).map_err(|_| NeedsPhp)?),
            }
        };
        let chain = verify.get("chain").is_some_and(|v| v == &Value::Bool(true));
        let mut view = Map::new();
        let put = |m: &mut Map<String, Value>, k: &str, v: Value| {
            m.insert(k.into(), v);
        };
        put(&mut view, "ok", Value::Bool(true));
        put(&mut view, "number", row.get("number").json()?);
        put(&mut view, "status", row.get("status").json()?);
        put(&mut view, "revokedAt", row.get("revoked_at").json()?);
        put(&mut view, "visibility", row.get("visibility").json()?);
        put(&mut view, "domain", Value::String(self.domain().to_string()));
        put(&mut view, "issuer", Value::String(self.issuer_did()));
        put(&mut view, "fingerprint", row.get("fingerprint").json()?);
        put(&mut view, "genTimeUtc", row.get("tsa_gen_time").json()?);
        put(&mut view, "genTimeAst", Value::String(c::ast_time(&row.s("tsa_gen_time"))?));
        put(&mut view, "tsa", tsa);
        put(&mut view, "template", row.get("template_version").json()?);
        put(&mut view, "verify", verify);
        put(&mut view, "ledgerIntact", Value::Bool(ledger_break.is_none()));
        put(&mut view, "sealSvg", Value::String(c::seal_svg(&row.s("seal_seed"), 180)));
        put(&mut view, "hProvided", Value::Bool(h.is_some()));
        put(&mut view, "hMatches", h.map(|h| Value::Bool(c::hash_equals(&substr(&fp, 32), &h.to_ascii_lowercase()))).unwrap_or(Value::Null));
        put(&mut view, "chainVerified", Value::Bool(chain));
        let number = row.s("number");
        let status = row.s("status");
        if let Some(p) = self.project_public(&number, &status)? {
            put(&mut view, "project", p);
        }
        if self.server_public(&number, &status)? {
            return Err(NeedsPhp); // a linked server: hashcod-nodes-lib.php's store
        }
        if public {
            put(&mut view, "holder", row.get("holder_name").json()?);
            let at = row.s("asset_type");
            let files = if row.get("manifest_json").truthy() { phpjson::decode(&row.get("manifest_json").bytes())?.unwrap_or(Value::Null) } else { Value::Null };
            put(
                &mut view,
                "asset",
                json!({"name": row.get("asset_name").json()?, "type": asset_type_label(&at).map(Value::from).unwrap_or(row.get("asset_type").json()?),
                    "version": row.get("version").json()?, "digest": row.get("digest").json()?, "merkleRoot": row.get("merkle_root").json()?, "files": files}),
            );
            let credential = phpjson::decode(&row.get("credential_json").bytes())?.unwrap_or(Value::Null);
            let ai = row.s("ai_use");
            put(&mut view, "aiUse", ai_use_label(&ai).map(Value::from).unwrap_or(row.get("ai_use").json()?));
            put(&mut view, "aiUseKey", Value::String(ai));
            let valid_from = match dig(&credential, &["validFrom"]).filter(|v| !v.is_null()) {
                Some(v) => php_string(Some(v)).ok_or(NeedsPhp)?,
                None => row.s("tsa_gen_time"),
            };
            put(&mut view, "validFrom", Value::String(valid_from));
            let take = |path: &[&str]| dig(&credential, path).cloned().unwrap_or(Value::Null);
            put(&mut view, "aiProvenance", take(&["credentialSubject", "declaration", "aiProvenance"]));
            put(&mut view, "aiProvenanceFiles", take(&["credentialSubject", "declaration", "aiProvenanceFiles"]));
            put(&mut view, "codes", take(&["credentialSubject", "codes"]));
            put(&mut view, "qsl", take(&["credentialSubject", "qsl"]));
            put(&mut view, "laboratory", take(&["credentialSubject", "laboratory"]));
        }
        Ok(Value::Object(view))
    }

    /* ---------------- projects (mode A) and linked servers (mode B) ---------------- */

    pub fn require_project_schema(&self) -> R<()> {
        self.require_columns("projects", &["takedown_reason", "taken_down_at"])?;
        self.require("table", "project_files")?;
        self.require("table", "project_usage")
    }

    /// `constanciaProjectPublic($pdo, $number, $status)`.
    fn project_public(&self, number: &str, status: &str) -> R<Option<Value>> {
        if status != "vigente" {
            return Ok(None);
        }
        self.require_project_schema()?;
        let Some(p) = self.row("SELECT * FROM projects WHERE number = ?1", &[&number])? else { return Ok(None) };
        if !p.get("status").is("published") {
            return Ok(None);
        }
        let slug = p.s("slug");
        Ok(Some(json!({"url": format!("https://{slug}.{}", self.projects_domain_name()), "slug": slug})))
    }

    /// Whether `constanciaServerPublic` would look the linked server up (then only PHP answers).
    fn server_public(&self, number: &str, status: &str) -> R<bool> {
        if status != "vigente" {
            return Ok(false);
        }
        self.require("table", "constancia_servers")?;
        Ok(self.row("SELECT * FROM constancia_servers WHERE number = ?1", &[&number])?.is_some())
    }

    pub fn projects_domain_name(&self) -> String {
        self.projects_domain.clone().unwrap_or_else(|| format!("p.{}", self.domain()))
    }

    /* ---------------- OpenTimestamps ---------------- */

    pub fn require_ots_schema(&self) -> R<()> {
        self.require_columns("ots_proofs", &["bitcoin_height"])
    }

    /// `constanciaOtsProof($pdo, $number)`: the row and the decoded proof.
    pub fn ots_proof(&self, number: &str) -> R<Option<(Row, Vec<u8>)>> {
        self.require_ots_schema()?;
        let Some(row) = self.row(
            "SELECT number, sha256, proof_b64, calendars, status, bitcoin_height, created_at, updated_at FROM ots_proofs WHERE number = ?1",
            &[&number],
        )?
        else {
            return Ok(None);
        };
        let proof = b64_strict(&row.s("proof_b64"))?.unwrap_or_default();
        Ok(Some((row, proof)))
    }

    /* ---------------- content credential ---------------- */

    /// `constanciaContentCredential($row)`: `Ok(None)` where PHP returns null.
    pub fn content_credential(&self, row: &Row) -> R<Option<Value>> {
        let files = c::read_cod(&row.get("cod").bytes())?.unwrap_or_default();
        let bytes = c::cod_file(&files, "credential.json").unwrap_or(b"");
        let signed = if bytes.is_empty() { None } else { phpjson::decode(bytes)? };
        let Some(signed) = signed.filter(phpjson::is_array) else { return Ok(None) };
        let Some(subject) = signed.get("credentialSubject").filter(|v| phpjson::is_array(v)) else { return Ok(None) };
        let asset = subject.get("asset");
        let declaration = subject.get("declaration");
        let ai_use = php_string(declaration.and_then(|d| dig(d, &["aiUse"])).filter(|v| !v.is_null()).or(Some(&Value::String("none".into())))).ok_or(NeedsPhp)?;
        let term = digital_source(&ai_use).unwrap_or("digitalCreation");
        let source = format!("https://{}/vocab/digital-source-type#{term}", self.domain());
        let provenance = declaration.and_then(|d| dig(d, &["aiProvenance"])).filter(|v| phpjson::is_array(v)).cloned();
        let mut per_file: Vec<(String, Value)> = Vec::new();
        let pf = declaration.and_then(|d| dig(d, &["aiProvenanceFiles"])).cloned().unwrap_or(Value::Null);
        let pf_items: Vec<Value> = match &pf {
            Value::Null => Vec::new(),
            v if phpjson::is_array(v) => phpjson::values(v).into_iter().cloned().collect(),
            other => vec![other.clone()],
        };
        for p in pf_items {
            let Value::Object(m) = &p else {
                if let Value::Array(_) = p {
                    continue; // a list has no "path"
                }
                continue;
            };
            let Some(path) = m.get("path").filter(|v| !v.is_null()) else { continue };
            let key = php_string(Some(path)).ok_or(NeedsPhp)?;
            let mut rest = m.clone();
            rest.shift_remove("path");
            match per_file.iter_mut().find(|(k, _)| *k == key) {
                Some(slot) => slot.1 = Value::Object(rest),
                None => per_file.push((key, Value::Object(rest))),
            }
        }
        let mut ingredients: Vec<Value> = Vec::new();
        if let Some(raw) = c::cod_file(&files, "manifest.json") {
            let manifest = phpjson::decode(raw)?;
            if let Some(m) = manifest.filter(|m| phpjson::is_array(m) && phpjson::count(m) > 0) {
                for f in phpjson::values(&m) {
                    let fm = |k: &str| match f {
                        Value::Object(o) => o.get(k),
                        _ => None,
                    };
                    let path = php_string(fm("path")).ok_or(NeedsPhp)?;
                    let sha = php_string(fm("sha512")).ok_or(NeedsPhp)?.to_ascii_lowercase();
                    let mut entry = json!({"path": path, "digest": {"alg": "SHA-512", "value": sha}, "digitalSourceType": source});
                    let p = per_file.iter().find(|(k, _)| *k == path).map(|(_, v)| v.clone()).or_else(|| provenance.clone());
                    if let Some(p) = p.filter(|p| php_truthy(p)) {
                        entry["aiProvenance"] = p;
                    }
                    ingredients.push(entry);
                }
            }
        }
        let number = row.s("number");
        let fingerprint = c::sha512_hex(bytes);
        let valid_from = php_string(signed.get("validFrom")).ok_or(NeedsPhp)?;
        let issuer = php_string(signed.get("issuer")).ok_or(NeedsPhp)?;
        let mut action = json!({"action": "c2pa.created", "when": valid_from, "digitalSourceType": source});
        if let Some(g) = provenance.as_ref().and_then(|p| p.get("generator")).filter(|g| !g.is_null()) {
            if php_truthy(provenance.as_ref().unwrap_or(&Value::Null)) {
                action["softwareAgent"] = g.clone();
            }
        }
        let af = |k: &str| asset.and_then(|a| dig(a, &[k]));
        let mut content = json!({
            "name": php_string(af("name")).ok_or(NeedsPhp)?, "type": php_string(af("type")).ok_or(NeedsPhp)?, "version": php_string(af("version")).ok_or(NeedsPhp)?,
            "digest": af("digest").cloned().unwrap_or(Value::Null), "merkleRoot": af("merkleRoot").cloned().unwrap_or(Value::Null), "digitalSourceType": source,
        });
        if let Some(p) = provenance.as_ref().filter(|p| php_truthy(p)) {
            content["aiProvenance"] = p.clone();
        }
        if !ingredients.is_empty() {
            content["files"] = Value::Array(ingredients);
        }
        let document = json!({
            "@context": ["https://www.w3.org/ns/credentials/v2"],
            "id": format!("urn:hashcod:content-credential:{number}"),
            "type": ["VerifiableCredential", "HashcodContentCredential"],
            "issuer": issuer,
            "validFrom": valid_from,
            "credentialSubject": {
                "format": "hashcod-content-credential/1",
                "claimGenerator": "Hashcod Constancias",
                "content": content,
                "actions": [action],
                "constancia": {"number": number, "fingerprint": fingerprint, "aiUse": ai_use,
                    "verifyUrl": self.verify_url(&number, Some(&fingerprint)),
                    "credentialUrl": format!("https://{}/api/constancia/public/{number}.jsonld", self.domain())},
            },
        });
        Ok(Some(self.sign_document(document, &valid_from)?))
    }

    /* ---------------- HSC ---------------- */

    /// `constanciaHscRecord($pdo, $row)`.
    pub fn hsc_record(&self, row: &Row) -> R<Option<Value>> {
        if !row.get("visibility").is("public") {
            return Ok(None);
        }
        let number = row.s("number");
        let hash = row.s("ledger_hash");
        if !is_number(&number) || !c::is_hex(&hash, 64) {
            return Ok(None);
        }
        let Some(issued) = self.row("SELECT seq, entry_json, prev_hash, entry_hash FROM ledger WHERE entry_hash = ?1 LIMIT 1", &[&hash])? else { return Ok(None) };
        let Some(entry) = phpjson::decode(&issued.get("entry_json").bytes())?.filter(phpjson::is_array) else { return Ok(None) };
        let fp_eq = strict_eq(entry.get("fingerprint"), row.get("fingerprint"))?;
        if entry.get("event").and_then(Value::as_str) != Some("issued") || entry.get("number").and_then(Value::as_str) != Some(number.as_str()) || !fp_eq {
            return Ok(None);
        }
        if !c::hash_equals(&hash, &c::ledger_hash(&issued.s("prev_hash"), &entry)?) {
            return Ok(None);
        }
        Ok(Some(json!({
            "schema": "hashcod-hsc-v1", "symbol": "HSC", "id": number, "status": row.get("status").json()?, "issuer": self.issuer_did(),
            "assetSha512": row.get("digest").json()?, "credentialSha512": row.get("fingerprint").json()?,
            "issuedAt": entry.get("genTime").cloned().unwrap_or(Value::Null),
            "issuance": {"sequence": issued.get("seq").int(), "previousHash": issued.get("prev_hash").json()?, "entryHash": issued.get("entry_hash").json()?,
                "canonicalEvent": c::jcs(&entry)?},
            "links": {"record": format!("/api/constancia/public/hsc/{number}"), "verify": self.verify_url(&number, None),
                "credential": format!("/api/constancia/public/{number}.jsonld"), "ledgerHead": "/api/constancia/ledger-head"},
        })))
    }

    /// `constanciaHscOwner($pdo, $number)`; `Err` where PHP throws (an invalid ownership event).
    pub fn hsc_owner(&self, number: &str) -> R<Value> {
        let Some(row) = self.row(
            "SELECT seq, prev_hash, entry_hash, entry_json FROM ledger
        WHERE json_extract(entry_json, '$.event') IN ('hsc-assigned', 'hsc-transferred') AND json_extract(entry_json, '$.number') = ?1 ORDER BY seq DESC LIMIT 1",
            &[&number],
        )?
        else {
            return Ok(Value::Null);
        };
        let entry = phpjson::decode(&row.get("entry_json").bytes())?.filter(phpjson::is_array).ok_or(NeedsPhp)?;
        let to = entry.get("to").and_then(Value::as_str).filter(|t| t.len() == 69 && t.starts_with("hsc1-") && t[5..].bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)));
        let V::Text(eh) = row.get("entry_hash") else { return Err(NeedsPhp) };
        let Some(to) = to else { return Err(NeedsPhp) };
        if !c::hash_equals(eh, &c::ledger_hash(&row.s("prev_hash"), &entry)?) {
            return Err(NeedsPhp);
        }
        Ok(json!({"address": to, "hash": row.get("entry_hash").json()?, "previousHash": row.get("prev_hash").json()?,
            "sequence": row.get("seq").int(), "event": entry, "canonicalEvent": row.get("entry_json").json()?}))
    }

    /* ---------------- ledger anchors, transparency ---------------- */

    pub fn require_anchor_schema(&self) -> R<()> {
        self.require("table", "ledger_anchors")?;
        self.require("trigger", "ledger_anchors_no_update")?;
        self.require("trigger", "ledger_anchors_no_delete")?;
        self.require("index", "ledger_anchors_position")
    }

    /// `constanciaLedgerAnchorPublic($pdo)`.
    pub fn anchor_public(&self) -> R<Option<Map<String, Value>>> {
        use base64::Engine;
        self.require_anchor_schema()?;
        let Some(row) = self.row("SELECT * FROM ledger_anchors ORDER BY id DESC LIMIT 1", &[])? else { return Ok(None) };
        let b64 = |v: &V| base64::engine::general_purpose::STANDARD.encode(v.bytes());
        let mut tokens = json!({"primary": b64(row.get("tsr_primary"))});
        if !row.get("tsr_external").is_null() {
            tokens["external"] = Value::String(b64(row.get("tsr_external")));
        }
        let mut out = Map::new();
        out.insert("head".into(), phpjson::decode(&row.get("head_json").bytes())?.unwrap_or(Value::Null));
        out.insert("fingerprint".into(), row.get("fingerprint").json()?);
        out.insert("fingerprintAlg".into(), "sha512(JCS(head))".into());
        out.insert("anchors".into(), phpjson::decode(&row.get("anchors_json").bytes())?.unwrap_or(Value::Null));
        out.insert("timestampTokens".into(), tokens);
        out.insert("did".into(), Value::String(format!("https://{}/.well-known/did.json", self.domain())));
        out.insert("anchoredAt".into(), Value::String(c::gmdate_iso(row.get("created_at").int())));
        Ok(Some(out))
    }

    /// `constanciaLedgerAnchorVerify($published, $did, $caFile)`.
    fn anchor_verify(&self, published: &Map<String, Value>) -> R<(bool, Value)> {
        use base64::Engine;
        let head = published.get("head").filter(|h| phpjson::is_array(h)).cloned().unwrap_or(Value::Array(Vec::new()));
        let mut checks = Map::new();
        let sig = self.verify_signature(&head, self.did()?)?.0;
        checks.insert("signature".into(), sig.into());
        let ty = match head.get("type") {
            None | Some(Value::Null) => false,
            Some(v) if phpjson::is_array(v) => phpjson::values(v).iter().any(|x| x.as_str() == Some("HashcodLedgerHead")),
            Some(v) => v.as_str() == Some("HashcodLedgerHead"),
        };
        checks.insert("type".into(), ty.into());
        let fingerprint = if phpjson::count(&head) > 0 { c::sha512_hex(c::jcs(&head)?.as_bytes()) } else { String::new() };
        let pfp = php_string(published.get("fingerprint")).ok_or(NeedsPhp)?;
        let fp_ok = !fingerprint.is_empty() && c::hash_equals(&fingerprint, &pfp);
        checks.insert("fingerprint".into(), fp_ok.into());
        let tokens = published.get("timestampTokens").filter(|t| phpjson::is_array(t));
        let mut any = false;
        for role in ["primary", "external"] {
            let Some(tok) = tokens.and_then(|t| t.get(role)).filter(|v| !v.is_null()) else { continue };
            let s = php_string(Some(tok)).ok_or(NeedsPhp)?;
            let (ok, chain, gen) = match base64::engine::general_purpose::STANDARD.decode(&s) {
                Ok(reply) => {
                    let (ok, chain, gen, _) = c::tsa_verify(&reply, &fingerprint, self.ca_file.as_deref())?;
                    (ok, chain, gen)
                }
                Err(_) => return Err(NeedsPhp),
            };
            checks.insert(format!("tsa_{role}"), (ok && chain).into());
            checks.insert(format!("tsa_{role}_time"), gen.into());
            any = any || (ok && chain);
        }
        checks.insert("timestamped".into(), any.into());
        Ok((sig && ty && fp_ok && any, Value::Object(checks)))
    }

    /// `constanciaTransparencyData($pdo)`.
    pub fn transparency(&mut self) -> R<Value> {
        self.require_anchor_schema()?;
        self.require_ots_schema()?;
        let total = self.count("SELECT COUNT(*) FROM constancias", &[])?;
        let revoked = self.count("SELECT COUNT(*) FROM constancias WHERE status = 'revocada'", &[])?;
        let entries = self.count("SELECT COUNT(*) FROM ledger", &[])?;
        let anchored = self.count("SELECT COUNT(*) FROM ots_proofs", &[])?;
        let confirmed = self.count("SELECT COUNT(*) FROM ots_proofs WHERE status = 'complete'", &[])?;
        let brk = self.ledger_check()?;
        let mut history = Vec::new();
        for a in self.rows("SELECT id, ledger_seq, head_hash, fingerprint, anchors_json, created_at FROM ledger_anchors ORDER BY id DESC LIMIT 60", &[])? {
            let anchors = phpjson::decode(&a.get("anchors_json").bytes())?.filter(php_truthy).unwrap_or(Value::Array(Vec::new()));
            if !phpjson::is_array(&anchors) {
                return Err(NeedsPhp); // array_filter() on a scalar: a TypeError in PHP
            }
            let tsa: Vec<Value> = phpjson::values(&anchors)
                .into_iter()
                .filter(|x| phpjson::is_array(x))
                .map(|x| {
                    json!({"role": x.get("role").filter(|v| !v.is_null()).cloned().unwrap_or("".into()),
                        "status": x.get("status").filter(|v| !v.is_null()).cloned().unwrap_or("".into()),
                        "genTime": x.get("genTime").cloned().unwrap_or(Value::Null)})
                })
                .collect();
            history.push(json!({"seq": a.get("ledger_seq").int(), "headHash": a.get("head_hash").json()?, "fingerprint": a.get("fingerprint").json()?,
                "anchoredAt": c::gmdate_iso(a.get("created_at").int()), "tsa": tsa}));
        }
        let head = self.anchor_public()?;
        let verify = match &head {
            Some(h) => Some(self.anchor_verify(h)?),
            None => None,
        };
        let last = self.row("SELECT seq, entry_hash FROM ledger ORDER BY seq DESC LIMIT 1", &[])?;
        Ok(json!({
            "ok": true, "domain": self.domain(), "issuer": self.issuer_did(), "generatedAt": c::gmdate_iso(now()),
            "ledger": {"entries": entries, "intact": brk.is_none(), "breakAt": brk, "lastSeq": last.as_ref().map(|l| l.get("seq").int()).unwrap_or(0),
                "lastHash": match &last { Some(l) => l.get("entry_hash").json()?, None => Value::Null }},
            "constancias": {"total": total, "vigentes": total - revoked, "revoked": revoked, "anchoredInBitcoin": anchored, "confirmedInBitcoin": confirmed},
            "head": head.map(Value::Object).unwrap_or(Value::Null),
            "headChecks": verify.as_ref().map(|v| v.1.clone()).unwrap_or(Value::Null),
            "headValid": verify.as_ref().map(|v| Value::Bool(v.0)).unwrap_or(Value::Null),
            "history": history,
        }))
    }
}

/// Settings of the projects (`HASHCOD_PROJECT_*`), read once per request.
impl Store {
    pub fn load_projects_cfg(&mut self, ctx: &Ctx) -> R<()> {
        let d = cenv(ctx, "HASHCOD_PROJECTS_DOMAIN", "")?.to_ascii_lowercase();
        let d = php_trim(&d).to_string();
        // /^[a-z0-9.-]+\.[a-z]{2,}$/
        let ok = {
            let tld_len = d.bytes().rev().take_while(|b| b.is_ascii_lowercase()).count();
            let head = &d[..d.len() - tld_len];
            tld_len >= 2 && head.len() >= 2 && head.ends_with('.') && head[..head.len() - 1].bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'-')
        };
        if d.ends_with('\n') {
            return Err(NeedsPhp);
        }
        self.projects_domain = ok.then_some(d);
        Ok(())
    }
}

/* ---------------------------------------------------------------- helpers ---------------------------------------------------------------- */

/// `$a['x']['y'] ?? null` on a decoded value: `None` where any level is missing or not an array.
pub fn dig<'a>(v: &'a Value, path: &[&str]) -> Option<&'a Value> {
    let mut cur = v;
    for k in path {
        cur = match cur {
            Value::Object(m) => m.get(*k)?,
            Value::Array(a) => k.parse::<usize>().ok().filter(|_| !k.starts_with('+') && (k.len() == 1 || !k.starts_with('0'))).and_then(|i| a.get(i))?,
            _ => return None,
        };
    }
    Some(cur).filter(|v| !v.is_null())
}

/// `substr($s, 0, $n)` (bytes; a cut inside a UTF-8 sequence keeps the valid prefix only, never reached by hex values).
pub fn substr(s: &str, n: usize) -> String {
    let mut end = s.len().min(n);
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    s[..end].to_string()
}

/// PHP truthiness of a decoded value.
pub fn php_truthy(v: &Value) -> bool {
    !phpjson::empty(Some(v))
}

/// `$value === $column` for a decoded value and a database column.
fn strict_eq(a: Option<&Value>, b: &V) -> R<bool> {
    Ok(match (a.unwrap_or(&Value::Null), b) {
        (Value::Null, V::Null) => true,
        (Value::String(s), V::Text(t)) => s == t,
        (Value::Number(n), V::Int(i)) => n.as_i64() == Some(*i),
        (Value::Number(_), V::Real(_)) => return Err(NeedsPhp),
        _ => false,
    })
}

/// `CONSTANCIA_ASSET_TYPES[$k]`.
pub fn asset_type_label(k: &str) -> Option<&'static str> {
    Some(match k {
        "model" => "Modelo",
        "weights" => "Pesos",
        "dataset" => "Dataset",
        "prompt" => "Prompt",
        "prompt_pack" => "Paquete de prompts",
        "agent" => "Agente",
        "skill" => "Skill",
        "code" => "Código",
        "output" => "Output",
        _ => return None,
    })
}

/// `CONSTANCIA_AI_USE[$k]`.
pub fn ai_use_label(k: &str) -> Option<&'static str> {
    Some(match k {
        "none" => "Ninguno",
        "assisted" => "Asistido",
        "generated" => "Generado",
        _ => return None,
    })
}

/// `CONSTANCIA_DIGITAL_SOURCE[$k]`.
fn digital_source(k: &str) -> Option<&'static str> {
    Some(match k {
        "none" => "digitalCreation",
        "assisted" => "compositeWithTrainedAlgorithmicMedia",
        "generated" => "trainedAlgorithmicMedia",
        _ => return None,
    })
}

/// `constanciaPublicHost()`: the HTTPS host this request came in on, when it looks like a public domain name.
fn public_host(ctx: &Ctx) -> String {
    let host = php_trim(&ctx.header("host").unwrap_or_default()).to_ascii_lowercase();
    if !super::auth::is_https(ctx) || host.len() < 4 || host.len() > 120 {
        return String::new();
    }
    // ([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}
    let labels: Vec<&str> = host.split('.').collect();
    let tld = labels.last().copied().unwrap_or("");
    let ok = labels.len() >= 2
        && tld.len() >= 2
        && tld.bytes().all(|b| b.is_ascii_lowercase())
        && labels[..labels.len() - 1].iter().all(|l| {
            !l.is_empty() && l.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') && !l.starts_with('-') && !l.ends_with('-')
        });
    let ipv4 = labels.len() == 4 && labels.iter().all(|l| !l.is_empty() && l.bytes().all(|b| b.is_ascii_digit()));
    if ok && !ipv4 { host } else { String::new() }
}

/// `constanciaPublicKeys()` as far as it only reads: `keys.json` must exist and hold an array.
fn public_keys(data_dir: &Path) -> R<Vec<Value>> {
    let raw = std::fs::read(data_dir.join("keys.json")).map_err(sql_err)?;
    let v = phpjson::decode(&raw)?.filter(phpjson::is_array).ok_or(NeedsPhp)?;
    let mut out = Vec::new();
    for r in phpjson::values(&v) {
        let Value::Object(m) = r else {
            if let Value::Array(_) = r {
                continue;
            }
            continue;
        };
        let id = php_string(m.get("id")).ok_or(NeedsPhp)?;
        let mb = php_string(m.get("publicKeyMultibase")).ok_or(NeedsPhp)?;
        if re_key_id(&id)? && c::public_key_from_multikey(&mb).is_some() {
            out.push(r.clone());
        }
    }
    Ok(out)
}

/// `file_put_contents($path, $data, LOCK_EX)`.
pub fn put_locked(path: &Path, data: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    use std::os::unix::io::AsRawFd;
    let mut f = std::fs::OpenOptions::new().write(true).create(true).truncate(false).open(path)?;
    unsafe {
        libc::flock(f.as_raw_fd(), libc::LOCK_EX);
    }
    f.set_len(0)?;
    f.write_all(data)?;
    unsafe {
        libc::flock(f.as_raw_fd(), libc::LOCK_UN);
    }
    Ok(())
}
