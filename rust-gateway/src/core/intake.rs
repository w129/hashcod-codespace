//! The signed intake's mailbox (signed-intake-lib.php, docs/SIGNED_INTAKE.md) as the public route uses it: the local
//! store under `HASHCOD_INTAKE_DIR` or `data_storage/intake` (PostgreSQL's shared KV store is PHP's: the caller checks
//! `shared_kv_enabled` first), the ML-DSA-87 signing key (generated and used through scripts/mldsa87_access.py, the
//! program PHP runs; kept encrypted with the platform's data key), the administrator's ML-KEM-1024 public key, the
//! envelope check and the signed record.

use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};
use sha3::{Digest as _, Sha3_256};

use super::{phpjson, Ctx, Step};

pub const DOMAIN: &str = "hashcod-intake-v1\n";
pub const MAX_FILES: usize = 8;
pub const MAX_FILE: usize = 10_485_760;
pub const MAX_TOTAL: usize = 26_214_400;
pub const TAG: usize = 16;
const MAX_PERSONAL: usize = 24_576;
const KEM_CT: usize = 1568;
pub const KEM_PK: usize = 1568;
const MAX_ITEMS: usize = 2000;
const CHUNK: usize = 4_194_304;
const AVATARS: &[&str] = &["original", "mujer", "rizos", "gafas", "barba", "coleta", "canas", "gorra"];

pub fn fp(raw: &[u8]) -> String {
    super::admin_auth::hex(&Sha3_256::digest(raw))
}

/// `intakeCanonical($v)`: object keys sorted (byte order), lists kept, `JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE`.
pub fn canonical(v: &Value) -> String {
    fn sort(v: &Value) -> Value {
        match v {
            Value::Object(m) => {
                let mut keys: Vec<&String> = m.keys().collect();
                keys.sort();
                Value::Object(keys.into_iter().map(|k| (k.clone(), sort(&m[k]))).collect())
            }
            Value::Array(a) => Value::Array(a.iter().map(sort).collect()),
            other => other.clone(),
        }
    }
    String::from_utf8(phpjson::encode(&sort(v), phpjson::UNICODE_SLASHES)).unwrap_or_default()
}

/// `intakeB64($v, $len, $max)`: strict base64 of the expected (or at most `max`) length.
pub fn b64(v: Option<&Value>, len: usize, max: usize) -> Option<Vec<u8>> {
    let s = v.and_then(Value::as_str).filter(|s| !s.is_empty())?;
    let raw = super::env::php_base64_decode_strict(s.as_bytes())?;
    if (len != 0 && raw.len() != len) || (max != 0 && raw.len() > max) {
        return None;
    }
    Some(raw)
}

fn b64e(raw: &[u8]) -> String {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD.encode(raw)
}

/// PHP's lenient `base64_decode($s)` (invalid characters skipped).
fn b64_lenient(s: &str) -> Vec<u8> {
    let clean: String = s.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '+' || *c == '/').collect();
    super::env::php_base64_decode_strict(clean.as_bytes()).unwrap_or_default()
}

pub fn new_id() -> String {
    const ABC: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    let mut buf = [0u8; 12];
    getrandom::getrandom(&mut buf).expect("system randomness");
    format!("D5-{}", buf.iter().map(|b| ABC[(b & 31) as usize] as char).collect::<String>())
}

pub fn valid_id(id: &str) -> bool {
    id.len() == 15 && id.starts_with("D5-") && id[3..].bytes().all(|b| b.is_ascii_uppercase() || (b'2'..=b'7').contains(&b))
}

