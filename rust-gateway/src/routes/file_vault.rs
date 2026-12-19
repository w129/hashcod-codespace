//! The File Vault: `/api/hashcod-file-vault` and `/hashcod-file-vault.php` (hashcod-file-vault.php: list, download,
//! delete) and `/api/hashcod-file-vault-fast-upload` and `/hashcod-file-vault-fast-upload.php`
//! (hashcod-file-vault-fast-upload.php: verify-totp, prepare, complete).
//!
//! router.php reaches them as "bootstrap controllers": after its gates and its platform period guard (Pro, peak hours),
//! it rewrites `REQUEST_URI` to `/api/admin-device/status` (query kept) and loads the controller, which runs the
//! period guard again and `securityBootstrap('api')` (whose rate buckets therefore are the admin-device status ones).
//! These handlers run router.php's steps themselves (`self_prelude`), so that everything that has to go to PHP is
//! decided before anything is counted or written.
//!
//! Supabase (PostgREST rows of `l8_files`, Storage objects, the signed upload URL) is reached as supabase.php reaches it
//! (core::supabase_rest), and the TOTP check of the `hashcod-file-vault-totp` helper is made here (core::file_vault).
//!
//! Handed to PHP (`Step::Php`) before anything is counted or written: the shared Redis state configured (rate limits,
//! file codes, the Supabase circuit breaker and the RaaS debt cache live there), the Supabase circuit breaker in any
//! state but its untouched one (`supabase_rest::breaker_pristine`), the legacy account session (`l8_auth_session`, a
//! bearer token or `?token=` of 16 bytes or more: `authValidateSession` reads PHP's caches and stores), a multipart
//! `upload` (PHP's `$_FILES`), a `delete` whose body is a form (`$_POST`), a fast-upload `prepare` with the shared
//! PostgreSQL store (the uploader's contact details live there), query strings with array parameters, a body serde
//! cannot read as PHP does, and a platform secret or Supabase setting kept where only PHP reads it.

use serde_json::{json, Map, Value};

use super::{Fut, Route};
use crate::core::file_vault::{self as fv, MAX_UPLOAD_BYTES};
use crate::core::gates::{php_intval, php_str};
use crate::core::phpjson;
use crate::core::router_steps::{php_empty, php_index, php_isset, php_lower, php_trim, server_var};
use crate::core::supabase_rest_vault::{self as sb, Supa};
use crate::core::{api_php, auth, gates, security, Ctx, Reply, Step};
use crate::{step, State};

const VAULT_API: &str = "/api/hashcod-file-vault";
const VAULT_PHP: &str = "/hashcod-file-vault.php";
const FAST_API: &str = "/api/hashcod-file-vault-fast-upload";
const FAST_PHP: &str = "/hashcod-file-vault-fast-upload.php";
const ROW_SELECT: &str = "select=id,account_key,filename,mime_type,size_bytes,hash,supabase_object,upload_date,meta";
/// `HFVU_TICKET_TTL`.
const TICKET_TTL: i64 = 1800;

pub fn route_for(path: &str) -> Option<Route> {
    match path {
        VAULT_API | VAULT_PHP => Some(Route { handler: vault, max_body: 1 << 20 }),
        FAST_API | FAST_PHP => Some(Route { handler: fast, max_body: 1 << 20 }),
        _ => None,
    }
}

/// These handlers run router.php's steps themselves.
pub fn self_prelude(path: &str) -> bool {
    matches!(path, VAULT_API | VAULT_PHP | FAST_API | FAST_PHP)
}

fn vault<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve_vault(state, ctx, true))
}

fn fast<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve_fast(state, ctx, true))
}

/// `hfvJson` / `hfvuJson`: on top of the headers sent so far.
fn json_reply(ctx: &mut Ctx, status: u16, payload: &Value) -> Reply {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store");
    r.header("X-Content-Type-Options", "nosniff");
    r.body = phpjson::encode(payload, phpjson::UNICODE_SLASHES);
    r
}

fn halt<T>(ctx: &mut Ctx, status: u16, payload: Value) -> Step<T> {
    Step::Halt(json_reply(ctx, status, &payload))
}

fn fail<T>(ctx: &mut Ctx, status: u16, error: &str) -> Step<T> {
    halt(ctx, status, json!({"ok": false, "error": error}))
}

/// An uncaught exception: security.php's `securityGlobalExceptionHandler` answers a 500 JSON on top of the headers
/// sent so far.
fn fatal(ctx: &mut Ctx) -> Step<Reply> {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = 500;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store");
    r.header("X-L8-Crash-Guard", "active");
    let mut id = [0u8; 8];
    getrandom::getrandom(&mut id).expect("the OS random source is available");
    let payload = json!({"ok": false, "error": "Internal server error", "code": "server_exception", "status": 500, "request_id": fv::hex(&id)});
    r.body = phpjson::encode(&payload, phpjson::UNICODE);
    Step::Halt(r)
}

/// `$_GET` as bytes; `None` (PHP) for array parameters.
fn query(ctx: &Ctx) -> Option<std::collections::HashMap<String, Vec<u8>>> {
    api_php::query_bytes(&ctx.query)
}

