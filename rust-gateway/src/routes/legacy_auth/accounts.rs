//! The account steps of auth.php with the store in this instance's file (`data_storage/auth/users.json`, Supabase not
//! configured): `authLoadStore`, `authSaveStore`, `authRegister`, `authLogin`, `authRecover`, `authCreateSession`, the
//! key generators, `authMarkDilithiumKeyConsumed`, and `supabaseLogActivity` (which, without Supabase, writes the local
//! activity log and the sync queue file).
//!
//! The store is read once before anything is counted (its shape decides whether PHP must answer) and again right
//! before it is changed (PHP reads it when it gets there; a store that changed in between into a shape not reproduced
//! here falls back to the first reading).
//!
//! Not reproduced: PHP mixes two external sources (the ANU quantum generator and the NIST beacon, fetched with
//! certificate checks off, cached 90 s in its per-process cache) into the operating system's random bytes before
//! deriving keys, tokens and codes; Rust takes the operating system's random bytes. Both are uniformly random and have
//! the same formats (lengths, alphabets, letter case), so no answer or file differs in kind, only in which random
//! values it holds.

use serde_json::{json, Map, Value};

use super::*;

const SECTIONS: [&str; 4] = ["users", "key_hashes", "recovery_hashes", "sessions"];

/// The account store as PHP holds it after `authLoadStore()`: the whole document, sections normalized to arrays.
#[derive(Clone)]
pub(super) struct Doc {
    map: Map<String, Value>,
}

fn obj(v: &Value) -> Option<&Map<String, Value>> {
    v.as_object()
}

/// A section as an array map (a JSON list becomes index keys, as PHP holds it).
fn as_map(v: &Value) -> Option<Map<String, Value>> {
    match v {
        Value::Object(m) => Some(m.clone()),
        Value::Array(a) => Some(a.iter().enumerate().map(|(i, v)| (i.to_string(), v.clone())).collect()),
        _ => None,
    }
}

fn is_str_or_absent(v: Option<&Value>) -> bool {
    matches!(v, None | Some(Value::String(_)))
}

impl Doc {
    /// `authLoadStore()` (Supabase not configured): the file, normalized; `Php` for shapes PHP would read in a way not
    /// reproduced here (integer keys, accounts that are not arrays or whose `id` is not their key, key fields that are
    /// not strings, recovery entries that are not arrays with a string account, numbers serde cannot hold).
    pub(super) fn load(ctx: &Ctx) -> Step<Doc> {
        let raw = step!(read_json_file(&auth_dir(ctx).join("users.json")));
        let mut map = match raw.as_ref().and_then(as_map) {
            Some(m) => m,
            None => {
                let mut m = Map::new();
                m.insert("version".into(), json!(1));
                m
            }
        };
        if map.keys().any(|k| int_like(k)) {
            return Step::Php;
        }
        for s in SECTIONS {
            let section = map.get(s).and_then(as_map).unwrap_or_default();
            if section.keys().any(|k| int_like(k)) {
                return Step::Php;
            }
            map.insert(s.into(), Value::Object(section));
        }
        let doc = Doc { map };
        for (uid, u) in doc.section("users") {
            let Some(u) = obj(u) else { return Step::Php };
            if u.get("id").and_then(Value::as_str) != Some(uid.as_str()) {
                return Step::Php;
            }
            if !["aes256_hash", "identity_hash", "recovery_hash"].iter().all(|k| is_str_or_absent(u.get(*k))) {
                return Step::Php;
            }
            match u.get("backup_codes") {
                None | Some(Value::Object(_)) | Some(Value::Array(_)) => {}
                _ => return Step::Php,
            }
            if let Some(codes) = u.get("backup_codes").and_then(as_map) {
                if codes.keys().any(|k| int_like(k)) || codes.values().any(|c| !c.is_object() && !c.is_array()) {
                    return Step::Php;
                }
            }
        }
        if doc.section("key_hashes").values().any(|v| !v.is_string()) {
            return Step::Php;
        }
        for r in doc.section("recovery_hashes").values() {
            let Some(r) = obj(r) else { return Step::Php };
            if !r.get("user_id").is_some_and(Value::is_string) || !is_str_or_absent(r.get("type")) {
                return Step::Php;
            }
        }
        for s in doc.section("sessions").values() {
            if let Some(s) = obj(s) {
                if !is_str_or_absent(s.get("user_id")) || phpjson::intval(s.get("expires_at")).is_err() {
                    return Step::Php;
                }
            }
        }
        Step::Go(doc)
    }

