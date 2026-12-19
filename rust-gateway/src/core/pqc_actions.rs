//! pqc-actions-lib.php: the signed action bus. Each browser session (`hashcod_pqc_action_v1`, sealed with its own HMAC
//! key) keeps a hash chain of its actions in `data_storage/security/pqc-actions/session-<id>.json`; each action gets a
//! receipt signed with the platform's ML-DSA-87 key (`core::mldsa`), a Euclidean-norm transition factor bound into the
//! chain, an audit line (`audit-YYYY-MM-DD.jsonl`) and a short-lived permit token.
//!
//! Everything Rust cannot do exactly is reported as `Php` before any file is touched: the HMAC secret or keypair in the
//! shared store or about to be generated (PHP writes its vault), and Supabase configured (PHP mirrors the chain into
//! `l8_app_states`, which this module does not reach).

use std::fs::OpenOptions;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::PathBuf;

use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use base64::Engine;
use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::{Digest, Sha256, Sha512};

use super::env::{php_base64_decode_strict, php_trim, shared_kv_enabled};
use super::{auth, phpjson, router_steps, state_files, Ctx, Step};

pub const VERSION: i64 = 1;
pub const ALGORITHM: &str = "ML-DSA-87";
pub const STANDARD_NAME: &str = "NIST FIPS 204";
pub const SESSION_COOKIE: &str = "hashcod_pqc_action_v1";
const SESSION_TTL: i64 = 1800;
pub const PERMIT_TTL: i64 = 45;
const MAX_EVENTS_PER_MINUTE: i64 = 600;

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn sha256_hex(b: &[u8]) -> String {
    hex(&Sha256::digest(b))
}

pub fn b64u(raw: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(raw)
}

/// `pqaB64ud($value)`: '' where PHP's strict decode fails.
fn b64ud(value: &str) -> Vec<u8> {
    let mut v: String = php_trim(value).chars().map(|c| match c {
        '-' => '+',
        '_' => '/',
        c => c,
    }).collect();
    let pad = v.len() % 4;
    if pad != 0 {
        v.push_str(&"=".repeat(4 - pad));
    }
    php_base64_decode_strict(v.as_bytes()).unwrap_or_default()
}

/// `pqaHttps()` with security.php loaded: `securityIsHttps()`.
pub fn https(ctx: &Ctx) -> bool {
    auth::is_https(ctx)
}

fn scheme(ctx: &Ctx) -> &'static str {
    if https(ctx) { "https" } else { "http" }
}

/// `pqaHost()`; `Php` for a value that is not UTF-8 (it goes into the sealed session).
pub fn host(ctx: &Ctx) -> Step<String> {
    let var = |n: &str| match super::same_origin::server_var(ctx, n) {
        Ok(v) => Step::Go(v),
        Err(()) => Step::Php,
    };
    let raw = match crate::step!(var("HTTP_X_FORWARDED_HOST")) {
        Some(h) => h,
        None => crate::step!(var("HTTP_HOST")).unwrap_or_default(),
    };
    Step::Go(super::same_origin::strip_list_tail(&php_trim(&raw).to_ascii_lowercase()))
}

pub fn ua_hash(ctx: &Ctx) -> String {
    sha256_hex(ctx.headers.get("user-agent").map(|v| v.as_bytes()).unwrap_or(b""))
}