fn valid_eid(v: Option<&Value>) -> bool {
    v.and_then(Value::as_str).is_some_and(|s| s.len() == 22 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'))
}

/* ---------------------------------------------------------------- the store ---------------------------------------------------------------- */

pub struct Store {
    base: PathBuf,
    data_key: [u8; 32],
    app: PathBuf,
    keys: Option<Keys>,
}

#[derive(Clone)]
pub struct Keys {
    pub dsa_pk: Value,
    dsa_sk: String,
    pub dsa_fp: String,
}

/// Errors PHP turns into its 503 (a `RuntimeException`).
#[derive(Debug)]
pub struct Unavailable;

impl Store {
    /// The store for this request; `Php` when it is the shared database, or the data key is PHP's alone.
    pub fn open(ctx: &Ctx) -> Step<Store> {
        if super::env::shared_kv_enabled() {
            return Step::Php;
        }
        let data_key = crate::step!(super::secrets_data::data_key(&ctx.env));
        let base = std::env::var("HASHCOD_INTAKE_DIR").ok().filter(|v| !v.is_empty()).map(PathBuf::from).unwrap_or_else(|| ctx.env.app_dir.join("data_storage/intake"));
        Step::Go(Store { base, data_key, app: ctx.env.app_dir.clone(), keys: None })
    }

    /// `intakeDir($sub)` (created 0700).
    fn dir(&self, sub: &str) -> PathBuf {
        let d = if sub.is_empty() { self.base.clone() } else { self.base.join(sub) };
        if !d.is_dir() {
            use std::os::unix::fs::DirBuilderExt;
            let _ = std::fs::DirBuilder::new().recursive(true).mode(0o700).create(&d);
        }
        d
    }

    fn path(&self, key: &str) -> PathBuf {
        let mut parts: Vec<&str> = key.split('/').collect();
        let file = parts.pop().unwrap_or("");
        self.dir(&parts.join("/")).join(file)
    }

    pub fn get(&self, key: &str) -> Option<Vec<u8>> {
        let f = self.path(key);
        if f.is_file() { Some(std::fs::read(&f).unwrap_or_default()) } else { None }
    }

    fn put(&self, key: &str, value: &[u8]) -> Result<(), Unavailable> {
        let f = self.path(key);
        super::constancia_db::put_locked(&f, value).map_err(|_| Unavailable)?;
        let _ = std::fs::set_permissions(&f, std::fs::Permissions::from_mode(0o600));
        Ok(())
    }

    fn insert_once(&self, key: &str, value: &[u8]) -> bool {
        use std::io::Write;
        let f = self.path(key);
        let Ok(mut h) = std::fs::OpenOptions::new().write(true).create_new(true).open(&f) else { return false };
        let _ = h.write_all(value);
        drop(h);
        let _ = std::fs::set_permissions(&f, std::fs::Permissions::from_mode(0o600));
        true
    }

    /// `intakeIds()`.
    fn ids(&self) -> Vec<String> {
        let Ok(entries) = std::fs::read_dir(self.dir("item")) else { return Vec::new() };
        entries.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| n.starts_with("D5-") && valid_id(n)).collect()
    }

    /// `intakeKeys()` (generated the first time, as PHP does).
    pub async fn keys(&mut self) -> Result<Keys, Unavailable> {
        if let Some(k) = &self.keys {
            return Ok(k.clone());
        }
        let mut raw = self.get("keys");
        if raw.is_none() {
            let dsa = super::pq_script::mldsa(&self.app, "keygen-json", &json!([])).await.ok_or(Unavailable)?;
            let created = super::constancia::gmdate_iso(super::auth::now());
            let created = format!("{}+00:00", created.trim_end_matches('Z'));
            let set = json!({"v": 2, "createdAt": created, "dsa_pk": phpjson::get(&dsa, "public_key_b64"), "dsa_sk": phpjson::get(&dsa, "secret_key_b64")});
            let plain = phpjson::encode(&set, phpjson::DEFAULT);
            self.insert_once("keys", super::secrets_data::encrypt(&self.data_key, &plain).as_bytes());
            raw = self.get("keys");
        }
        let plain = super::secrets_data::decrypt(&self.data_key, &raw.unwrap_or_default()).map_err(|_| Unavailable)?;
        let set = phpjson::decode(&plain).ok().flatten().filter(phpjson::is_array).ok_or(Unavailable)?;
        if phpjson::empty(phpjson::get(&set, "dsa_pk")) || phpjson::empty(phpjson::get(&set, "dsa_sk")) {
            return Err(Unavailable);
        }
        let pk = phpjson::get(&set, "dsa_pk").cloned().unwrap_or(Value::Null);
        let pk_str = phpjson::strval(Some(&pk)).map_err(|_| Unavailable)?;
        let sk = phpjson::strval(phpjson::get(&set, "dsa_sk")).map_err(|_| Unavailable)?;
        let keys = Keys { dsa_fp: fp(&b64_lenient(&pk_str)), dsa_pk: pk, dsa_sk: sk };
        self.keys = Some(keys.clone());
        Ok(keys)
    }

    /// `intakeAdminKey()`.
    pub fn admin_key(&self) -> Option<Value> {
        let raw = self.get("adminkey").unwrap_or_default();
        let k = phpjson::decode(&raw).ok().flatten().filter(phpjson::is_array)?;
        b64(phpjson::get(&k, "publicKey"), KEM_PK, 0).map(|_| k)
    }

    /// `intakePublic()`.
    pub async fn public(&mut self) -> Result<Map<String, Value>, Unavailable> {
        let k = self.keys().await?;
        let a = self.admin_key();
        let pick = |key: &str| a.as_ref().and_then(|a| phpjson::get(a, key)).cloned().unwrap_or(Value::Null);
        let mut m = Map::new();
        m.insert("open".into(), json!(a.is_some()));
        m.insert("signature".into(), json!({"algorithm": "ML-DSA-87", "name": "Dilithium-5", "publicKey": k.dsa_pk, "fingerprint": k.dsa_fp}));
        m.insert(
            "encryption".into(),
            json!({"algorithm": "ML-KEM-1024 + HKDF-SHA256 + AES-256-GCM", "where": "browser", "info": "hashcod-intake-v2|aes-256-gcm|<eid>", "publicKey": pick("publicKey"), "fingerprint": pick("fingerprint")}),
        );
        m.insert("limits".into(), json!({"files": MAX_FILES, "fileBytes": MAX_FILE, "totalBytes": MAX_TOTAL}));
        m.insert("domain".into(), json!(DOMAIN));
        Ok(m)
    }

    /// `intakeStore($e, $now)` for a browser envelope: the receipt, or (status, error).
    pub async fn store(&mut self, e: &Envelope, now: i64) -> Result<Result<Value, (u16, String)>, Unavailable> {
        if self.ids().len() >= MAX_ITEMS {
            return Ok(Err((503, "El buzón del administrador está lleno. Escribe por WhatsApp.".into())));
        }
        let k = self.keys().await?;
        let id = new_id();
        let files: Vec<Value> = e
            .files
            .iter()
            .enumerate()
            .map(|(n, (nonce, ct))| json!({"n": n, "nonce": b64e(nonce), "ctSha512": super::constancia::sha512_hex(ct), "ctSize": ct.len(), "chunks": ct.len().div_ceil(CHUNK)}))
            .collect();
        let at = super::constancia::gmdate_iso(now);
        let manifest = json!({
            "kind": "hashcod-intake", "v": 2, "id": id, "eid": e.eid, "receivedAt": at, "avatar": e.avatar,
            "encryption": {"kem": "ML-KEM-1024", "kdf": "HKDF-SHA256", "aead": "AES-256-GCM", "by": "browser", "recipientKeySha3": e.admin_fp, "kemCiphertextSha512": super::constancia::sha512_hex(&e.kem_ct)},
            "personal": {"nonce": b64e(&e.p_nonce), "ctSha512": super::constancia::sha512_hex(&e.p_ct), "ctSize": e.p_ct.len()},
            "files": files,
            "signature": {"algorithm": "ML-DSA-87", "name": "Dilithium-5", "publicKeySha3": k.dsa_fp},
        });
        let message = format!("{DOMAIN}{}", canonical(&manifest));
        let sig = super::pq_script::mldsa(&self.app, "sign-json", &json!({"secret_key_b64": k.dsa_sk, "message": message})).await.ok_or(Unavailable)?;
        let signature = phpjson::get(&sig, "signature_b64").cloned().unwrap_or(Value::Null);
        for (n, (_, ct)) in e.files.iter().enumerate() {
            for (c, piece) in ct.chunks(CHUNK).enumerate() {
                self.put(&format!("blob/{id}/{n}-{c}"), b64e(piece).as_bytes())?;
            }
        }
        let record = json!({"manifest": manifest, "signedMessage": message, "signature": signature, "kemCiphertext": b64e(&e.kem_ct), "personal": b64e(&e.p_ct), "seenAt": null});
        self.put(&format!("item/{id}"), &phpjson::encode(&record, phpjson::UNICODE_SLASHES))?;
        let sig_str = phpjson::strval(Some(&signature)).unwrap_or_default();
        let receipt = json!({
            "id": id, "receivedAt": at, "algorithm": "ML-DSA-87 (Dilithium-5)", "signedMessage": message, "signature": signature,
            "publicKey": k.dsa_pk, "publicKeySha3": k.dsa_fp, "signatureSha3": fp(&b64_lenient(&sig_str)),
            "files": record["manifest"]["files"].as_array().cloned().unwrap_or_default().iter().map(|f| json!({"ctSize": f["ctSize"], "ctSha512": f["ctSha512"]})).collect::<Vec<_>>(),
        });
        Ok(Ok(receipt))
    }
}

