//! What supabase.php (and auth.php's pepper) do on this instance when Supabase is not configured: the account key of the
//! request (`supabaseCurrentAccountKey`), `authPepper()`, and `supabaseLogActivity`, which always appends to the local
//! activity log (`data_storage/activity_logs/<account>/<Y-m>.jsonl`) and queues the row for a later sync
//! (`data_storage/sync_queue/mut_<time>_<hex>.json`, `supabaseQueueSyncMutation`), whether Supabase is configured or not.
//!
//! Callers decide beforehand that PHP would not reach Supabase or the account store: Supabase not configured, and no
//! session token that `authValidateSession` would look up (`api_php::session_lookup_needed`).

use std::collections::HashMap;
use std::io::Write;

use serde_json::{json, Map, Value};

use super::router_steps::server_var;
use super::{phpjson, Ctx, Step};

/// The permanent master pepper (`authMasterPepper()`), used when no pepper is configured and Supabase is not.
const MASTER_PEPPER_SOURCE: &[u8] = b"l8_auth_master_pepper_pqc_HASHCOD_PQC_MASTER_PEPPER_V1_2026_STABLE_SUPABASE_PERSISTENCE";

pub fn sha256_hex(data: &[u8]) -> String {
    use sha2::Digest;
    sha2::Sha256::digest(data).iter().map(|b| format!("{b:02x}")).collect()
}

pub fn hmac_sha256_hex(key: &[u8], data: &[u8]) -> String {
    use hmac::Mac;
    let mut mac = hmac::Hmac::<sha2::Sha256>::new_from_slice(key).expect("any key length");
    mac.update(data);
    mac.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect()
}

pub fn random_hex(n: usize) -> String {
    let mut b = vec![0u8; n];
    getrandom::getrandom(&mut b).expect("system randomness");
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// `authPepper()` with Supabase not configured: `L8_AUTH_PEPPER` (`secretGet`), else the master pepper.
pub fn auth_pepper(ctx: &Ctx) -> Step<String> {
    match ctx.env.secret("L8_AUTH_PEPPER") {
        Ok(p) if !p.is_empty() => Step::Go(p),
        Ok(_) => Step::Go(sha256_hex(MASTER_PEPPER_SOURCE)),
        Err(_) => Step::Php,
    }
}

/// `^[a-zA-Z0-9_-]{3,64}$` on a trimmed value.
fn valid_key(v: &[u8]) -> bool {
    (3..=64).contains(&v.len()) && v.iter().all(|b| b.is_ascii_alphanumeric() || *b == b'_' || *b == b'-')
}

/// `supabaseCurrentAccountKey()` once the session token is known to need no lookup: `$_POST['account_key']` (`post`),
/// `$_GET['account_key']`, `X-Account-Key`, `X-L8-Account`, else `anon_` and 16 hex digits of the HMAC of
/// `REMOTE_ADDR` with the pepper.
pub fn current_account_key(ctx: &Ctx, get: &HashMap<String, Vec<u8>>, post: Option<&HashMap<String, Vec<u8>>>) -> Step<String> {
    let candidates = [
        post.and_then(|p| p.get("account_key").cloned()),
        get.get("account_key").cloned(),
        server_var(ctx, "HTTP_X_ACCOUNT_KEY").map(String::into_bytes),
        server_var(ctx, "HTTP_X_L8_ACCOUNT").map(String::into_bytes),
    ];
    for c in candidates.into_iter().flatten() {
        let c = super::php_text::trim(&c);
        if !c.is_empty() && valid_key(c) {
            return Step::Go(String::from_utf8_lossy(c).into_owned());
        }
    }
    let pepper = crate::step!(auth_pepper(ctx));
    let ip = ctx.remote_addr.to_string();
    Step::Go(format!("anon_{}", &hmac_sha256_hex(pepper.as_bytes(), ip.as_bytes())[..16]))
}

/// `substr($s, 0, $n)` on bytes.
fn cut(s: &[u8], n: usize) -> &[u8] {
    &s[..s.len().min(n)]
}

/// `date('Y-m')` (UTC).
fn year_month(t: i64) -> String {
    super::router_steps::gmdate_c(t).map(|s| s[..7].to_string()).unwrap_or_default()
}

/// `supabaseLogActivity($action, $target, $payload, $acct, $status)`: the local log line and the sync-queue file.
/// A target or user agent cut inside a UTF-8 character makes PHP's `json_encode` fail: the log gets an empty line and
/// the queue file is empty, as in PHP.
pub fn log_activity(ctx: &Ctx, acct: &str, action: &str, target: &[u8], payload: Value, status: &str) -> Step<()> {
    let pepper = crate::step!(auth_pepper(ctx));
    let now = super::auth::now();
    let id = format!("act_{}_{}", random_hex(8), now);
    let ip_hash = sha256_hex(format!("{}{}", ctx.remote_addr, pepper).as_bytes());
    let ua_raw = ctx.headers.get("user-agent").map(|v| v.as_bytes().to_vec()).unwrap_or_default();
    let target = String::from_utf8(cut(target, 255).to_vec());
    let ua = String::from_utf8(cut(&ua_raw, 200).to_vec());
    let row = match (target, ua) {
        (Ok(target), Ok(ua)) => {
            let mut row = Map::new();
            row.insert("id".into(), json!(id));
            row.insert("account_key".into(), json!(acct));
            row.insert("action".into(), json!(action));
            row.insert("target".into(), json!(target));
            row.insert("payload".into(), payload);
            row.insert("ip_hash".into(), json!(ip_hash));
            row.insert("user_agent".into(), json!(ua));
            row.insert("status".into(), json!(status));
            row.insert("created_at".into(), json!(super::router_steps::gmdate_c(now).unwrap_or_default()));
            Some(Value::Object(row))
        }
        _ => None,
    };
    let app = ctx.env.app_dir.clone();
    let log_dir = app.join("data_storage/activity_logs").join(super::auth::raw_url_encode(acct));
    super::state_files::mkdir_0700(&log_dir);
    let line = row.as_ref().map(|r| phpjson::encode(r, phpjson::UNICODE)).unwrap_or_default();
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(log_dir.join(format!("{}.jsonl", year_month(now)))) {
        let mut data = line;
        data.push(b'\n');
        let _ = f.write_all(&data);
    }
    queue_sync_mutation(ctx, "l8_activity_log", "upsert", row);
    Step::Go(())
}

/// `supabaseQueueSyncMutation($table, $action, $payload)`; `None` stands for a payload `json_encode` cannot write.
pub fn queue_sync_mutation(ctx: &Ctx, table: &str, action: &str, payload: Option<Value>) {
    let dir = ctx.env.app_dir.join("data_storage/sync_queue");
    super::state_files::mkdir_0700(&dir);
    let now = super::auth::now();
    let id = format!("mut_{}_{}", now, random_hex(6));
    let body = payload.map(|payload| {
        let item = json!({"id": id, "table": table, "action": action, "payload": payload, "queued_at": super::router_steps::gmdate_c(now).unwrap_or_default()});
        super::api_php::encode_pretty(&item, phpjson::UNICODE)
    });
    put_locked(&dir.join(format!("{id}.json")), &body.unwrap_or_default());
}

/// `file_put_contents($path, $data, LOCK_EX)`.
pub fn put_locked(path: &std::path::Path, data: &[u8]) -> bool {
    match super::state_files::Locked::open(path) {
        Some(mut l) => {
            l.replace(data);
            true
        }
        None => false,
    }
}