/// `pqaSameOrigin()`.
pub fn same_origin(ctx: &Ctx) -> Step<bool> {
    let var = |n: &str| match super::same_origin::server_var(ctx, n) {
        Ok(v) => Step::Go(v.unwrap_or_default()),
        Err(()) => Step::Php,
    };
    let origin = crate::step!(var("HTTP_ORIGIN"));
    let origin = php_trim(&origin);
    let site = php_trim(&crate::step!(var("HTTP_SEC_FETCH_SITE"))).to_ascii_lowercase();
    if origin.is_empty() {
        return Step::Go(["", "same-origin", "same-site", "none"].contains(&site.as_str()));
    }
    let Some((s, h, port)) = auth::parse_url_parts(origin.as_bytes()) else { return Step::Go(false) };
    let s = String::from_utf8_lossy(&s.unwrap_or_default()).to_ascii_lowercase();
    let h = String::from_utf8_lossy(&h.unwrap_or_default()).to_ascii_lowercase();
    let port = port.map(|p| format!(":{p}")).unwrap_or_default();
    let host = crate::step!(host(ctx));
    Step::Go(!s.is_empty() && !h.is_empty() && format!("{}://{host}", scheme(ctx)) == format!("{s}://{h}{port}"))
}

/// `pqaSecret()`.
pub fn secret(ctx: &Ctx) -> Step<[u8; 32]> {
    let configured = crate::step!(router_steps::secret_get(ctx, "HASHCOD_PQC_ACTION_HMAC_SECRET", ""));
    let configured = php_trim(&configured);
    if !configured.is_empty() {
        return Step::Go(Sha256::digest(format!("hashcod|pqc-actions|hmac|v1|{configured}").as_bytes()).into());
    }
    let base = crate::step!(super::secrets_data::data_key(&ctx.env));
    let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(&base).expect("any key length");
    mac.update(b"hashcod|pqc-actions|hmac|v1");
    Step::Go(mac.finalize().into_bytes().into())
}

fn mac(key: &[u8; 32], body: &[u8]) -> [u8; 32] {
    let mut m = <Hmac<Sha256> as Mac>::new_from_slice(key).expect("any key length");
    m.update(body);
    m.finalize().into_bytes().into()
}

/// `pqaSeal($payload)`.
pub fn seal(key: &[u8; 32], payload: &Value) -> String {
    let body = b64u(&phpjson::encode(payload, phpjson::UNICODE_SLASHES));
    let m = b64u(&mac(key, body.as_bytes()));
    format!("{body}.{m}")
}

/// `pqaOpen($token)`; `Php` for a payload PHP may decode differently.
pub fn open(key: &[u8; 32], token: &str) -> Step<Option<Value>> {
    let Some((body, m)) = php_trim(token).split_once('.') else { return Step::Go(None) };
    let m = b64ud(m);
    if m.len() != 32 || m != mac(key, body.as_bytes()) {
        return Step::Go(None);
    }
    match phpjson::decode(&b64ud(body)) {
        Ok(v) => Step::Go(v.filter(phpjson::is_array)),
        Err(_) => Step::Php,
    }
}