/// `(string)($a[$k] ?? $default)`.
fn sval(v: Option<&Value>, default: &str) -> String {
    match v {
        None | Some(Value::Null) => default.to_string(),
        Some(v) => php_str(v),
    }
}

/// A request body decoded as `json_decode($raw, true)`, kept only when it is an array (`[]` otherwise).
fn json_body(raw: &[u8]) -> Result<Value, ()> {
    if raw.is_empty() {
        return Ok(Value::Object(Map::new()));
    }
    match phpjson::decode(raw) {
        Ok(Some(v @ Value::Object(_))) | Ok(Some(v @ Value::Array(_))) => Ok(v),
        Ok(_) => Ok(Value::Object(Map::new())),
        Err(_) => Err(()),
    }
}

fn is_empty_array(v: &Value) -> bool {
    match v {
        Value::Object(m) => m.is_empty(),
        Value::Array(a) => a.is_empty(),
        _ => true,
    }
}

/// `hashcodWorkspaceNumericData()['proof']`: the legacy numeric-series device, `None` when there is none.
fn numeric_proof(ctx: &Ctx) -> Step<Option<String>> {
    let raw = ctx.cookie("l8_numeric_series_access_v1").unwrap_or("").to_string();
    if raw.is_empty() {
        return Step::Go(None);
    }
    let Some(data) = step!(auth::open_signed(&ctx.env, &raw)) else { return Step::Go(None) };
    if !matches!(php_index(&data, "kind"), Some(Value::String(k)) if k == "numeric-series-access-v1") {
        return Step::Go(None);
    }
    if php_index(&data, "exp").map(php_intval).unwrap_or(0) < auth::now() {
        return Step::Go(None);
    }
    let ua = ctx.headers.get("user-agent").map(|v| v.as_bytes().to_vec()).unwrap_or_default();
    let ua_hash = &fv::hex(&<sha2::Sha256 as sha2::Digest>::digest(&ua))[..32];
    if sval(php_index(&data, "ua"), "") != ua_hash {
        return Step::Go(None);
    }
    if sval(php_index(&data, "host"), "") != auth::host(ctx) {
        return Step::Go(None);
    }
    let proof = sval(php_index(&data, "proof"), "").to_ascii_lowercase();
    if proof.len() != 64 || !proof.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c)) {
        return Step::Go(None);
    }
    Step::Go(Some(proof))
}

/// `hfvReadAccounts()`: the global vault account, then the legacy workspace one when this device has it. `Php` when
/// `authValidateSession` would look a token up.
fn read_accounts(ctx: &Ctx, secret: &[u8; 32], get: &std::collections::HashMap<String, Vec<u8>>) -> Step<Vec<String>> {
    let mut rows = vec![fv::account(secret)];
    match step!(numeric_proof(ctx)) {
        Some(proof) => {
            let legacy = format!("hcw_{}", &fv::hmac_hex(secret, format!("hashcod-workspace-v2|{proof}").as_bytes())[..48]);
            if !rows.contains(&legacy) {
                rows.push(legacy);
            }
        }
        None => {
            if api_php::session_lookup_needed(&api_php::session_token(ctx, get)) {
                return Step::Php;
            }
        }
    }
    Step::Go(rows)
}

/// `hfvRequireSameOriginAction()`.
fn vault_same_origin(ctx: &Ctx) -> bool {
    let xrw = server_var(ctx, "HTTP_X_REQUESTED_WITH").unwrap_or_default();
    if !xrw.eq_ignore_ascii_case("XMLHttpRequest") || php_lower(&server_var(ctx, "HTTP_SEC_FETCH_SITE").unwrap_or_default()) == "cross-site" {
        return false;
    }
    let origin = ctx.headers.get("origin").map(|v| v.as_bytes().to_vec()).unwrap_or_default();
    let origin = crate::core::php_text::trim(&origin);
    if origin.is_empty() {
        return true;
    }
    let Some((scheme, host, port)) = auth::parse_url_scheme_host_port(origin) else { return false };
    let mut origin_host = host.unwrap_or_default().to_ascii_lowercase();
    if let Some(p) = port {
        origin_host.extend_from_slice(format!(":{p}").as_bytes());
    }
    let want: &[u8] = if auth::is_https(ctx) { b"https" } else { b"http" };
    let http_host = ctx.headers.get("host").map(|v| v.as_bytes().to_ascii_lowercase()).unwrap_or_default();
    scheme.unwrap_or_default().to_ascii_lowercase() == want && http_host == origin_host
}