    fn section(&self, name: &str) -> &Map<String, Value> {
        self.map.get(name).and_then(Value::as_object).expect("normalized at load")
    }

    fn section_mut(&mut self, name: &str) -> &mut Map<String, Value> {
        self.map.get_mut(name).and_then(Value::as_object_mut).expect("normalized at load")
    }

    fn user(&self, uid: &str) -> Option<&Map<String, Value>> {
        self.section("users").get(uid).and_then(Value::as_object)
    }

    fn user_str(&self, uid: &str, key: &str) -> String {
        self.user(uid).and_then(|u| u.get(key)).and_then(Value::as_str).unwrap_or_default().to_string()
    }

    fn set_user_field(&mut self, uid: &str, key: &str, v: Value) {
        if let Some(u) = self.section_mut("users").get_mut(uid).and_then(Value::as_object_mut) {
            u.insert(key.into(), v);
        }
    }

    fn key_hash(&self, h: &str) -> Option<&str> {
        self.section("key_hashes").get(h).and_then(Value::as_str)
    }

    /// `!empty($store['key_hashes'][$h])`.
    fn key_hash_set(&self, h: &str) -> Option<&str> {
        self.key_hash(h).filter(|v| !v.is_empty() && *v != "0")
    }

    /// `authSaveStore($store)`: the file written (pretty JSON, under an exclusive lock), and what PHP reports about
    /// Supabase (not configured).
    fn save(&mut self, ctx: &Ctx, now: i64) -> Result<Value, &'static str> {
        self.map.shift_remove("_meta");
        self.map.insert("version".into(), json!(1));
        self.map.insert("updated_at".into(), json!(date_c(now)));
        let path = auth_path(ctx);
        let body = api_php::encode_pretty(&Value::Object(self.map.clone()), phpjson::UNICODE_SLASHES);
        if crate::core::gotrue::put_locked(&path, &body).is_err() {
            return Err("No se pudo guardar el registro de cuentas");
        }
        Ok(json!({
            "local": true, "storage": false, "db": false,
            "storage_error": "No se pudo preparar bucket: Supabase no configurado. Define SUPABASE_URL y SUPABASE_PUBLISHABLE_KEY / SUPABASE_SECRET_KEY",
            "db_error": "Supabase no configurado", "db_accounts": 0, "db_identities": 0,
        }))
    }
}

/// `authUsersPath()` (makes the directory on the way).
fn auth_path(ctx: &Ctx) -> std::path::PathBuf {
    touch_auth_dir(ctx);
    auth_dir(ctx).join("users.json")
}

pub(super) fn date_c(t: i64) -> String {
    crate::core::router_steps::gmdate_c(t).unwrap_or_default()
}

/// What an account step needs besides the store, read before anything is counted.
#[derive(Clone)]
pub(super) struct Ctx2 {
    pub doc: Doc,
    /// `authPepper()`.
    pub pepper: String,
    /// `authGetAllCandidatePeppers()`.
    pub peppers: Vec<String>,
    /// `authDilithiumRegisterKey()`.
    pub register_key: String,
    /// `securityClientIp()`.
    pub client_ip: String,
    /// `substr($_SERVER['HTTP_USER_AGENT'] ?? '', 0, 200)`.
    pub user_agent: String,
}