fn is_lower_hex(s: &str, n: usize) -> bool {
    s.len() == n && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// `pqaCurrentSession(true)`: the valid session of the cookie, or a new one (its cookie added to `ctx.out`).
pub fn current_session(ctx: &mut Ctx, key: &[u8; 32]) -> Step<Value> {
    let token = php_trim(ctx.cookie(SESSION_COOKIE).unwrap_or("")).to_string();
    let host = crate::step!(host(ctx));
    if !token.is_empty() {
        if let Some(s) = crate::step!(open(key, &token)) {
            let get = |k: &str| phpjson::get(&s, k);
            let sid = super::platform_access::php_str(get("sid"));
            let valid = get("kind").and_then(Value::as_str) == Some("hashcod-pqc-action-session")
                && phpjson::intval(get("v")).ok() == Some(VERSION)
                && phpjson::intval(get("exp")).unwrap_or(0) >= auth::now()
                && phpjson::dollar_match(&sid, |x| is_lower_hex(x, 48))
                && super::platform_access::php_str(get("ua")) == ua_hash(ctx)
                && super::platform_access::php_str(get("host")) == host
                && super::platform_access::php_str(get("scheme")) == scheme(ctx);
            if valid {
                return Step::Go(s);
            }
        }
    }
    let now = auth::now();
    let mut raw = [0u8; 24];
    if getrandom::getrandom(&mut raw).is_err() {
        return Step::Php;
    }
    let payload = json!({
        "kind": "hashcod-pqc-action-session", "v": VERSION, "sid": hex(&raw), "iat": now, "exp": now + SESSION_TTL,
        "ua": ua_hash(ctx), "host": host, "scheme": scheme(ctx),
    });
    auth::set_cookie(ctx, SESSION_COOKIE, &seal(key, &payload), now + SESSION_TTL);
    Step::Go(payload)
}

/// `pqaSessionHash($session)`.
pub fn session_hash(session: &Value) -> String {
    sha256_hex(super::platform_access::php_str(phpjson::get(session, "sid")).as_bytes())
}

pub fn data_dir(ctx: &Ctx) -> PathBuf {
    ctx.env.app_dir.join("data_storage/security/pqc-actions")
}

/// `pqaDataDir()`: created 0700, and chmod 0700 every time.
fn ensure_data_dir(ctx: &Ctx) -> PathBuf {
    let d = data_dir(ctx);
    state_files::mkdir_0700(&d);
    state_files::chmod(&d, 0o700);
    d
}

fn state_path(ctx: &Ctx, sid_hash: &str) -> PathBuf {
    ensure_data_dir(ctx).join(format!("session-{}.json", &sid_hash[..40]))
}

/// The session's chain state (`pqaStateDefaults` / `pqaNormalizeState`).
#[derive(Clone, Debug)]
pub struct ChainState {
    pub last_seq: i64,
    pub chain_head: String,
    pub recent_event_ids: Vec<String>,
    pub rate_window: i64,
    pub rate_count: i64,
    pub updated_at: i64,
}

fn defaults() -> ChainState {
    ChainState { last_seq: 0, chain_head: "0".repeat(128), recent_event_ids: Vec::new(), rate_window: auth::now(), rate_count: 0, updated_at: 0 }
}

fn event_id_ok(v: &str) -> bool {
    (8..=96).contains(&v.len()) && v.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b':' | b'-'))
}

/// `pqaNormalizeState(json_decode($raw, true))`; `Err` where PHP's casts are not reproduced here.
fn normalize(raw: &[u8]) -> Result<ChainState, ()> {
    let mut out = defaults();
    let state = if raw.is_empty() { None } else { phpjson::decode(raw).map_err(|_| ())? };
    let Some(state) = state.filter(phpjson::is_array) else { return Ok(out) };
    let get = |k: &str| phpjson::get(&state, k);
    let int = |k: &str, default: i64| -> Result<i64, ()> {
        match get(k) {
            None => Ok(default),
            v => phpjson::intval(v).map_err(|_| ()),
        }
    };
    out.last_seq = int("last_seq", 0)?.max(0);
    let head = phpjson::strval(get("chain_head")).map_err(|_| ())?.to_ascii_lowercase();
    if is_lower_hex(&head, 128) {
        out.chain_head = head;
    } else if head.strip_suffix('\n').is_some_and(|h| is_lower_hex(h, 128)) {
        return Err(()); // `$` before a final newline: PHP would keep the newline
    }
    if let Some(ids) = get("recent_event_ids").filter(|v| phpjson::is_array(v)) {
        let mut kept = Vec::new();
        for v in phpjson::values(ids) {
            let s = phpjson::strval(Some(v)).map_err(|_| ())?;
            if event_id_ok(&s) {
                kept.push(s);
            } else if s.strip_suffix('\n').is_some_and(event_id_ok) {
                return Err(());
            }
        }
        let skip = kept.len().saturating_sub(128);
        out.recent_event_ids = kept.split_off(skip);
    }
    let now = auth::now();
    out.rate_window = int("rate_window", now)?.max(0);
    out.rate_count = int("rate_count", 0)?.max(0);
    out.updated_at = int("updated_at", now)?.max(0);
    Ok(out)
}