/// `hfvuSameOrigin()`.
fn fast_same_origin(ctx: &Ctx) -> bool {
    let xrw = server_var(ctx, "HTTP_X_REQUESTED_WITH").unwrap_or_default();
    if !xrw.eq_ignore_ascii_case("XMLHttpRequest") {
        return false;
    }
    if php_lower(php_trim(&server_var(ctx, "HTTP_SEC_FETCH_SITE").unwrap_or_default())) == "cross-site" {
        return false;
    }
    let origin = ctx.headers.get("origin").map(|v| v.as_bytes().to_vec()).unwrap_or_default();
    let origin = crate::core::php_text::trim(&origin);
    if origin.is_empty() {
        return true;
    }
    let Some((scheme, host, port)) = auth::parse_url_scheme_host_port(origin) else { return false };
    let scheme = scheme.unwrap_or_default().to_ascii_lowercase();
    if scheme != b"http" && scheme != b"https" {
        return false;
    }
    let host = host.unwrap_or_default().to_ascii_lowercase();
    let mut expected = host.clone();
    if let Some(p) = port {
        expected.extend_from_slice(format!(":{p}").as_bytes());
    }
    let want: &[u8] = if auth::is_https(ctx) { b"https" } else { b"http" };
    let http_host = ctx.headers.get("host").map(|v| crate::core::php_text::trim(v.as_bytes()).to_ascii_lowercase()).unwrap_or_default();
    scheme == want && !host.is_empty() && http_host == expected
}

/* ================================================================ hashcod-file-vault.php */

/// `hfvTotpProtected($row)`.
fn totp_protected(meta: &Value) -> bool {
    !php_empty(php_index(meta, "access_code_hash")) || (!php_empty(php_index(meta, "totp_protected")) && !php_empty(php_index(meta, "totp_secret_cipher")))
}

/// `hfvAccessProtection($row)`.
fn access_protection(meta: &Value) -> &'static str {
    if matches!(php_index(meta, "access_protection"), Some(Value::String(s)) if s == "access-code") || php_isset(meta, "access_code_hash") {
        return "access-code";
    }
    if totp_protected(meta) { "totp" } else { "unprotected" }
}

fn row_meta(row: &Value) -> Value {
    fv::meta_array(php_index(row, "meta"))
}

/// `hfvListRowsForAccount($account)`.
async fn list_rows_for(ctx: &Ctx, supa: &Supa, account: &str) -> Vec<Value> {
    let q = format!("{ROW_SELECT}&account_key=eq.{}&is_deleted=eq.false&order=upload_date.desc", gates::rawurlencode(account));
    let res = sb::db_select(ctx, &supa.cfg, "l8_files", &q).await;
    let Some(body) = res.body.filter(|b| res.ok && (b.is_object() || b.is_array())) else { return Vec::new() };
    let mut rows = Vec::new();
    for row in phpjson::values(&body) {
        if !(row.is_object() || row.is_array()) {
            continue;
        }
        let id = sval(php_index(row, "id"), "");
        if !fv::id_valid(&id, true) {
            continue;
        }
        let meta = row_meta(row);
        match php_index(&meta, "vault") {
            None | Some(Value::Null) => {}
            Some(Value::String(s)) if s == "hashcod-file-vault" => {}
            _ => continue,
        }
        rows.push(row.clone());
    }
    rows
}

/// `hfvFindRow($accounts, $id)`.
async fn find_row(ctx: &Ctx, supa: &Supa, accounts: &[String], id: &str) -> Option<Value> {
    for account in accounts {
        let q = format!("{ROW_SELECT}&id=eq.{}&account_key=eq.{}&is_deleted=eq.false&limit=1", gates::rawurlencode(id), gates::rawurlencode(account));
        let res = sb::db_select(ctx, &supa.cfg, "l8_files", &q).await;
        if !res.ok {
            continue;
        }
        let Some(body) = res.body.filter(|b| b.is_object() || b.is_array()) else { continue };
        let first = php_index(&body, "0");
        if php_empty(first) {
            continue;
        }
        let first = first.expect("not empty");
        if first.is_object() || first.is_array() {
            return Some(first.clone());
        }
        // A first element that is not an array: null for this account, and hfvFindRow tries the next one.
    }
    None
}

/// `hfvDeleteStorageObject($object)`.
async fn delete_storage_object(ctx: &Ctx, supa: &Supa, object: &str) -> bool {
    let object = sb::object_path(object);
    if object.is_empty() {
        return true;
    }
    let mut opts = sb::Opts::new("DELETE");
    opts.body = sb::Payload::Json(json!({"prefixes": [object]}));
    opts.timeout = 120;
    let res = sb::request(ctx, &supa.cfg, &format!("storage/v1/object/{}", gates::rawurlencode(&supa.cfg.bucket)), opts).await;
    res.ok || res.status == 404
}

/// `hfvTotpRateLimit($id)`.
fn totp_rate_limit(ctx: &mut Ctx, id: &str) -> Step<()> {
    let digest = fv::hex(&<sha2::Sha256 as sha2::Digest>::digest(id.as_bytes()));
    let rate = step!(security::rate_allow_sliding(ctx, &format!("hashcod_file_vault_totp_{}", &digest[..24]), 8, 60, None));
    if !rate.allowed {
        return fail(ctx, 429, "Too many verification attempts. Try again shortly.");
    }
    Step::Go(())
}