/// Everything an account step reads, or `Php` (Supabase or the shared state configured, the Supabase circuit breaker
/// in PHP's cache, a store or setting only PHP reads, a user agent PHP would cut inside a character).
pub(super) fn prepare(ctx: &Ctx) -> Step<Ctx2> {
    if step!(supabase_cfg::configured(&ctx.env)) || security::shared_state_configured() || gates::l8_cache_file_get(ctx, "sb_circuit_breaker").is_some() {
        return Step::Php;
    }
    let doc = step!(Doc::load(ctx));
    let Ok(env_pepper) = ctx.env.secret("L8_AUTH_PEPPER") else { return Step::Php };
    let pepper = if env_pepper.is_empty() { master_pepper() } else { env_pepper };
    let peppers = step!(candidate_peppers(ctx));
    let register_key = step!(dilithium_register_key(ctx));
    let client_ip = step!(security::client_ip(ctx));
    let ua = ctx.headers.get("user-agent").map(|v| v.as_bytes().to_vec()).unwrap_or_default();
    let cut = &ua[..ua.len().min(200)];
    let Ok(user_agent) = String::from_utf8(cut.to_vec()) else { return Step::Php };
    Step::Go(Ctx2 { doc, pepper, peppers, register_key, client_ip, user_agent })
}