impl ChainState {
    fn to_json(&self) -> Vec<u8> {
        phpjson::encode(
            &json!({"last_seq": self.last_seq, "chain_head": self.chain_head, "recent_event_ids": self.recent_event_ids, "rate_window": self.rate_window, "rate_count": self.rate_count, "updated_at": self.updated_at}),
            phpjson::UNICODE_SLASHES,
        )
    }
}

fn flock(f: &std::fs::File, op: libc::c_int) -> bool {
    use std::os::unix::io::AsRawFd;
    // SAFETY: flock on a descriptor the caller owns.
    unsafe { libc::flock(f.as_raw_fd(), op) == 0 }
}

/// `pqaReadState($session)` without the cloud copy (the caller made sure Supabase is not configured).
pub fn read_state(ctx: &Ctx, session: &Value) -> Step<ChainState> {
    let path = state_path(ctx, &session_hash(session));
    let Ok(mut f) = OpenOptions::new().read(true).write(true).create(true).truncate(false).open(&path) else { return Step::Go(defaults()) };
    if !flock(&f, libc::LOCK_SH) {
        return Step::Go(defaults());
    }
    let mut raw = Vec::new();
    let _ = f.read_to_end(&mut raw);
    flock(&f, libc::LOCK_UN);
    match normalize(&raw) {
        Ok(s) => Step::Go(s),
        Err(()) => Step::Php,
    }
}

/* ------------------------------------------------------------------ keypair ------------------------------------------------------------------ */

pub struct Keypair {
    pub public_key_b64: String,
    pub secret_key_b64: String,
}

fn valid_b64(value: &str, chars: usize, bytes: usize) -> bool {
    value.len() == chars && value.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/') && php_base64_decode_strict(value.as_bytes()).is_some_and(|r| r.len() == bytes)
}

/// `preg_replace('/\s+/', '', trim($v))`.
fn squeeze(v: &str) -> String {
    php_trim(v).chars().filter(|c| !matches!(c, ' ' | '\t' | '\n' | '\r' | '\x0B' | '\x0C')).collect()
}

/// What `pqaActionKeypair()` returns: `Go(Some)` for the stored pair, `Go(None)` where PHP returns null without
/// generating (auto-generation off: PHP has created its data dir and `keygen.lock`, done here too), `Php` where PHP
/// reads the shared store or generates and stores a new pair.
pub fn keypair(ctx: &Ctx) -> Step<Option<Keypair>> {
    let pk = squeeze(&crate::step!(router_steps::secret_get(ctx, "HASHCOD_ACTION_MLDSA87_PUBLIC_KEY_B64", "")));
    let sk = squeeze(&crate::step!(router_steps::secret_get(ctx, "HASHCOD_ACTION_MLDSA87_SECRET_KEY_B64", "")));
    if valid_b64(&pk, 3456, 2592) && valid_b64(&sk, 6528, 4896) {
        if shared_kv_enabled() && ctx.env.value("HASHCOD_ACTION_MLDSA87_SECRET_KEY_B64").is_empty() {
            return Step::Php; // promoted to the shared store by PHP
        }
        return Step::Go(Some(Keypair { public_key_b64: pk, secret_key_b64: sk }));
    }
    if shared_kv_enabled() {
        return Step::Php;
    }
    let auto = crate::step!(router_steps::secret_get(ctx, "HASHCOD_ACTION_MLDSA87_AUTO_GENERATE", "1"));
    if ["1", "true", "yes", "on"].contains(&php_trim(&auto).to_ascii_lowercase().as_str()) {
        return Step::Php; // PHP generates the pair and writes it to its vault
    }
    Step::Go(None)
}

/// The side effects of `pqaActionKeypair()` when it returns null without generating: its data dir and lock file.
pub fn keypair_none_effects(ctx: &Ctx) {
    let path = ensure_data_dir(ctx).join("keygen.lock");
    if let Ok(f) = OpenOptions::new().read(true).write(true).create(true).truncate(false).open(&path) {
        flock(&f, libc::LOCK_EX);
        flock(&f, libc::LOCK_UN);
    }
}