/// `hfvRequireTotp($row, $code, true)`.
async fn require_totp(ctx: &mut Ctx, secret: &[u8; 32], row: &Value, code: &str) -> Step<()> {
    let meta = row_meta(row);
    let id = sval(php_index(row, "id"), "file");
    if access_protection(&meta) == "access-code" {
        step!(totp_rate_limit(ctx, &id));
        let row_id = sval(php_index(row, "id"), "");
        let hash = sval(php_index(&meta, "access_code_hash"), "");
        let (code, secret_copy) = (code.to_string(), *secret);
        let ok = tokio::task::spawn_blocking(move || fv::access_code_verify(&code, &row_id, &hash, &secret_copy)).await.unwrap_or(false);
        if !ok {
            return fail(ctx, 401, "Use the exact code chosen by the person who uploaded this file.");
        }
        return Step::Go(());
    }
    if !totp_protected(&meta) {
        return fail(ctx, 409, "This file has no uploader access code. Ask the uploader to upload it again with code protection.");
    }
    step!(totp_rate_limit(ctx, &id));
    let totp_secret = fv::totp_open_secret(secret, &sval(php_index(&meta, "totp_secret_cipher"), ""));
    let code = php_trim(code);
    let code_ok = code.len() == 6 && code.bytes().all(|c| c.is_ascii_digit());
    if totp_secret.is_empty() || !code_ok || !fv::totp_helper_present() || !fv::totp_valid(&totp_secret, code, auth::now()) {
        return fail(ctx, 401, "The TOTP code is invalid or expired.");
    }
    Step::Go(())
}