/// The store again, right before it is changed; the first reading when it can no longer be read here.
fn reload(ctx: &Ctx, first: &Doc) -> Doc {
    match Doc::load(ctx) {
        Step::Go(d) => d,
        _ => first.clone(),
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// Random values (formats of quantum-entropy.php's helpers)

pub(super) fn random(n: usize) -> Vec<u8> {
    let mut b = vec![0u8; n];
    getrandom::getrandom(&mut b).expect("the OS random source is available");
    b
}

pub(super) fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// `quantumGenerateSecureNonce($bytes)`: at least 16 bytes, as hex.
fn nonce(bytes: usize) -> String {
    hex(&random(bytes.clamp(16, 2048)))
}

fn b64url(raw: &[u8]) -> String {
    use base64::Engine;
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(raw)
}

struct Pair {
    aes: String,
    identity: String,
    aes_hash: String,
    id_hash: String,
}

/// `authGenerateUniqueKeyPair($store)`.
fn key_pair(c: &Ctx2, doc: &Doc) -> Option<Pair> {
    for _ in 0..12 {
        let aes = nonce(32).to_ascii_uppercase();
        let identity = format!("L8ID-{}", b64url(&random(48)));
        let (aes_hash, id_hash) = (hmac_hex(&c.pepper, &aes), hmac_hex(&c.pepper, &identity));
        if aes == identity || aes_hash == id_hash || doc.section("key_hashes").contains_key(&aes_hash) || doc.section("key_hashes").contains_key(&id_hash) {
            continue;
        }
        if !c.register_key.is_empty() && (aes == c.register_key || identity == c.register_key) {
            continue;
        }
        return Some(Pair { aes, identity, aes_hash, id_hash });
    }
    None
}

struct Kit {
    recovery: String,
    recovery_hash: String,
    codes: Vec<String>,
    code_hashes: Map<String, Value>,
}

/// `authBuildRecoveryKit($store)`.
fn recovery_kit(c: &Ctx2, doc: &Doc, now: i64) -> Option<Kit> {
    'attempt: for _ in 0..12 {
        let recovery = format!("L8REC-{}", b64url(&random(40)));
        let recovery_hash = hmac_hex(&c.pepper, &recovery);
        if doc.section("recovery_hashes").contains_key(&recovery_hash) {
            continue;
        }
        let codes: Vec<String> = (0..8)
            .map(|_| {
                let h = nonce(6).to_ascii_uppercase();
                format!("{}-{}-{}", &h[0..4], &h[4..8], &h[8..12])
            })
            .collect();
        let mut code_hashes = Map::new();
        for code in &codes {
            let h = hmac_hex(&c.pepper, code);
            if doc.section("recovery_hashes").contains_key(&h) || code_hashes.contains_key(&h) {
                continue 'attempt;
            }
            code_hashes.insert(h, json!({"used": false, "created_at": date_c(now)}));
        }
        return Some(Kit { recovery, recovery_hash, codes, code_hashes });
    }
    None
}

/// `authCreateSession($store, $userId)`: the token (the store keeps its hash).
fn create_session(c: &Ctx2, doc: &mut Doc, uid: &str, now: i64) -> String {
    let token = nonce(32);
    let hash = hmac_hex(&c.pepper, &token);
    let expired: Vec<String> = doc
        .section("sessions")
        .iter()
        .filter(|(_, s)| !s.is_object() || phpjson::intval(s.get("expires_at")).unwrap_or(0) < now)
        .map(|(k, _)| k.clone())
        .collect();
    for k in expired {
        doc.section_mut("sessions").shift_remove(&k);
    }
    let ip_hash = sha256_hex(c.client_ip.as_bytes())[..16].to_string();
    doc.section_mut("sessions").insert(
        hash,
        json!({"user_id": uid, "created_at": date_c(now), "created_time": now, "last_activity": now, "idle_timeout": 7200, "expires_at": now + 86400, "kind": "account", "ip_hash": ip_hash}),
    );
    token
}

/// Adds the new keys and kit of `uid` to the indexes.
fn index_keys(doc: &mut Doc, uid: &str, pair: &Pair, kit: &Kit) {
    doc.section_mut("key_hashes").insert(pair.aes_hash.clone(), json!(uid));
    doc.section_mut("key_hashes").insert(pair.id_hash.clone(), json!(uid));
    doc.section_mut("recovery_hashes").insert(kit.recovery_hash.clone(), json!({"user_id": uid, "type": "recovery_key"}));
    for h in kit.code_hashes.keys() {
        doc.section_mut("recovery_hashes").insert(h.clone(), json!({"user_id": uid, "type": "backup_code"}));
    }
}

fn keys_json(pair: &Pair, kit: &Kit) -> Value {
    json!({"aes256": pair.aes, "identity": pair.identity, "recovery": kit.recovery, "backup_codes": kit.codes})
}

/// `supabaseLogActivity($action, $account, ['account_id' => $account], $account)`.
fn log_activity(ctx: &Ctx, c: &Ctx2, action: &str, account: &str, now: i64) {
    let target = cut(account, 255).unwrap_or_default();
    log_activity_row(ctx, c, action, &target, json!({"account_id": account}), account, now);
}

/// `substr($s, 0, $n)`, `None` where the cut would fall inside a UTF-8 character (PHP would then hold bytes that are not
/// UTF-8, which its JSON encoder refuses).
pub(super) fn cut(s: &str, n: usize) -> Option<String> {
    if s.len() <= n {
        return Some(s.to_string());
    }
    s.is_char_boundary(n).then(|| s[..n].to_string())
}

/// `supabaseLogActivity($action, $target, $payload, $accountKey)` without Supabase (`target` already cut to 255 bytes):
/// one line in the local activity log and one file in the sync queue.
pub(super) fn log_activity_row(ctx: &Ctx, c: &Ctx2, action: &str, target: &str, payload: Value, account: &str, now: i64) {
    let ip_hash = sha256_hex(format!("{}{}", ctx.remote_addr, c.pepper).as_bytes());
    let row = json!({
        "id": format!("act_{}_{now}", hex(&random(8))), "account_key": account, "action": action, "target": target,
        "payload": payload, "ip_hash": ip_hash, "user_agent": c.user_agent, "status": "ok", "created_at": date_c(now),
    });
    let dir = ctx.env.app_dir.join("data_storage/activity_logs").join(auth::raw_url_encode(account));
    if !dir.is_dir() {
        crate::core::state_files::mkdir_0700(&dir);
    }
    let month = &date_c(now)[..7];
    let mut line = phpjson::encode(&row, phpjson::UNICODE);
    line.push(b'\n');
    {
        use std::io::Write;
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(dir.join(format!("{month}.jsonl"))) {
            let _ = f.write_all(&line);
        }
    }
    // supabaseQueueSyncMutation('l8_activity_log', 'upsert', $row)
    let queue = ctx.env.app_dir.join("data_storage/sync_queue");
    if !queue.is_dir() {
        crate::core::state_files::mkdir_0700(&queue);
    }
    let id = format!("mut_{now}_{}", hex(&random(6)));
    let item = json!({"id": id, "table": "l8_activity_log", "action": "upsert", "payload": row, "queued_at": date_c(now)});
    let _ = crate::core::gotrue::put_locked(&queue.join(format!("{id}.json")), &api_php::encode_pretty(&item, phpjson::UNICODE));
}

/// The consumed registration keys file as PHP reads it (`authGetConsumedDilithiumKeys`); `Php` for a JSON object,
/// whose next index PHP would compute.
pub(super) fn consumed_list(ctx: &Ctx) -> Step<Vec<Value>> {
    match step!(read_json_file(&auth_dir(ctx).join("consumed_dilithium5_keys.json"))) {
        Some(Value::Array(a)) => Step::Go(a),
        Some(Value::Object(m)) if m.is_empty() => Step::Go(Vec::new()),
        Some(Value::Object(_)) => Step::Php,
        _ => Step::Go(Vec::new()),
    }
}

/// `authMarkDilithiumKeyConsumed($key)`.
fn mark_consumed(ctx: &Ctx, key: &str) {
    let clean = crate::core::env::php_trim(key);
    if clean.is_empty() {
        return;
    }
    let hash = sha256_hex(clean.as_bytes());
    let mut list = match consumed_list(ctx) {
        Step::Go(l) => l,
        _ => return,
    };
    if list.iter().any(|v| v.as_str() == Some(hash.as_str())) {
        return;
    }
    list.push(json!(hash));
    touch_auth_dir(ctx);
    let path = auth_dir(ctx).join("consumed_dilithium5_keys.json");
    let _ = crate::core::gotrue::put_locked(&path, &api_php::encode_pretty(&Value::Array(list), phpjson::SLASHES));
}

/// What an account step answered: the payload of a success, or the refusal.
pub(super) type Outcome = Result<Value, String>;

/// `authRegister($dilithium5)` once the key verified.
pub(super) fn register(ctx: &Ctx, c: &Ctx2, dil: &str, now: i64) -> Outcome {
    let mut doc = reload(ctx, &c.doc);
    let pair = key_pair(c, &doc).ok_or("No se pudieron generar claves únicas; reintenta")?;
    let kit = recovery_kit(c, &doc, now).ok_or("No se pudo generar kit de recuperación; reintenta")?;
    let mut uid = format!("acct_{}", nonce(8));
    while doc.section("users").contains_key(&uid) {
        uid = format!("acct_{}", nonce(8));
    }
    doc.section_mut("users").insert(
        uid.clone(),
        json!({"id": uid, "created_at": date_c(now), "aes256_hash": pair.aes_hash, "identity_hash": pair.id_hash, "recovery_hash": kit.recovery_hash, "backup_codes": Value::Object(kit.code_hashes.clone())}),
    );
    index_keys(&mut doc, &uid, &pair, &kit);
    let token = create_session(c, &mut doc, &uid, now);
    let persisted = doc.save(ctx, now)?;
    log_activity(ctx, c, "AUTH_REGISTER", &uid, now);
    mark_consumed(ctx, dil);
    Ok(json!({
        "ok": true, "account_id": uid, "session_token": token, "keys": keys_json(&pair, &kit), "persisted": persisted,
        "warning": "Guarda AES-256, L8ID y el kit de recuperación (L8REC + códigos). La identidad queda en Supabase para recuperar con L8REC/códigos.",
    }))
}

fn candidates(c: &Ctx2, plain: &str) -> Vec<String> {
    let store = Store { users: Map::new(), key_hashes: Map::new(), recovery_hashes: Map::new(), peppers: c.peppers.clone() };
    hash_candidates(&store, plain)
}

/// `authRecover($material)`.
pub(super) fn recover(ctx: &Ctx, c: &Ctx2, material: &str, now: i64) -> Outcome {
    let material = crate::core::env::php_trim(material);
    if material.is_empty() {
        return Err("Introduce tu clave L8REC o un código de respaldo".into());
    }
    let mut doc = reload(ctx, &c.doc);
    let cands = candidates(c, material);
    let mut entry: Option<(String, String, String)> = None; // (user, type, matched hash)
    'search: for h in &cands {
        if let Some(r) = doc.section("recovery_hashes").get(h).filter(|r| !phpjson::empty(Some(r))) {
            let uid = r.get("user_id").and_then(Value::as_str).unwrap_or_default().to_string();
            let kind = r.get("type").and_then(Value::as_str).unwrap_or_default().to_string();
            entry = Some((uid, kind, h.clone()));
            break;
        }
        for (uid, u) in doc.section("users") {
            if u.get("recovery_hash").and_then(Value::as_str).unwrap_or("") == h {
                entry = Some((uid.clone(), "recovery_key".into(), h.clone()));
                break 'search;
            }
            if !phpjson::empty(u.get("backup_codes").and_then(|b| phpjson::get(b, h))) {
                entry = Some((uid.clone(), "backup_code".into(), h.clone()));
                break 'search;
            }
        }
    }
    let Some((uid, kind, matched)) = entry.filter(|(u, _, _)| !u.is_empty() && u != "0") else {
        return Err("Material de recuperación inválido".into());
    };
    let Some(user) = doc.user(&uid).cloned() else { return Err("Cuenta no encontrada".into()) };
    if kind == "backup_code" {
        let codes = user.get("backup_codes");
        let meta = codes.and_then(|b| phpjson::get(b, &matched)).filter(|v| !v.is_null()).or_else(|| codes.and_then(|b| phpjson::get(b, material)));
        if meta.is_some_and(|m| phpjson::is_array(m) && !phpjson::empty(phpjson::get(m, "used"))) {
            return Err("Este código de respaldo ya fue usado".into());
        }
    } else if kind == "recovery_key" {
        let rec = user.get("recovery_hash").and_then(Value::as_str).unwrap_or("");
        if !cands.iter().any(|c| c == rec) && !rec.is_empty() && rec != "0" {
            return Err("Clave de recuperación inválida".into());
        }
    }
    let pair = key_pair(c, &doc).ok_or("No se pudieron generar claves únicas; reintenta")?;
    let kit = recovery_kit(c, &doc, now).ok_or("No se pudo generar kit de recuperación; reintenta")?;
    // authRevokeUserLoginKeys, authInvalidateUserSessions
    for k in ["aes256_hash", "identity_hash"] {
        let h = doc.user_str(&uid, k);
        if !h.is_empty() {
            doc.section_mut("key_hashes").shift_remove(&h);
        }
    }
    let mine: Vec<String> = doc.section("sessions").iter().filter(|(_, s)| s.is_object() && s.get("user_id").and_then(Value::as_str) == Some(uid.as_str())).map(|(k, _)| k.clone()).collect();
    for k in mine {
        doc.section_mut("sessions").shift_remove(&k);
    }
    let old_rec = user.get("recovery_hash").and_then(Value::as_str).unwrap_or("");
    if !old_rec.is_empty() {
        doc.section_mut("recovery_hashes").shift_remove(old_rec);
    }
    if let Some(codes) = user.get("backup_codes").and_then(as_map) {
        for h in codes.keys() {
            doc.section_mut("recovery_hashes").shift_remove(h);
        }
    }
    doc.set_user_field(&uid, "aes256_hash", json!(pair.aes_hash));
    doc.set_user_field(&uid, "identity_hash", json!(pair.id_hash));
    doc.set_user_field(&uid, "recovery_hash", json!(kit.recovery_hash));
    doc.set_user_field(&uid, "backup_codes", Value::Object(kit.code_hashes.clone()));
    doc.set_user_field(&uid, "recovered_at", json!(date_c(now)));
    index_keys(&mut doc, &uid, &pair, &kit);
    let token = create_session(c, &mut doc, &uid, now);
    let persisted = doc.save(ctx, now)?;
    Ok(json!({
        "ok": true, "account_id": uid, "session_token": token, "rotated": true, "keys": keys_json(&pair, &kit), "persisted": persisted,
        "from_supabase": false,
        "warning": "Acceso recuperado desde identidades en Supabase. Las AES/L8ID anteriores ya no sirven. Guarda el nuevo kit.",
    }))
}