/// A checked browser envelope (`intakeCheckEnvelope`'s clean result).
pub struct Envelope {
    pub eid: String,
    pub avatar: String,
    pub kem_ct: Vec<u8>,
    pub p_nonce: Vec<u8>,
    pub p_ct: Vec<u8>,
    pub files: Vec<(Vec<u8>, Vec<u8>)>,
    pub admin_fp: Value,
}

/// `intakeCheckEnvelope($env, $cts)`: the clean envelope, or (status, error).
pub fn check_envelope(store: &Store, env: &Value, cts: &[Vec<u8>]) -> Result<Envelope, (u16, &'static str)> {
    let Some(a) = store.admin_key() else { return Err((503, "El buzón del administrador aún no está abierto.")) };
    let fp = phpjson::get(&a, "fingerprint").cloned().unwrap_or(Value::Null);
    let given = phpjson::get(env, "adminKeySha3").cloned().unwrap_or_else(|| json!(""));
    if given != fp || !strict_same(&given, &fp) {
        return Err((409, "La llave del administrador cambió. Recarga la ventana y envía de nuevo."));
    }
    if !valid_eid(phpjson::get(env, "eid")) {
        return Err((400, "Sobre no válido (eid)."));
    }
    let personal = phpjson::get(env, "personal");
    let sub = |k: &str| personal.filter(|p| phpjson::is_array(p)).and_then(|p| phpjson::get(p, k));
    let kem_ct = b64(phpjson::get(env, "kemCiphertext"), KEM_CT, 0);
    let p_nonce = b64(sub("nonce"), 12, 0);
    let p_ct = b64(sub("ct"), 0, MAX_PERSONAL);
    let (Some(kem_ct), Some(p_nonce), Some(p_ct)) = (kem_ct, p_nonce, p_ct) else { return Err((400, "Sobre no válido (cifrado).")) };
    if p_ct.len() <= TAG {
        return Err((400, "Sobre no válido (cifrado)."));
    }
    let files: Vec<&Value> = phpjson::get(env, "files").filter(|f| phpjson::is_array(f)).map(phpjson::values).unwrap_or_default();
    if files.is_empty() || files.len() != cts.len() {
        return Err((400, "Añade al menos un archivo."));
    }
    if files.len() > MAX_FILES {
        return Err((400, "Máximo 8 archivos por envío."));
    }
    let mut out = Vec::new();
    let mut total = 0;
    for (n, f) in files.iter().enumerate() {
        let nonce = if phpjson::is_array(f) { b64(phpjson::get(f, "nonce"), 12, 0) } else { None };
        let size = cts[n].len();
        let Some(nonce) = nonce.filter(|_| size > TAG) else { return Err((400, "Un archivo llegó vacío o incompleto.")) };
        if size > MAX_FILE + TAG {
            return Err((400, "Un archivo pasa de 10 MB."));
        }
        total += size - TAG;
        out.push((nonce, cts[n].clone()));
    }
    if total > MAX_TOTAL {
        return Err((400, "El envío pasa de 25 MB en total."));
    }
    let avatar = phpjson::get(env, "avatar").and_then(Value::as_str).filter(|a| AVATARS.contains(a)).unwrap_or("original").to_string();
    Ok(Envelope { eid: phpjson::get(env, "eid").and_then(Value::as_str).unwrap_or("").to_string(), avatar, kem_ct, p_nonce, p_ct, files: out, admin_fp: fp })
}

/// PHP's `!==` negated for two decoded JSON values (type and value).
fn strict_same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.is_i64() == y.is_i64() && x == y,
        _ => a == b,
    }
}

pub fn base(app: &Path) -> PathBuf {
    std::env::var("HASHCOD_INTAKE_DIR").ok().filter(|v| !v.is_empty()).map(PathBuf::from).unwrap_or_else(|| app.join("data_storage/intake"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_sorts_like_ksort() {
        let v = json!({"b": 1, "a": [ {"z": "/é", "y": 2} ], "A": null});
        assert_eq!(canonical(&v), r#"{"A":null,"a":[{"y":2,"z":"/é"}],"b":1}"#);
        assert!(valid_id(&new_id()));
        assert_eq!(fp(b""), "a7ffc6f8bf1ed76651c14756a061d662f580ff4de43b49fa82d80a4b80f8434a");
    }
}