/// `hfvStreamRow($row)`.
async fn stream_row(ctx: &mut Ctx, supa: &Supa, row: &Value) -> Step<Reply> {
    step!(crate::core::raas_debt::no_download(ctx, None));
    let object = sval(php_index(row, "supabase_object"), "");
    if object.is_empty() {
        return fail(ctx, 404, "Stored object is missing.");
    }
    let download = sb::storage_download(ctx, &supa.cfg, &object).await;
    let Some(data) = download.raw.filter(|_| download.ok) else { return fail(ctx, 502, "Could not restore the stored file.") };
    let name = fv::original_name(&sval(php_index(row, "filename"), "file"));
    let mut fallback: String = name.bytes().map(|b| if b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-') { b as char } else { '_' }).collect();
    if fallback.is_empty() || fallback == "0" {
        fallback = "file".into();
    }
    let mut mime: String = sval(php_index(row, "mime_type"), "application/octet-stream").chars().filter(|c| *c != '\r' && *c != '\n').collect();
    if mime.is_empty() || mime == "0" {
        mime = "application/octet-stream".into();
    }
    let mut r = std::mem::take(&mut ctx.out);
    r.status = 200;
    r.header("Content-Type", api_php::php_content_type(&mime));
    r.header("Content-Length", data.len().to_string());
    r.header("Content-Disposition", format!("attachment; filename=\"{fallback}\"; filename*=UTF-8''{}", auth::raw_url_encode(&name)));
    r.header("Cache-Control", "private, no-store");
    r.header("X-Content-Type-Options", "nosniff");
    r.body = data;
    Step::Halt(r)
}

pub(super) async fn serve_vault(state: &State, ctx: &mut Ctx, prelude: bool) -> Step<Reply> {
    // ---- Everything that would end in PHP, decided before anything is counted or written.
    if security::shared_state_configured() {
        return Step::Php;
    }
    let Some(get) = query(ctx) else { return Step::Php };
    let action = php_lower(php_trim(&String::from_utf8_lossy(get.get("action").map(Vec::as_slice).unwrap_or(b"list"))));
    let method = ctx.method.as_str().to_string();
    if method == "POST" && action == "upload" {
        return Step::Php; // multipart: PHP's $_FILES
    }
    let secret = *step!(auth::access_secret(&ctx.env)).key();
    let accounts = step!(read_accounts(ctx, &secret, &get));
    let mut supa = step!(Supa::new(ctx));
    if supa.cfg.configured && !sb::breaker_pristine(ctx) {
        return Step::Php;
    }
    let posted = method == "POST" && (action == "download" || action == "delete");
    let body = if posted {
        match json_body(&ctx.body) {
            Ok(b) => b,
            Err(()) => return Step::Php,
        }
    } else {
        Value::Object(Map::new())
    };
    if posted && action == "download" {
        // raasDebtNoDownload() runs before the object is read: anything it would leave to PHP is decided now.
        if let Some(uid) = step!(crate::core::raas_debt::session_uid(ctx)) {
            step!(crate::core::raas_debt::status(ctx, &uid, auth::now()));
        }
    }
    if posted && action == "delete" && is_empty_array(&body) {
        let ct = ctx.header("content-type").unwrap_or_default().trim_start().to_ascii_lowercase();
        if ct.starts_with("application/x-www-form-urlencoded") || ct.starts_with("multipart/form-data") {
            return Step::Php; // `$body = $_POST`
        }
    }

    // ---- router.php, then the controller's own guard and bootstrap.
    if prelude {
        step!(gates::router_prelude(state, ctx).await);
    }
    ctx.path = "/api/admin-device/status".to_string();
    step!(crate::core::router_steps::period_guard(state, ctx, true, true).await);
    step!(security::bootstrap(ctx, "api"));
    let account = accounts[0].clone();
    if !supa.cfg.configured {
        return fail(ctx, 503, "Cloud storage is not configured.");
    }

    if method == "GET" && action == "list" {
        let mut map: Vec<(String, Value)> = Vec::new();
        for acct in &accounts {
            for row in list_rows_for(ctx, &supa, acct).await {
                let id = sval(php_index(&row, "id"), "");
                if id.is_empty() || map.iter().any(|(k, _)| *k == id) {
                    continue;
                }
                let meta = row_meta(&row);
                let Ok(price) = fv::usd_cents(php_index(&meta, "price_usd_cents")) else { return fatal(ctx) };
                let mut entry = Map::new();
                entry.insert("id".into(), json!(id));
                entry.insert("name".into(), json!(sval(php_index(&row, "filename"), "file")));
                entry.insert("type".into(), json!(sval(php_index(&row, "mime_type"), "application/octet-stream")));
                entry.insert("size".into(), json!(php_index(&row, "size_bytes").map(php_intval).unwrap_or(0)));
                entry.insert("uploadedAt".into(), json!(sval(php_index(&row, "upload_date"), "")));
                entry.insert("cloud".into(), json!(true));
                entry.insert("totpProtected".into(), json!(totp_protected(&meta)));
                entry.insert("accessProtection".into(), json!(access_protection(&meta)));
                entry.insert("priceUsdCents".into(), json!(price));
                map.push((id, Value::Object(entry)));
            }
        }
        let mut files: Vec<Value> = map.into_iter().map(|(_, v)| v).collect();
        let at = |v: &Value| v.get("uploadedAt").and_then(Value::as_str).unwrap_or("").as_bytes().to_vec();
        files.sort_by(|a, b| at(b).cmp(&at(a)));
        return halt(ctx, 200, json!({"ok": true, "files": files, "scope": "cross-device", "totp": {"period": 30, "digits": 6}}));
    }

    if method == "GET" && action == "download" {
        ctx.out.header("Allow", "POST");
        return fail(ctx, 405, "File downloads require a verified access-code POST request.");
    }

    if posted {
        if !vault_same_origin(ctx) {
            return fail(ctx, 403, "File verification must come from this platform.");
        }
        let id = php_trim(&sval(php_index(&body, "id"), "")).to_string();
        if !fv::id_valid(&id, true) {
            return fail(ctx, 400, "Invalid file id.");
        }
        let Some(row) = find_row(ctx, &supa, &accounts, &id).await else { return fail(ctx, 404, "File not found.") };
        let code = sval(php_index(&body, "code"), "");
        step!(require_totp(ctx, &secret, &row, &code).await);
        if action == "download" {
            return stream_row(ctx, &supa, &row).await;
        }
        let object = sval(php_index(&row, "supabase_object"), "");
        if !object.is_empty() && !delete_storage_object(ctx, &supa, &object).await {
            return fail(ctx, 502, "Could not remove the cloud object.");
        }
        let row_account = sval(php_index(&row, "account_key"), &account);
        let deleted = sb::db_soft_delete(ctx, &supa.cfg, "l8_files", &format!("id=eq.{}&account_key=eq.{}", gates::rawurlencode(&id), gates::rawurlencode(&row_account))).await;
        if !deleted.ok {
            return fail(ctx, 502, "Could not update the file index.");
        }
        let target = sval(php_index(&row, "filename"), &id);
        let meta = row_meta(&row);
        let acct = if row_account.is_empty() || row_account == "0" { current_account_key(ctx, &mut supa, &get).await } else { row_account };
        supa.log_activity(ctx, "FILE_VAULT_DELETE", target.as_bytes(), json!({"id": id, "totp": totp_protected(&meta)}), &acct).await;
        return halt(ctx, 200, json!({"ok": true, "id": id}));
    }

    fail(ctx, 405, "Unsupported file vault action.")
}

/// `supabaseCurrentAccountKey()` once no session token needs a lookup (checked before anything was written): the
/// `account_key` of the query (a JSON request has no `$_POST`), `X-Account-Key`, `X-L8-Account`, else the anonymous
/// key of this address.
async fn current_account_key(ctx: &Ctx, supa: &mut Supa, get: &std::collections::HashMap<String, Vec<u8>>) -> String {
    let candidates = [get.get("account_key").cloned(), server_var(ctx, "HTTP_X_ACCOUNT_KEY").map(String::into_bytes), server_var(ctx, "HTTP_X_L8_ACCOUNT").map(String::into_bytes)];
    for c in candidates.into_iter().flatten() {
        let c = crate::core::php_text::trim(&c);
        if (3..=64).contains(&c.len()) && c.iter().all(|b| b.is_ascii_alphanumeric() || *b == b'_' || *b == b'-') {
            return String::from_utf8_lossy(c).into_owned();
        }
    }
    let pepper = supa.auth_pepper(ctx).await;
    format!("anon_{}", &fv::hmac_hex(pepper.as_bytes(), ctx.remote_addr.to_string().as_bytes())[..16])
}

/* ================================================================ hashcod-file-vault-fast-upload.php */

/// `hfvuMime($mime)`.
fn fast_mime(mime: &str) -> String {
    let m: String = mime.chars().filter(|c| *c != '\r' && *c != '\n').collect();
    let m = php_trim(&m).to_string();
    let token = |s: &str| {
        let b = s.as_bytes();
        !b.is_empty() && b[0].is_ascii_alphanumeric() && b.iter().all(|c| c.is_ascii_alphanumeric() || b"!#$&^_.+-".contains(c))
    };
    let ok = !m.is_empty() && m.len() <= 160 && m.split_once('/').is_some_and(|(a, b)| token(a) && token(b));
    if ok { m } else { "application/octet-stream".into() }
}

/// `hfvuEncodeObjectPath($path)`.
fn encode_object_path(path: &str) -> String {
    path.replace('\\', "/").trim_start_matches('/').split('/').filter(|p| !p.is_empty()).map(auth::raw_url_encode).collect::<Vec<_>>().join("/")
}

/// `hfvuDirectStorageOrigin($supabaseUrl)`.
fn direct_storage_origin(url: &str) -> String {
    let trimmed = url.trim_end_matches('/').to_string();
    let Some((scheme, host, _port)) = auth::parse_url_scheme_host_port(url.as_bytes()) else { return trimmed };
    let Some(host) = host.filter(|h| !h.is_empty()) else { return trimmed };
    let host = String::from_utf8_lossy(&host).into_owned();
    let scheme = if scheme.unwrap_or_else(|| b"https".to_vec()).eq_ignore_ascii_case(b"http") { "http" } else { "https" };
    let lower = host.to_ascii_lowercase();
    if let Some(sub) = lower.strip_suffix(".supabase.co") {
        if !sub.is_empty() && sub.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-') {
            return format!("{scheme}://{}.storage.supabase.co", &host[..sub.len()]);
        }
    }
    trimmed
}