/// `authLogin($aes256, $identity)`.
pub(super) fn login(ctx: &Ctx, c: &Ctx2, aes_raw: &str, identity_raw: &str, now: i64) -> Outcome {
    let (mut f1, mut f2) = (clean_key(aes_raw), clean_key(identity_raw));
    if let Some(e) = login_refusal(aes_raw, identity_raw) {
        return Err(e.into());
    }
    let is_rec = |f: &str| starts_with_ci(f, "L8REC-") || is_backup_code(f);
    let (r1, r2) = (is_rec(&f1), is_rec(&f2));
    if r1 && f2.is_empty() {
        return recover(ctx, c, &f1, now);
    }
    if r2 && f1.is_empty() {
        return recover(ctx, c, &f2, now);
    }
    if r1 && !r2 {
        return recover(ctx, c, &f1, now);
    }
    if r2 && !r1 {
        return recover(ctx, c, &f2, now);
    }
    if (starts_with_ci(&f1, "L8ID-") && !starts_with_ci(&f2, "L8ID-")) || (starts_with_ci(&f1, "acct_") && is_hex64(&f2)) || (!is_hex64(&f1) && is_hex64(&f2)) {
        std::mem::swap(&mut f1, &mut f2);
    }
    let (aes, identity) = (f1, f2);
    let mut doc = reload(ctx, &c.doc);
    let total = doc.section("users").len();
    let aes_c = candidates(c, &aes);
    let id_c = candidates(c, &identity);
    let master = master_pepper();

    if starts_with_ci(&identity, "acct_") || doc.section("users").get(&identity).is_some_and(|u| !u.is_null()) {
        let target = identity.clone();
        if doc.user(&target).is_some() {
            let user_aes = doc.user_str(&target, "aes256_hash");
            let has_aes = doc.user(&target).and_then(|u| u.get("aes256_hash")).is_some_and(Value::is_string);
            let ok = (has_aes && aes_c.contains(&user_aes)) || aes_c.iter().any(|h| doc.key_hash(h) == Some(target.as_str()));
            if !ok {
                return Err(format!(
                    "La cuenta {target} fue localizada en Supabase, pero la clave AES-256 ingresada no es válida para esta cuenta. Verifica los 64 caracteres de tu clave AES-256."
                ));
            }
            let master_aes = hmac_hex(&master, &aes);
            if user_aes != master_aes {
                if !user_aes.is_empty() && user_aes != "0" {
                    doc.section_mut("key_hashes").shift_remove(&user_aes);
                }
                doc.set_user_field(&target, "aes256_hash", json!(master_aes));
                doc.section_mut("key_hashes").insert(master_aes, json!(target));
                doc.set_user_field(&target, "updated_at", json!(date_c(now)));
            }
            let token = create_session(c, &mut doc, &target, now);
            let _ = doc.save(ctx, now);
            log_activity(ctx, c, "AUTH_LOGIN_ACCT_ID", &target, now);
            return Ok(json!({"ok": true, "account_id": target, "session_token": token, "resolved_via": "account_id_plus_aes"}));
        }
    }

    let find = |doc: &Doc, cands: &[String], field: &str| -> Option<String> {
        for h in cands {
            if let Some(uid) = doc.key_hash_set(h) {
                return Some(uid.to_string());
            }
            for (uid, u) in doc.section("users") {
                if u.get(field).and_then(Value::as_str).unwrap_or("") == h {
                    return Some(uid.clone());
                }
            }
        }
        None
    };
    let truthy = |s: &Option<String>| s.as_ref().is_some_and(|v| !v.is_empty() && v != "0");
    let from_aes = find(&doc, &aes_c, "aes256_hash");
    let mut from_id = find(&doc, &id_c, "identity_hash");
    if !truthy(&from_aes) && !truthy(&from_id) {
        if total == 0 {
            return Err("No hay cuentas registradas en la base de datos (0 cuentas). Si aún no has creado tu cuenta permanente, ve a la pestaña \"Registrarse\" primero.".into());
        }
        return Err(format!(
            "Ninguna de las dos claves coincide con las cuentas registradas en Supabase (Cuentas activas: {total}). Si creaste tu cuenta antes del último reinicio, regístrate nuevamente en \"Registrarse\" o recupera con tu kit L8REC."
        ));
    }
    let Some(from_aes) = from_aes.filter(|v| !v.is_empty() && v != "0") else {
        return Err(format!(
            "La clave AES-256 no coincide con ninguna cuenta en Supabase. La clave identificador (L8ID) sí es válida para la cuenta {}; verifica tu clave AES-256.",
            from_id.unwrap_or_default()
        ));
    };
    if !truthy(&from_id) {
        if let Some(u) = doc.user(&from_aes) {
            let rec = u.get("recovery_hash");
            if rec.is_some_and(Value::is_string) && id_c.iter().any(|h| Some(h.as_str()) == rec.and_then(Value::as_str)) {
                from_id = Some(from_aes.clone());
            }
        }
        if !truthy(&from_id) {
            return Err(format!(
                "La clave identificador (L8ID) no coincide con ninguna cuenta. La clave AES-256 sí es válida para la cuenta {from_aes}; verifica tu clave L8ID-..."
            ));
        }
    }
    if from_id.as_deref() != Some(from_aes.as_str()) {
        return Err("Conflicto de claves: La clave AES-256 pertenece a una cuenta distinta que la clave identificador ingresada. Debes usar las 2 claves del mismo kit.".into());
    }
    let Some(user) = doc.user(&from_aes).cloned() else {
        return Err("Cuenta registrada pero no localizada en el almacén de usuarios.".into());
    };
    let uid = user.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
    let field_in = |k: &str, cands: &[String]| user.get(k).and_then(Value::as_str).is_some_and(|h| cands.iter().any(|c| c == h));
    if !field_in("aes256_hash", &aes_c) || !field_in("identity_hash", &id_c) {
        return Err("Las claves ingresadas no coinciden con las credenciales activas de la cuenta. Si recuperaste tu cuenta recientemente, utiliza el nuevo kit emitido.".into());
    }
    let (user_aes, user_id_hash) = (doc.user_str(&uid, "aes256_hash"), doc.user_str(&uid, "identity_hash"));
    let (master_aes, master_id) = (hmac_hex(&master, &aes), hmac_hex(&master, &identity));
    if user_aes != master_aes || user_id_hash != master_id {
        for old in [&user_aes, &user_id_hash] {
            if !old.is_empty() && old != "0" {
                doc.section_mut("key_hashes").shift_remove(old.as_str());
            }
        }
        doc.set_user_field(&uid, "aes256_hash", json!(master_aes));
        doc.set_user_field(&uid, "identity_hash", json!(master_id));
        doc.section_mut("key_hashes").insert(master_aes, json!(uid));
        doc.section_mut("key_hashes").insert(master_id, json!(uid));
        doc.set_user_field(&uid, "updated_at", json!(date_c(now)));
    }
    let token = create_session(c, &mut doc, &uid, now);
    let persisted = doc.save(ctx, now)?;
    log_activity(ctx, c, "AUTH_LOGIN", &uid, now);
    Ok(json!({"ok": true, "account_id": uid, "session_token": token, "persisted": persisted}))
}