pub fn fingerprint(pk_b64: &str) -> String {
    STANDARD.decode(pk_b64).map(|raw| sha256_hex(&raw)).unwrap_or_default()
}

/* ------------------------------------------------------------------ actions ------------------------------------------------------------------ */

/// `pqaSanitizeToken($value, $max)`: trimmed, control characters removed, at most `max` code points.
pub fn sanitize(value: &str, max: usize) -> String {
    php_trim(value).chars().filter(|c| !((*c as u32) < 0x20 || *c == '\x7f')).take(max).collect()
}

fn normalize_kind(kind: &str) -> String {
    let k = php_trim(kind).to_ascii_lowercase();
    let b = k.as_bytes();
    let ok = (2..=64).contains(&b.len()) && b[0].is_ascii_lowercase() && b[1..].iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, b'.' | b'_' | b':' | b'-'));
    if ok { k } else { "ui.action".into() }
}

/// `pqaEuclideanTransition(...)`.
fn euclidean_transition(previous: &str, canonical_event: &str, seq: i64, event_id: &str) -> Value {
    let seed = ["HC-PQC-EUCLIDEAN-TRANSITION-V1", previous, &seq.to_string(), event_id, canonical_event].join("\n");
    let digest = Sha512::digest(seed.as_bytes());
    let vector: Vec<i64> = (0..8).map(|i| u16::from_be_bytes([digest[2 * i], digest[2 * i + 1]]) as i64 + 1).collect();
    let sum: f64 = vector.iter().fold(0.0f64, |acc, &x| acc + (x as f64) * (x as f64));
    let norm = sum.sqrt();
    let norm_scaled = phpjson::float_to_int(phpjson::round(norm * 1_000_000.0, 0));
    let scalar = u16::from_be_bytes([digest[16], digest[17]]) as i64 + 1;
    let product = norm_scaled * scalar;
    let commitment = sha256_hex(vector.iter().map(|v| v.to_string()).collect::<Vec<_>>().join(",").as_bytes());
    json!({
        "scheme": "EUCLIDEAN-NORM-V1",
        "formula": "||x||_2=sqrt(x1^2+...+xn^2)",
        "dimension": 8,
        "derivation": "SHA-512(HC-PQC-EUCLIDEAN-TRANSITION-V1 || previous_hash || seq || event_id || canonical_event)",
        "norm_scaled_1e6": norm_scaled,
        "transit_scalar": scalar,
        "transition_product": product.to_string(),
        "vector_commitment_sha256": commitment,
    })
}

/// The action fields of a POST body, read (and cast) as `pqaProcessAction` reads them.
pub struct Input {
    pub seq: i64,
    pub event_id: String,
    pub client_ts: i64,
    pub kind: String,
    pub target: String,
    pub tool_id: String,
    pub request_path: String,
    pub method: String,
}