/// `hfvuCreateSignedUploadUrl($object)`: the upload URL, `None` when it could not be prepared.
async fn signed_upload_url(ctx: &Ctx, supa: &Supa, object: &str) -> Option<String> {
    let cfg = &supa.cfg;
    if !cfg.configured || cfg.secret_key.is_empty() {
        return None;
    }
    let route = format!("storage/v1/object/upload/sign/{}/{}", gates::rawurlencode(&cfg.bucket), encode_object_path(object));
    let mut opts = sb::Opts::new("POST");
    opts.headers.push("x-upsert: true".into());
    opts.body = sb::Payload::Raw(b"{}".to_vec());
    opts.timeout = 10;
    let res = sb::request(ctx, cfg, &route, opts).await;
    if !res.ok || !res.body_is_array() {
        return None;
    }
    let body = res.body.expect("array");
    let url_value = match php_index(&body, "url") {
        Some(v) if !v.is_null() => Some(v),
        _ => php_index(&body, "signedURL"),
    };
    let mut url = sval(url_value, "");
    if url.is_empty() {
        return None;
    }
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://")) {
        url = format!("{}/storage/v1{}", cfg.url.trim_end_matches('/'), if url.starts_with('/') { url.clone() } else { format!("/{url}") });
    }
    let base = cfg.url.trim_end_matches('/').to_string();
    let direct = direct_storage_origin(&base);
    if direct != base && url.starts_with(&format!("{base}/")) {
        url = format!("{direct}{}", &url[base.len()..]);
    }
    Some(url)
}

/// `hfvuTicketKey()`.
fn ticket_key(secret: &[u8; 32]) -> [u8; 32] {
    let mut h = <sha2::Sha256 as sha2::Digest>::new();
    sha2::Digest::update(&mut h, b"hashcod-file-vault-direct-upload-ticket-v1|");
    sha2::Digest::update(&mut h, secret);
    sha2::Digest::finalize(h).into()
}

/// `hfvuMakeTicket($payload)`.
fn make_ticket(secret: &[u8; 32], payload: &Value) -> String {
    let encoded = fv::b64u_encode(&phpjson::encode(payload, phpjson::UNICODE_SLASHES));
    let mac = fv::hmac_raw(&ticket_key(secret), encoded.as_bytes());
    format!("{encoded}.{}", fv::b64u_encode(&mac))
}

/// `hfvuOpenTicket($ticket)`.
fn open_ticket(secret: &[u8; 32], ticket: &str) -> Option<Value> {
    let (encoded, sig) = php_trim(ticket).split_once('.')?;
    let mac = fv::b64u_decode(sig);
    let expected = fv::hmac_raw(&ticket_key(secret), encoded.as_bytes());
    if mac.is_empty() || mac.len() != expected.len() || mac.iter().zip(&expected).fold(0u8, |a, (x, y)| a | (x ^ y)) != 0 {
        return None;
    }
    let payload = phpjson::decode(&fv::b64u_decode(encoded)).ok().flatten()?;
    if !(payload.is_object() || payload.is_array()) {
        return None;
    }
    if !matches!(php_index(&payload, "kind"), Some(Value::String(k)) if k == "hfv-direct-upload-v1") {
        return None;
    }
    if php_index(&payload, "exp").map(php_intval).unwrap_or(0) < auth::now() {
        return None;
    }
    Some(payload)
}