/// `authValidateSession($token)` where the answer is the store's and PHP's caches cannot change it: a session the
/// store holds, not idle for more than its limit, not expired, whose account exists. `None` for every other case
/// (PHP's per-process cache may still hold a session the store no longer has or considers idle, so only PHP can say).
pub(super) fn store_session(c: &Ctx2, token: &[u8], now: i64) -> Option<String> {
    let token = std::str::from_utf8(crate::core::php_text::trim(token)).ok()?;
    let hash = hmac_hex(&c.pepper, token);
    let s = c.doc.section("sessions").get(&hash)?.as_object()?;
    let last = match s.get("last_activity") {
        Some(v) if !v.is_null() => phpjson::intval(Some(v)).ok()?,
        _ => return None, // strtotime($created_at): PHP's
    };
    let idle = match s.get("idle_timeout") {
        None | Some(Value::Null) => 7200,
        v => phpjson::intval(v).ok()?,
    };
    if last > 0 && now - last > idle {
        return None;
    }
    let exp = phpjson::intval(s.get("expires_at")).ok()?;
    if exp != 0 && exp < now {
        return None;
    }
    let uid = s.get("user_id").and_then(Value::as_str).filter(|u| !u.is_empty())?;
    c.doc.section("users").get(uid).filter(|u| !u.is_null())?;
    Some(uid.to_string())
}