/// Reads the body's fields; `Err` where PHP's casts are not reproduced (floats as strings, numeric strings…).
pub fn input(body: &Value) -> Result<Input, ()> {
    let get = |k: &str| phpjson::get(body, k);
    let s = |k: &str| phpjson::strval(get(k)).map_err(|_| ());
    let seq = phpjson::intval(get("seq")).map_err(|_| ())?;
    let event_id = s("event_id")?;
    let event_id = php_trim(&event_id).to_string();
    let event_id = if event_id_ok(&event_id) { event_id } else { String::new() };
    let client_ts = phpjson::intval(get("client_ts")).map_err(|_| ())?;
    let kind = match get("kind") {
        None => "ui.action".to_string(),
        v => phpjson::strval(v).map_err(|_| ())?,
    };
    let method = sanitize(&s("method")?, 12).to_ascii_uppercase();
    let method = if ["", "GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].contains(&method.as_str()) { method } else { String::new() };
    Ok(Input {
        seq,
        event_id,
        client_ts,
        kind: normalize_kind(&kind),
        target: sanitize(&s("target")?, 180),
        tool_id: sanitize(&s("tool_id")?, 120),
        request_path: sanitize(&s("request_path")?, 240),
        method,
    })
}

/// How `pqaProcessAction` ended.
pub enum Outcome {
    /// 200 with this payload, or 409 (`sequence_conflict`).
    Done(u16, Value),
    /// `InvalidArgumentException` (400) or `RuntimeException` (429 for the rate limit, else 503), with its message.
    Error(u16, &'static str),
}

/// `pqaProcessAction($session, $input)`, with the keypair already read and Supabase not configured.
#[allow(clippy::too_many_arguments)]
pub fn process(ctx: &Ctx, key: &[u8; 32], session: &Value, input: &Input, request_uri: &str, keypair: Option<&Keypair>) -> Step<Outcome> {
    let sid_hash = session_hash(session);
    let path = state_path(ctx, &sid_hash);
    let Ok(mut f) = OpenOptions::new().read(true).write(true).create(true).truncate(false).open(&path) else {
        return Step::Go(Outcome::Error(503, "pqc_action_state_lock_failed"));
    };
    if !flock(&f, libc::LOCK_EX) {
        return Step::Go(Outcome::Error(503, "pqc_action_state_lock_failed"));
    }
    let result = process_locked(ctx, key, &mut f, &sid_hash, input, request_uri, keypair);
    flock(&f, libc::LOCK_UN);
    drop(f);
    state_files::chmod(&path, 0o600);
    result
}

fn process_locked(ctx: &Ctx, key: &[u8; 32], f: &mut std::fs::File, sid_hash: &str, input: &Input, request_uri: &str, keypair: Option<&Keypair>) -> Step<Outcome> {
    let mut raw = Vec::new();
    let _ = f.seek(SeekFrom::Start(0));
    let _ = f.read_to_end(&mut raw);
    let Ok(mut state) = normalize(&raw) else { return Step::Php };
    let now = auth::now();
    if now - state.rate_window >= 60 {
        state.rate_window = now;
        state.rate_count = 0;
    }
    if state.rate_count >= MAX_EVENTS_PER_MINUTE {
        return Step::Go(Outcome::Error(429, "pqc_action_rate_limited"));
    }
    let expected = state.last_seq + 1;
    if input.seq != expected {
        return Step::Go(Outcome::Done(409, json!({"ok": false, "error": "sequence_conflict", "next_seq": expected})));
    }
    if input.event_id.is_empty() {
        return Step::Go(Outcome::Error(400, "invalid_event_id"));
    }
    if state.recent_event_ids.contains(&input.event_id) {
        return Step::Go(Outcome::Error(503, "replayed_event"));
    }
    let now_ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| (d.as_secs_f64() * 1000.0).round() as i64).unwrap_or(0);
    if input.client_ts > 0 && (now_ms - input.client_ts).abs() > 300_000 {
        return Step::Go(Outcome::Error(503, "stale_event"));
    }
    let event = json!({
        "v": VERSION, "sid_hash": sid_hash, "seq": input.seq, "event_id": input.event_id, "kind": input.kind, "target": input.target,
        "tool_id": input.tool_id, "request_path": input.request_path, "method": input.method, "client_ts": input.client_ts, "server_ts": now_ms,
        "path": sanitize(request_uri, 240), "ua_hash": ua_hash(ctx),
    });
    let canonical_event = String::from_utf8(phpjson::encode(&event, phpjson::UNICODE_SLASHES)).unwrap_or_default();
    let previous = state.chain_head.clone();
    let transition = euclidean_transition(&previous, &canonical_event, input.seq, &input.event_id);
    let canonical_transition = String::from_utf8(phpjson::encode(&transition, phpjson::UNICODE_SLASHES)).unwrap_or_default();
    let mut m = <Hmac<Sha512> as Mac>::new_from_slice(key).expect("any key length");
    m.update(format!("HC-PQC-ACTION-CHAIN-V2\n{previous}\n{canonical_event}\n{canonical_transition}").as_bytes());
    let event_hash = hex(&m.finalize().into_bytes());
    let receipt = json!({
        "v": VERSION, "algorithm": ALGORITHM, "standard": STANDARD_NAME, "event": event, "transition": transition, "previous_hash": previous, "event_hash": event_hash,
    });
    let canonical_receipt = phpjson::encode(&receipt, phpjson::UNICODE_SLASHES);
    let message = format!("HC-PQC-ACTION-V1.{}", b64u(&canonical_receipt));
    let Some(kp) = keypair else {
        keypair_none_effects(ctx);
        return Step::Go(Outcome::Error(503, "pqc_signing_unavailable"));
    };
    let Some(signature) = super::mldsa::sign_b64(&kp.secret_key_b64, &message) else { return Step::Go(Outcome::Error(503, "pqc_signing_unavailable")) };
    let pqc = json!({"algorithm": ALGORITHM, "standard": STANDARD_NAME, "signature_b64": signature, "key_fingerprint": fingerprint(&kp.public_key_b64)});
    let receipt_hash = sha256_hex(&canonical_receipt);
    let permit = seal(
        key,
        &json!({
            "kind": "pqc-action-permit", "v": VERSION, "sid_hash": sid_hash, "event_id": input.event_id, "event_hash": event_hash,
            "transition_product": transition["transition_product"], "receipt_hash": receipt_hash, "request_path": input.request_path,
            "method": input.method, "pqc_signed": true, "iat": now, "exp": now + PERMIT_TTL,
        }),
    );
    state.last_seq = input.seq;
    state.chain_head = event_hash.clone();
    state.recent_event_ids.push(input.event_id.clone());
    let mut uniq: Vec<String> = Vec::new();
    for id in state.recent_event_ids.drain(..) {
        if !uniq.contains(&id) {
            uniq.push(id);
        }
    }
    let skip = uniq.len().saturating_sub(128);
    state.recent_event_ids = uniq.split_off(skip);
    state.rate_count += 1;
    state.updated_at = now;
    let _ = f.seek(SeekFrom::Start(0));
    if f.set_len(0).is_err() || f.write_all(&state.to_json()).is_err() {
        return Step::Go(Outcome::Error(503, "pqc_action_state_write_failed"));
    }
    let _ = f.flush();
    append_audit(ctx, &json!({"receipt": receipt, "receipt_hash": receipt_hash, "pqc": pqc}));
    Step::Go(Outcome::Done(
        200,
        json!({"ok": true, "next_seq": input.seq + 1, "receipt": receipt, "receipt_hash": receipt_hash, "event_hash": event_hash, "transition": transition, "permit_token": permit, "pqc": pqc}),
    ))
}

/// `pqaAppendAudit($record)`.
fn append_audit(ctx: &Ctx, record: &Value) {
    let path = audit_path(ctx);
    let mut line = phpjson::encode(record, phpjson::UNICODE_SLASHES);
    line.push(b'\n');
    if let Ok(mut f) = OpenOptions::new().append(true).create(true).open(&path) {
        if flock(&f, libc::LOCK_EX) {
            let _ = f.write_all(&line);
            let _ = f.flush();
            flock(&f, libc::LOCK_UN);
        }
    }
    state_files::chmod(&audit_path(ctx), 0o600);
}

fn audit_path(ctx: &Ctx) -> PathBuf {
    let day = router_steps::gmdate_c(auth::now()).unwrap_or_default();
    ensure_data_dir(ctx).join(format!("audit-{}.jsonl", &day[..10.min(day.len())]))
}