/// `hfvuFinalizeRecord($ticket, $sha256)`: `Err(message)` for a 502, `Halt` for the 400 of a bad id.
async fn finalize(ctx: &mut Ctx, supa: &mut Supa, secret: &[u8; 32], ticket: &Value, sha256: &str) -> Step<Result<Value, String>> {
    let account = fv::account(secret);
    if sval(php_index(ticket, "account"), "") != account {
        return Step::Go(Err("Upload ticket account mismatch.".into()));
    }
    let id = php_trim(&sval(php_index(ticket, "id"), "")).to_string();
    if !fv::id_valid(&id, false) {
        return fail(ctx, 400, "Invalid file id.");
    }
    let name = fv::original_name(&sval(php_index(ticket, "name"), "file"));
    let mime = fast_mime(&sval(php_index(ticket, "mime"), "application/octet-stream"));
    let size = php_index(ticket, "size").map(php_intval).unwrap_or(0).max(0);
    let object = sval(php_index(ticket, "object"), "");
    let sealed = sval(php_index(ticket, "totp"), "");
    let code_hash = sval(php_index(ticket, "access_code_hash"), "");
    let fixed = matches!(php_index(ticket, "protection"), Some(Value::String(p)) if p == "access-code");
    if object.is_empty() || (if fixed { code_hash.is_empty() } else { sealed.is_empty() }) || size > MAX_UPLOAD_BYTES {
        return Step::Go(Err("Upload ticket is incomplete.".into()));
    }
    let sha256 = if sha256.len() == 64 && sha256.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c)) { sha256.to_string() } else { String::new() };
    let Ok(price) = fv::usd_cents(php_index(ticket, "priceUsdCents")) else { return fatal(ctx).map_go() };
    let uploaded_at = crate::core::router_steps::gmdate_c(auth::now()).unwrap_or_default();
    let mut meta = Map::new();
    meta.insert("vault".into(), json!("hashcod-file-vault"));
    meta.insert("original_name".into(), json!(name));
    meta.insert("sha256".into(), json!(sha256));
    if fixed {
        meta.insert("access_protection".into(), json!("access-code"));
        meta.insert("access_code_hash".into(), json!(code_hash));
    } else {
        meta.insert("totp_protected".into(), json!(true));
        meta.insert("totp_secret_cipher".into(), json!(sealed));
        meta.insert("totp_backend".into(), json!("github.com/pquerna/otp/totp"));
        meta.insert("totp_algorithm".into(), json!("SHA1"));
        meta.insert("totp_digits".into(), json!(6));
        meta.insert("totp_period".into(), json!(30));
    }
    meta.insert("upload_transport".into(), json!("direct-signed-storage"));
    meta.insert("upload_strategy".into(), json!("aws-style-direct-object-transfer"));
    meta.insert("upload_version".into(), json!(1));
    meta.insert("price_usd_cents".into(), json!(price));
    let db = supa.sync_file_record(ctx, &account, &id, &name, &mime, size, &sha256, &object, &uploaded_at, Value::Object(meta)).await;
    if !db.ok {
        return Step::Go(Err("The file could not be indexed in the cloud vault.".into()));
    }
    supa.log_activity(ctx, "FILE_VAULT_UPLOAD_FAST", name.as_bytes(), json!({"id": id, "size": size, "transport": "direct-signed-storage", "totp": true}), &account).await;
    Step::Go(Ok(json!({
        "ok": true,
        "file": {
            "id": id, "name": name, "type": mime, "size": size, "uploadedAt": uploaded_at, "cloud": true, "totpProtected": true,
            "accessProtection": if fixed { "access-code" } else { "totp" }, "transport": "direct", "priceUsdCents": price,
        },
    })))
}

trait MapGo<T> {
    fn map_go(self) -> Step<T>;
}

impl<T> MapGo<T> for Step<Reply> {
    fn map_go(self) -> Step<T> {
        match self {
            Step::Go(r) | Step::Halt(r) => Step::Halt(r),
            Step::Php => Step::Php,
        }
    }
}

pub(super) async fn serve_fast(state: &State, ctx: &mut Ctx, prelude: bool) -> Step<Reply> {
    // ---- Everything that would end in PHP, decided before anything is counted or written.
    if security::shared_state_configured() {
        return Step::Php;
    }
    let Some(get) = query(ctx) else { return Step::Php };
    let body = if ctx.body.is_empty() || ctx.body.len() > 65_536 {
        Value::Object(Map::new())
    } else {
        match json_body(&ctx.body) {
            Ok(b) => b,
            Err(()) => return Step::Php,
        }
    };
    let action_raw = match get.get("action") {
        Some(v) => String::from_utf8_lossy(v).into_owned(),
        None => sval(php_index(&body, "action"), ""),
    };
    let action = php_lower(php_trim(&action_raw));
    let secret = *step!(auth::access_secret(&ctx.env)).key();
    let mut supa = step!(Supa::new(ctx));
    let posted = ctx.method.as_str().eq_ignore_ascii_case("POST");
    if posted && (action == "prepare" || action == "complete") && supa.cfg.configured && !sb::breaker_pristine(ctx) {
        return Step::Php;
    }
    if posted && action == "prepare" && crate::core::env::shared_kv_enabled() {
        return Step::Php;
    }

    // ---- router.php, then the controller's own guard and bootstrap.
    if prelude {
        step!(gates::router_prelude(state, ctx).await);
    }
    ctx.path = "/api/admin-device/status".to_string();
    step!(crate::core::router_steps::period_guard(state, ctx, true, true).await);
    step!(security::bootstrap(ctx, "api"));
    let rate = step!(security::rate_allow_sliding(ctx, "hashcod_file_vault_fast_upload", 60, 60, None));
    if !rate.allowed {
        return fail(ctx, 429, "Too many upload requests. Try again shortly.");
    }
    if !posted {
        ctx.out.header("Allow", "POST");
        return fail(ctx, 405, "Method not allowed.");
    }
    if !fast_same_origin(ctx) {
        return fail(ctx, 403, "Upload requests must come from this platform.");
    }

    if action == "verify-totp" {
        let rate = step!(security::rate_allow_sliding(ctx, "hashcod_file_vault_setup_totp", 8, 60, None));
        if !rate.allowed {
            return fail(ctx, 429, "Too many verification attempts. Try again shortly.");
        }
        let totp_secret = fv::totp_normalize_secret(&sval(php_index(&body, "totp_secret"), ""));
        let code = php_trim(&sval(php_index(&body, "totp_code"), "")).to_string();
        if !fv::totp_helper_present() {
            return halt(ctx, 503, json!({"ok": false, "code": "totp_unavailable", "error": "TOTP verification is unavailable. Try again shortly."}));
        }
        let code_ok = code.len() == 6 && code.bytes().all(|c| c.is_ascii_digit());
        if totp_secret.is_empty() || !code_ok || !fv::totp_valid(totp_secret.as_bytes(), &code, auth::now()) {
            return halt(ctx, 401, json!({"ok": false, "code": "invalid_totp", "error": "Use the current 6-digit code for this exact setup key. Check automatic time in your authenticator."}));
        }
        return halt(ctx, 200, json!({"ok": true}));
    }

    if action == "prepare" {
        let id = php_trim(&sval(php_index(&body, "id"), "")).to_string();
        if !fv::id_valid(&id, false) {
            return fail(ctx, 400, "Invalid file id.");
        }
        let name = fv::original_name(&sval(php_index(&body, "name"), "file"));
        let mime = fast_mime(&sval(php_index(&body, "type"), "application/octet-stream"));
        let Ok(price) = fv::usd_cents(php_index(&body, "priceUsdCents")) else { return fail(ctx, 400, fv::USD_ERROR) };
        let size = match php_index(&body, "size") {
            None | Some(Value::Null) => -1,
            Some(v) => php_intval(v),
        };
        if !(0..=MAX_UPLOAD_BYTES).contains(&size) {
            return fail(ctx, 413, "Cloud files must be 95 MB or smaller.");
        }
        let code = crate::core::file_code::normalize(&sval(php_index(&body, "access_code"), ""));
        let state_code = fv::hfc_consume(ctx, &secret, &code, &id);
        if state_code != "ok" {
            let status = if state_code == "storage" { 503 } else { 400 };
            return halt(ctx, status, json!({"ok": false, "code": format!("file_code_{state_code}"), "error": fv::hfc_refusal(state_code)}));
        }
        let (c, i) = (code.clone(), id.clone());
        let code_hash = tokio::task::spawn_blocking(move || fv::access_code_hash(&c, &i, &secret)).await.unwrap_or_default();
        let account = fv::account(&secret);
        let object = fv::object_path(&account, &id, &name);
        let Some(url) = signed_upload_url(ctx, &supa, &object).await else {
            return halt(ctx, 503, json!({
                "ok": false, "fallback": true, "code": "cloud_upload_unavailable",
                "error": "Cloud storage is unavailable. The file can be saved with code protection on this device.",
            }));
        };
        let now = auth::now();
        let ticket = make_ticket(&secret, &json!({
            "kind": "hfv-direct-upload-v1", "id": id, "account": account, "name": name, "mime": mime, "size": size, "priceUsdCents": price,
            "object": object, "protection": "access-code", "access_code_hash": code_hash, "iat": now, "exp": now + TICKET_TTL,
        }));
        return halt(ctx, 200, json!({
            "ok": true, "mode": "direct-signed-storage", "strategy": "aws-style-direct-object-transfer", "uploadUrl": url, "ticket": ticket,
            "retry": {"maxAttempts": 3, "baseDelayMs": 400},
        }));
    }

    if action == "complete" {
        let Some(ticket) = open_ticket(&secret, &sval(php_index(&body, "ticket"), "")) else {
            return fail(ctx, 401, "Upload ticket is invalid or expired.");
        };
        let sha = php_trim(&sval(php_index(&body, "sha256"), "")).to_ascii_lowercase();
        return match step!(finalize(ctx, &mut supa, &secret, &ticket, &sha).await) {
            Ok(result) => halt(ctx, 201, result),
            Err(error) => fail(ctx, 502, &error),
        };
    }

    fail(ctx, 400, "Unsupported fast-upload action.")
}

#[cfg(test)]
#[path = "file_vault_tests.rs"]
mod tests;
