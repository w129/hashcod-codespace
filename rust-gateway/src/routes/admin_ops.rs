//! The administrator's operations routes (router.php after `adminRequire()`), each with the router steps before it
//! (`core::admin_guard::prelude`): servers and abuse reports, RaaS spend/payments/prices, Dokploy, search, MRN and mini
//! networks, the DGII list, notifications, the Consigna, the inbox upload, the CCS terminal and the signed intake.
//!
//! Answered here: the admin gate (403), every answer PHP gives before it touches a store Rust does not reach
//! (method, same-origin, body and field validation), and the reads whose data lives in files Rust reads as PHP does:
//! - `GET /api/admin/ccs` (the published IPv6 pages index);
//! - `GET /api/admin/notify` (destinations and log, file storage);
//! - `GET /api/admin/nodes` and `GET /api/admin/node-reports` while there is no server / no report (file storage).
//!
//! Everything else goes to PHP (`Step::Php`) before any side effect: the shared database (PostgreSQL KV), Supabase's
//! account list, the minired runtime, Dokploy, FileCodeBox, Apprise, the search models and LLM, the passkey proof of
//! `adminRequireAction` when dual entry is armed, the audit chain, the CCS Python terminal, and the stores behind them.
//! `/api/admin/market` and `/api/hashcod-market` belong to the Market window and are not ported.

use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};

use super::{Fut, Route};
use crate::core::admin_guard::{self, admin_json};
use crate::core::{auth, env, gates, phpjson, router_steps, Ctx, Reply, Step};
use crate::{admin_prelude, step, State};

const MB: usize = 1024 * 1024;

pub fn route_for(path: &str) -> Option<Route> {
    let max_body = match path {
        "/api/admin/nodes" | "/api/admin/node" | "/api/admin/node-reports" | "/api/admin/node-report" => 65_536,
        "/api/admin/raas-spend" | "/api/admin/raas-payment" | "/api/admin/raas-prices" => 65_536,
        "/api/admin/dokploy" | "/api/admin/search" | "/api/admin/search-answer" | "/api/admin/minired" | "/api/admin/ccs" => 65_536,
        "/api/admin/intake" | "/api/admin/intake/open" | "/api/admin/intake/file" | "/api/admin/intake/key" | "/api/admin/intake/delete" => 65_536,
        "/api/admin/mrn" => 17 * MB + 1,
        "/api/admin/dgii-listado" | "/api/admin/inbox-send" => DGII_MAX + 1,
        "/api/admin/notify" => 3 * MB + 1,
        "/api/admin/consigna" => CONSIGNA_MAX + 1,
        _ => return None,
    };
    Some(Route { handler: handle, max_body })
}

/// The handler runs router.php's steps itself (`admin_guard::prelude`): see `routes::self_prelude`.
pub fn self_prelude(path: &str) -> bool {
    route_for(path).is_some()
}

/// `(int)ceil(4194304 * 4 / 3) + 65536`: the DGII list and the inbox (4 MB chunks in base64).
const DGII_MAX: usize = 5_592_406 + 65_536;
/// `(int)ceil(CONSIGNA_CHUNK * 4 / 3) + CONSIGNA_TEXT_MAX + 65536`.
const CONSIGNA_MAX: usize = 5_592_406 + 200 * 1024 + 65_536;

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        let head = ctx.method == hyper::Method::HEAD;
        let out = serve(state, ctx).await;
        router_steps::head_without_body(head, out)
    })
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    admin_prelude!(state, ctx);
    let path = ctx.path.clone();
    match path.as_str() {
        "/api/admin/ccs" => ccs(ctx),
        p if p.starts_with("/api/admin/intake") => intake(ctx, p),
        "/api/admin/dokploy" => dokploy(ctx),
        "/api/admin/search" => search(ctx),
        "/api/admin/search-answer" => search_answer(ctx),
        "/api/admin/raas-spend" => raas_spend(ctx),
        "/api/admin/raas-payment" => raas_payment(ctx),
        "/api/admin/raas-prices" => raas_prices(ctx),
        "/api/admin/mrn" => mrn(ctx),
        "/api/admin/minired" => minired(ctx),
        "/api/admin/dgii-listado" => dgii(ctx),
        "/api/admin/notify" => notify(ctx),
        "/api/admin/consigna" => consigna(ctx),
        "/api/admin/inbox-send" => inbox_send(ctx),
        _ => nodes(ctx, &path),
    }
}

/* ------------------------------------------------------------------ helpers ------------------------------------------------------------------ */

fn method(ctx: &Ctx) -> &str {
    ctx.method.as_str()
}

/// `http_response_code($status); echo json_encode($body, $flags);` on top of the headers sent so far.
fn echo(ctx: &mut Ctx, status: u16, body: &Value, flags: phpjson::Flags) -> Step<Reply> {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.body = phpjson::encode(body, flags);
    Step::Halt(r)
}

fn json_headers(ctx: &mut Ctx) {
    ctx.out.header("Content-Type", "application/json; charset=utf-8");
    ctx.out.header("Cache-Control", "no-store, private");
}

fn halt_admin(ctx: &mut Ctx, status: u16, body: Value) -> Step<Reply> {
    Step::Halt(admin_json(ctx, status, &body))
}

fn fail(error: &str) -> Value {
    json!({"ok": false, "error": error})
}

/// `$raw = file_get_contents('php://input', false, null, 0, $max + 1); $in = strlen($raw) <= $max ? json_decode($raw, true) : null;`
/// then `is_array($in)`: `Go(None)` where PHP has no array.
fn body_array(ctx: &Ctx, max: usize) -> Step<Option<Value>> {
    if ctx.body.len() > max {
        return Step::Go(None);
    }
    match phpjson::decode(&ctx.body) {
        Ok(Some(v)) if phpjson::is_array(&v) => Step::Go(Some(v)),
        Ok(_) => Step::Go(None),
        Err(_) => Step::Php,
    }
}

/// `(string)($in[$key] ?? '')`.
fn field_str(input: &Value, key: &str) -> Step<String> {
    match phpjson::strval(phpjson::get(input, key)) {
        Ok(s) => Step::Go(s),
        Err(_) => Step::Php,
    }
}

/// `!mldsaOriginAllowed() || strcasecmp($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '', 'XMLHttpRequest') !== 0`.
fn not_xhr_same_origin(ctx: &Ctx) -> bool {
    !auth::origin_allowed(ctx) || !router_steps::server_var(ctx, "HTTP_X_REQUESTED_WITH").unwrap_or_default().eq_ignore_ascii_case("XMLHttpRequest")
}

/// `$_SERVER['HTTP_SEC_FETCH_SITE'] ?? ''`.
fn fetch_site(ctx: &Ctx) -> String {
    router_steps::server_var(ctx, "HTTP_SEC_FETCH_SITE").unwrap_or_default()
}

/// `/^[a-f0-9]{16}$/` (no D modifier): a final "\n" would also match, and then reach a store: `Php`.
fn hex16(id: &str) -> Step<bool> {
    let ok = |s: &str| s.len() == 16 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
    if id.ends_with('\n') && ok(&id[..id.len() - 1]) {
        return Step::Php;
    }
    Step::Go(ok(id))
}

/// `/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/D`.
fn uuid_lower(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, c)| if [8, 13, 18, 23].contains(&i) { *c == b'-' } else { c.is_ascii_digit() || (b'a'..=b'f').contains(c) })
}

/* ------------------------------------------------------------------ CCS ------------------------------------------------------------------ */

/// `ccsAdminApi()` (ccs-ipv6-lib.php).
fn ccs(ctx: &mut Ctx) -> Step<Reply> {
    match method(ctx) {
        "GET" => {
            let base = ccs_public_base(ctx);
            let rows = step!(ccs_public_rows(ctx, &base));
            halt_admin(ctx, 200, json!({"ok": true, "base": base, "servers": rows}))
        }
        "POST" => {
            let input = step!(body_array(ctx, 4096));
            if !input.as_ref().is_some_and(|i| phpjson::get(i, "command").is_some_and(Value::is_string)) {
                return halt_admin(ctx, 400, fail("Envía {\"command\":\"…\"} de hasta 4 KB."));
            }
            Step::Php // the rate limit and the CCS terminal (a Python process)
        }
        _ => halt_admin(ctx, 405, fail("Método no permitido.")),
    }
}

/// `ccsRoot()`: `Php` where PHP would throw.
fn ccs_root(ctx: &Ctx) -> Step<PathBuf> {
    let env = std::env::var("CCS_IPV6_ROOT").ok();
    let dir = match env {
        Some(e) if e.starts_with('/') && !e.contains("..") => PathBuf::from(e),
        _ => ctx.env.app_dir.join("data_storage/ccs-ipv6"),
    };
    if !dir.is_dir() {
        gates::mkdir_0700(&dir);
        if !dir.is_dir() {
            return Step::Php;
        }
    }
    Step::Go(dir)
}

/// `ccsPublicBase()`.
fn ccs_public_base(ctx: &Ctx) -> String {
    let mut host = router_steps::server_var(ctx, "HTTP_HOST").unwrap_or_else(|| "hashcodcodespace.dev".into()).to_ascii_lowercase();
    // preg_replace('/:\d+$/', '', $host)
    if let Some(i) = host.rfind(':') {
        let tail = &host[i + 1..];
        let digits = tail.strip_suffix('\n').unwrap_or(tail);
        if !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()) {
            host.truncate(i);
        }
    }
    let body = host.strip_suffix('\n').unwrap_or(&host);
    if body.is_empty() || !body.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'-') {
        host = "hashcodcodespace.dev".into();
    }
    let https = router_steps::server_var(ctx, "HTTP_X_FORWARDED_PROTO").as_deref() == Some("https")
        || host == "hashcodcodespace.dev"
        || host == "www.hashcodcodespace.dev";
    format!("{}://{host}/ipv6", if https { "https" } else { "http" })
}

/// `ccsNormalizeIpv6()`: `Err` for the IPv4-embedded spellings, which glibc and Rust print differently.
fn ccs_normalize_ipv6(addr: &str) -> Result<Option<String>, ()> {
    let a = router_steps::php_trim(addr).to_ascii_lowercase();
    if a.contains('.') {
        return Err(());
    }
    if a.is_empty() || !a.bytes().all(|b| b.is_ascii_hexdigit() || b == b':') {
        return Ok(None);
    }
    let Ok(ip) = a.parse::<std::net::Ipv6Addr>() else { return Ok(None) };
    let s = ip.segments();
    // glibc's inet_ntop prints ::a.b.c.d when exactly the first six groups are zero
    if s[..6].iter().all(|x| *x == 0) && s[6] != 0 {
        return Err(());
    }
    Ok(Some(ip.to_string()))
}

/// `substr((string)($row[$key] ?? ''), 0, $n)`, `Php` for a float or a cut inside a UTF-8 sequence (json_encode fails).
fn ccs_substr(row: &Value, key: &str, n: usize) -> Step<String> {
    let s = step!(field_str(row, key));
    let bytes = &s.as_bytes()[..s.len().min(n)];
    match std::str::from_utf8(bytes) {
        Ok(t) => Step::Go(t.to_string()),
        Err(_) => Step::Php,
    }
}

/// `ccsPublicRows()`.
fn ccs_public_rows(ctx: &Ctx, base: &str) -> Step<Vec<Value>> {
    let root = step!(ccs_root(ctx));
    let file = root.join("pages/index.json");
    let mut rows = Vec::new();
    if !file.is_file() {
        return Step::Go(rows);
    }
    let raw = std::fs::read(&file).unwrap_or_default();
    let data = match phpjson::decode(&raw) {
        Ok(Some(v)) if phpjson::is_array(&v) => v,
        Ok(_) => return Step::Go(rows),
        Err(_) => return Step::Php,
    };
    for row in phpjson::values(&data) {
        let (Some(Value::String(ipv6)), Some(Value::String(_))) = (phpjson::get(row, "ipv6"), phpjson::get(row, "dir")) else { continue };
        if !phpjson::is_array(row) {
            continue;
        }
        match ccs_normalize_ipv6(ipv6) {
            Err(()) => return Step::Php,
            Ok(None) => continue,
            Ok(Some(_)) => {}
        }
        rows.push(json!({
            "ipv6": ipv6, "path": format!("/ipv6/{ipv6}"), "url": format!("{base}/{ipv6}"),
            "hash": step!(ccs_substr(row, "hash", 40)), "repo": step!(ccs_substr(row, "repo", 120)), "subject": step!(ccs_substr(row, "subject", 180)),
        }));
    }
    Step::Go(rows)
}

/* ------------------------------------------------------------------ intake ------------------------------------------------------------------ */

/// `intakeReply($body, $status)` (signed-intake-api.php).
fn intake_reply(ctx: &mut Ctx, status: u16, body: Value) -> Step<Reply> {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store");
    r.header("X-Content-Type-Options", "nosniff");
    r.body = phpjson::encode(&body, phpjson::UNICODE_SLASHES);
    Step::Halt(r)
}

/// `intakeServeAdmin($uri)`.
fn intake(ctx: &mut Ctx, uri: &str) -> Step<Reply> {
    let m = method(ctx).to_string();
    match (uri, m.as_str()) {
        ("/api/admin/intake", "GET") | ("/api/admin/intake/open", "GET") | ("/api/admin/intake/file", "GET") => Step::Php,
        ("/api/admin/intake/key", "POST") => {
            // file_get_contents(..., 0, 8192) truncates a longer body; json_decode then sees the cut text
            if ctx.body.len() > 8192 {
                return Step::Php;
            }
            let input = match phpjson::decode(&ctx.body) {
                Ok(v) => v.filter(phpjson::is_array),
                Err(_) => return Step::Php,
            };
            let pk = match &input {
                Some(i) => step!(field_str(i, "publicKey")),
                None => String::new(),
            };
            match intake_b64_len(&pk, 1568) {
                Some(false) => intake_reply(ctx, 400, fail("La llave pública no es ML-KEM-1024.")),
                _ => Step::Php, // a valid key (adminRequireAction, intakeSetAdminKey), or a spelling PHP's decoder may read otherwise
            }
        }
        ("/api/admin/intake/delete", "POST") => {
            if ctx.body.len() > 4096 {
                return Step::Php;
            }
            let input = match phpjson::decode(&ctx.body) {
                Ok(v) => v.filter(phpjson::is_array),
                Err(_) => return Step::Php,
            };
            let id = match &input {
                Some(i) => step!(field_str(i, "id")),
                None => String::new(),
            };
            // intakeValidId: /^D5-[A-Z2-7]{12}$/D
            let valid = id.len() == 15 && id.starts_with("D5-") && id[3..].bytes().all(|b| b.is_ascii_uppercase() || (b'2'..=b'7').contains(&b));
            if !valid {
                return intake_reply(ctx, 400, fail("Envío no válido."));
            }
            Step::Php
        }
        _ => intake_reply(ctx, 404, fail("Ruta no encontrada.")),
    }
}

/// `intakeB64($v, $len) !== null`: `Some(valid)`, or `None` where PHP's strict base64 decoder might read it otherwise.
fn intake_b64_len(v: &str, len: usize) -> Option<bool> {
    use base64::Engine;
    if v.is_empty() {
        return Some(false);
    }
    if !v.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/' || b == b'=') {
        return None; // whitespace and other bytes: PHP's strict mode skips some of them
    }
    match base64::engine::general_purpose::STANDARD.decode(v) {
        Ok(raw) => Some(raw.len() == len),
        Err(_) => None,
    }
}

/* ------------------------------------------------------------------ Dokploy ------------------------------------------------------------------ */

/// `dokployApi()` (admin-dokploy-lib.php).
fn dokploy(ctx: &mut Ctx) -> Step<Reply> {
    json_headers(ctx);
    const FLAGS: phpjson::Flags = phpjson::UNICODE_SLASHES;
    match method(ctx) {
        "GET" => return Step::Php, // dokployOverview(): Dokploy's API, the account list, the database
        "POST" => {}
        _ => return echo(ctx, 405, &fail("Método no permitido."), FLAGS),
    }
    let input = step!(body_array(ctx, 8192));
    let Some(input) = input.filter(|i| phpjson::get(i, "op").is_some_and(Value::is_string)) else {
        return echo(ctx, 400, &fail("Solicitud no válida."), FLAGS);
    };
    let op = phpjson::get(&input, "op").and_then(Value::as_str).unwrap_or_default().to_string();
    if op == "delete" {
        step!(admin_guard::require_action(ctx));
    }
    let url = php_trim_end_slash(&std::env::var("DOKPLOY_URL").unwrap_or_default());
    let url_ok = dokploy_url_ok(&url);
    let configured = url_ok && !router_steps::php_trim(&std::env::var("DOKPLOY_API_KEY").unwrap_or_default()).is_empty();
    let dni_ok = |i: &Value| phpjson::get(i, "dni").and_then(Value::as_str).is_some_and(|d| d.len() == 11 && d.bytes().all(|b| b.is_ascii_digit()));
    let out: (u16, &str) = match op.as_str() {
        "project" | "create" => {
            if !configured {
                (503, "Dokploy no está configurado en este servidor.")
            } else if !dni_ok(&input) {
                (400, "La cuenta no es válida.")
            } else {
                return Step::Php;
            }
        }
        "deploy" | "redeploy" | "stop" | "start" | "delete" => {
            let app_ok = phpjson::get(&input, "applicationId")
                .and_then(Value::as_str)
                .is_some_and(|a| (6..=64).contains(&a.len()) && a.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'));
            if !configured {
                (503, "Dokploy no está configurado en este servidor.")
            } else if !dni_ok(&input) || !app_ok {
                (400, "Solicitud no válida.")
            } else {
                return Step::Php;
            }
        }
        _ => (400, "Acción no válida."),
    };
    echo(ctx, out.0, &fail(out.1), FLAGS)
}

/// `rtrim(trim($url), '/')`.
fn php_trim_end_slash(s: &str) -> String {
    router_steps::php_trim(s).trim_end_matches('/').to_string()
}

/// `preg_match('#^https://[a-z0-9.-]+(:\d{1,5})?$#i', $url)` (a final "\n" cannot survive the trim before it).
fn dokploy_url_ok(url: &str) -> bool {
    let Some(rest) = url.get(..8).filter(|p| p.eq_ignore_ascii_case("https://")).map(|_| &url[8..]) else { return false };
    let (host, port) = match rest.rfind(':') {
        Some(i) => (&rest[..i], Some(&rest[i + 1..])),
        None => (rest, None),
    };
    !host.is_empty()
        && host.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')
        && port.map_or(true, |p| (1..=5).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_digit()))
}

/* ------------------------------------------------------------------ search ------------------------------------------------------------------ */

/// `adminSearchApi()` (admin-search-lib.php).
fn search(ctx: &mut Ctx) -> Step<Reply> {
    json_headers(ctx);
    if method(ctx) != "POST" {
        return echo(ctx, 405, &fail("Método no permitido."), phpjson::DEFAULT);
    }
    let input = step!(body_array(ctx, 4096));
    // !is_string($in['q'] ?? '')
    let ok = input.as_ref().is_some_and(|i| phpjson::get(i, "q").map_or(true, Value::is_string));
    if !ok {
        return echo(ctx, 400, &fail("Solicitud no válida."), phpjson::UNICODE);
    }
    Step::Php // the retrieval (BM25, embeddings, reranker, relation graph)
}

/// `adminSearchAnswerApi()` (admin-search-answer-lib.php).
fn search_answer(ctx: &mut Ctx) -> Step<Reply> {
    json_headers(ctx);
    if method(ctx) != "POST" {
        return echo(ctx, 405, &fail("Método no permitido."), phpjson::UNICODE_SLASHES);
    }
    if step!(body_array(ctx, 4096)).is_none() {
        return echo(ctx, 400, &fail("Solicitud no válida."), phpjson::UNICODE_SLASHES);
    }
    Step::Php // the answer jobs' database and the language model
}

/* ------------------------------------------------------------------ RaaS ------------------------------------------------------------------ */

/// `adminRaasSpendApi()`.
fn raas_spend(ctx: &mut Ctx) -> Step<Reply> {
    json_headers(ctx);
    if method(ctx) != "GET" {
        return echo(ctx, 405, &fail("Método no permitido"), phpjson::DEFAULT);
    }
    Step::Php // adminAccountsList(): Supabase
}

/// `!mldsaOriginAllowed() || ($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '') === 'cross-site'`.
fn raas_origin_refused(ctx: &Ctx) -> bool {
    !auth::origin_allowed(ctx) || fetch_site(ctx) == "cross-site"
}

/// `adminRaasPaymentApi()`.
fn raas_payment(ctx: &mut Ctx) -> Step<Reply> {
    json_headers(ctx);
    const F: phpjson::Flags = phpjson::UNICODE_SLASHES;
    if method(ctx) != "POST" {
        return echo(ctx, 405, &fail("Método no permitido"), F);
    }
    if raas_origin_refused(ctx) {
        return echo(ctx, 403, &fail("Same-origin request required."), F);
    }
    let Some(input) = step!(body_array(ctx, 4096)) else { return echo(ctx, 400, &fail("Solicitud no válida."), F) };
    let id = step!(field_str(&input, "id")).to_ascii_lowercase();
    if !uuid_lower(&id) {
        return echo(ctx, 400, &fail("Cuenta no válida."), F);
    }
    Step::Php // adminRequireAction, adminAccountsLoad (Supabase), the payment store
}

/// `adminRaasPricesApi()`.
fn raas_prices(ctx: &mut Ctx) -> Step<Reply> {
    json_headers(ctx);
    const F: phpjson::Flags = phpjson::UNICODE_SLASHES;
    match method(ctx) {
        "GET" => return Step::Php, // raasPriceAdminView(): the price store
        "POST" => {}
        _ => return echo(ctx, 405, &fail("Método no permitido"), F),
    }
    if raas_origin_refused(ctx) {
        return echo(ctx, 403, &fail("Same-origin request required."), F);
    }
    let input = step!(body_array(ctx, 1024));
    let valid = input.as_ref().filter(|i| {
        phpjson::get(i, "key").is_some_and(Value::is_string)
            && i.as_object().is_some_and(|o| o.contains_key("usd"))
            && matches!(i.get("usd"), Some(Value::Null) | Some(Value::Number(_)))
    });
    let Some(input) = valid else { return echo(ctx, 400, &fail("Solicitud no válida."), F) };
    let key = phpjson::get(input, "key").and_then(Value::as_str).unwrap_or_default();
    if !crate::core::raas::DEFAULT_CATALOG.iter().any(|(k, _, _)| *k == key) {
        return echo(ctx, 404, &fail("Esa herramienta no existe."), F);
    }
    Step::Php // adminRequireAction, raasSetPrice, the audit chain
}

/* ------------------------------------------------------------------ MRN, mini networks ------------------------------------------------------------------ */

/// router.php's `/api/admin/mrn`.
fn mrn(ctx: &mut Ctx) -> Step<Reply> {
    json_headers(ctx);
    match method(ctx) {
        "GET" => return Step::Php, // the minired runtime and the vault
        "POST" => {}
        _ => return halt_admin(ctx, 405, fail("Método no permitido.")),
    }
    if not_xhr_same_origin(ctx) {
        return halt_admin(ctx, 403, fail("Same-origin request required."));
    }
    let Some(input) = step!(body_array(ctx, 17 * MB)) else { return halt_admin(ctx, 400, fail("Solicitud no válida.")) };
    let action = step!(field_str(&input, "action"));
    let id = step!(field_str(&input, "id"));
    match action.as_str() {
        "build" | "store" | "rag-add" | "rag-propose" => Step::Php,
        "envelope" | "delete" | "assign" => {
            if step!(hex16(&id)) { Step::Php } else { halt_admin(ctx, 404, fail("MRN no encontrada.")) }
        }
        "rag-delete" => {
            if step!(hex16(&id)) { Step::Php } else { halt_admin(ctx, 404, fail("Documento no encontrado.")) }
        }
        _ => halt_admin(ctx, 400, fail("Acción no válida.")),
    }
}

/// router.php's `/api/admin/minired`.
fn minired(ctx: &mut Ctx) -> Step<Reply> {
    json_headers(ctx);
    match method(ctx) {
        "GET" => {
            if ctx.query.contains('[') || ctx.query.contains("%5B") || ctx.query.contains("%5b") {
                return Step::Php; // array parameters
            }
            return match ctx.get("id") {
                Some(id) if !uuid_lower(&id) => halt_admin(ctx, 400, fail("MRN no válida.")),
                _ => Step::Php, // the minired runtime and the account list
            };
        }
        "POST" => {}
        _ => return halt_admin(ctx, 405, fail("Método no permitido.")),
    }
    let site = fetch_site(ctx).to_ascii_lowercase();
    if !auth::origin_allowed(ctx) || site == "same-site" || site == "cross-site" {
        return halt_admin(ctx, 403, fail("Same-origin request required."));
    }
    let input = step!(body_array(ctx, 8192));
    let valid = match &input {
        Some(i) => {
            let id = step!(field_str(i, "id"));
            phpjson::get(i, "action").and_then(Value::as_str) == Some("assign")
                && uuid_lower(&id)
                && phpjson::get(i, "owner").is_some_and(Value::is_string)
                && phpjson::get(i, "email").is_some_and(Value::is_string)
        }
        None => false,
    };
    if !valid {
        return halt_admin(ctx, 400, fail("Solicitud no válida."));
    }
    Step::Php // adminRequireAction, adminAccountsLoad (Supabase), the minired runtime
}

/* ------------------------------------------------------------------ DGII, Consigna, inbox ------------------------------------------------------------------ */

/// router.php's `/api/admin/dgii-listado`.
fn dgii(ctx: &mut Ctx) -> Step<Reply> {
    json_headers(ctx);
    if method(ctx) != "POST" {
        return echo(ctx, 405, &fail("Método no permitido"), phpjson::DEFAULT);
    }
    if not_xhr_same_origin(ctx) {
        return halt_admin(ctx, 403, fail("Same-origin request required."));
    }
    if step!(body_array(ctx, DGII_MAX)).is_none() {
        return halt_admin(ctx, 400, fail("Solicitud no válida."));
    }
    Step::Php // dgiiRegApi(): the upload directory and the shared database
}

/// router.php's `/api/admin/consigna`.
fn consigna(ctx: &mut Ctx) -> Step<Reply> {
    json_headers(ctx);
    match method(ctx) {
        "GET" => return Step::Php, // consignaUp(): FileCodeBox
        "POST" => {}
        _ => return halt_admin(ctx, 405, fail("Método no permitido")),
    }
    if not_xhr_same_origin(ctx) {
        return halt_admin(ctx, 403, fail("Same-origin request required."));
    }
    let Some(input) = step!(body_array(ctx, CONSIGNA_MAX)) else { return halt_admin(ctx, 400, fail("Solicitud no válida.")) };
    match step!(field_str(&input, "action")).as_str() {
        "begin" | "chunk" | "finish" | "text" => Step::Php,
        _ => halt_admin(ctx, 400, fail("Acción no válida.")),
    }
}

/// router.php's `/api/admin/inbox-send`.
fn inbox_send(ctx: &mut Ctx) -> Step<Reply> {
    json_headers(ctx);
    if method(ctx) != "POST" {
        return echo(ctx, 405, &fail("Método no permitido"), phpjson::DEFAULT);
    }
    if not_xhr_same_origin(ctx) {
        return halt_admin(ctx, 403, fail("Same-origin request required."));
    }
    let Some(input) = step!(body_array(ctx, DGII_MAX)) else { return halt_admin(ctx, 400, fail("Solicitud no válida.")) };
    match step!(field_str(&input, "action")).as_str() {
        "begin" => {
            if !phpjson::get(&input, "item").is_some_and(phpjson::is_array) {
                return halt_admin(ctx, 400, fail("Solicitud no válida."));
            }
            Step::Php // adminAccountsLoad (Supabase)
        }
        "chunk" | "finish" => Step::Php,
        _ => halt_admin(ctx, 400, fail("Acción no válida.")),
    }
}

/* ------------------------------------------------------------------ notify ------------------------------------------------------------------ */

const NOTIFY_EVENTS: &[(&str, &str)] = &[
    ("consigna.qr", "QR de la Consigna (cuando lo envías)"),
    ("psot.issued", "Constancia PSOT emitida"),
    ("backup.failed", "Falló una copia de seguridad (Consigna u OpencriptG)"),
    ("consigna.down", "La Consigna (FileCodeBox) no responde"),
    ("restore.done", "Se restauraron datos al arrancar"),
];

const NOTIFY_SERVICE: &[(&str, &str)] = &[
    ("tgram", "Telegram"), ("discord", "Discord"), ("slack", "Slack"), ("msteams", "Microsoft Teams"), ("pover", "Pushover"),
    ("pbul", "Pushbullet"), ("twilio", "SMS (Twilio)"), ("whatsapp", "WhatsApp"), ("jsons", "Webhook JSON"), ("xmls", "Webhook XML"),
    ("forms", "Webhook (formulario)"), ("ntfys", "ntfy"), ("gotifys", "Gotify"), ("matrixs", "Matrix"), ("mmosts", "Mattermost"),
    ("rockets", "Rocket.Chat"), ("signals", "Signal"), ("mailtos", "Correo (TLS)"),
];

fn pairs(list: &[(&str, &str)]) -> Value {
    Value::Object(list.iter().map(|(k, v)| (k.to_string(), Value::String(v.to_string()))).collect())
}

/// router.php's `/api/admin/notify`.
fn notify(ctx: &mut Ctx) -> Step<Reply> {
    json_headers(ctx);
    match method(ctx) {
        "GET" => {
            let body = step!(notify_overview(ctx));
            return echo(ctx, 200, &body, phpjson::UNICODE_SLASHES);
        }
        "POST" => {}
        _ => return halt_admin(ctx, 405, fail("Método no permitido")),
    }
    if not_xhr_same_origin(ctx) {
        return halt_admin(ctx, 403, fail("Same-origin request required."));
    }
    let Some(input) = step!(body_array(ctx, 3 * MB)) else { return halt_admin(ctx, 400, fail("Solicitud no válida.")) };
    match step!(field_str(&input, "action")).as_str() {
        "add" | "events" | "delete" | "test" | "send-qr" => Step::Php, // the destination store, Apprise, the Consigna
        _ => halt_admin(ctx, 400, fail("Acción no válida.")),
    }
}

/// `notifyLoad($key)` with file storage (`Php` with the shared database).
fn notify_load(ctx: &Ctx, key: &str) -> Step<Value> {
    if env::shared_kv_enabled() {
        return Step::Php;
    }
    let file = ctx.env.app_dir.join(format!("data_storage/notify/{key}.json"));
    let Ok(raw) = std::fs::read(&file) else { return Step::Go(Value::Array(vec![])) };
    if raw.is_empty() || raw == b"0" {
        return Step::Go(Value::Array(vec![]));
    }
    match phpjson::decode(&raw) {
        Ok(Some(v)) if phpjson::is_array(&v) => Step::Go(v),
        Ok(_) => Step::Go(Value::Array(vec![])),
        Err(_) => Step::Php,
    }
}

/// `is_executable(notifyPython())`.
fn notify_available() -> bool {
    let p = std::env::var("HASHCOD_APPRISE_PYTHON").unwrap_or_default();
    let p = router_steps::php_trim(&p);
    let path = if p.is_empty() { "/opt/l8-apprise-py/bin/python" } else { p };
    let Ok(c) = std::ffi::CString::new(path) else { return false };
    Path::new(path).is_file() && unsafe { libc::access(c.as_ptr(), libc::X_OK) } == 0
}

/// `notifyPublic($d)`: `Php` where PHP would warn about a missing key or fail on a value's type.
fn notify_public(d: &Value) -> Step<Value> {
    let Some(o) = d.as_object() else { return Step::Php };
    let req = |k: &str| o.get(k).filter(|v| !v.is_null()).cloned();
    let (Some(id), Some(name), Some(scheme), Some(fp)) = (req("id"), req("name"), req("scheme"), req("fingerprint")) else { return Step::Php };
    let Value::String(sch) = &scheme else { return Step::Php };
    let service = NOTIFY_SERVICE.iter().find(|(k, _)| k == sch).map(|(_, v)| Value::String(v.to_string())).unwrap_or_else(|| scheme.clone());
    let events = match o.get("events") {
        None | Some(Value::Null) => Value::Array(vec![]),
        Some(v) if phpjson::is_array(v) => Value::Array(phpjson::values(v).into_iter().cloned().collect()),
        Some(_) => return Step::Php,
    };
    let or = |k: &str, dflt: Value| req(k).unwrap_or(dflt);
    let mut m = Map::new();
    m.insert("id".into(), id);
    m.insert("name".into(), name);
    m.insert("service".into(), service);
    m.insert("scheme".into(), scheme);
    m.insert("fingerprint".into(), fp);
    m.insert("events".into(), events);
    m.insert("created".into(), or("created", json!("")));
    m.insert("lastAt".into(), or("lastAt", json!("")));
    m.insert("lastOk".into(), or("lastOk", Value::Null));
    m.insert("lastError".into(), or("lastError", json!("")));
    Step::Go(Value::Object(m))
}

/// The GET answer of `/api/admin/notify`.
fn notify_overview(ctx: &Ctx) -> Step<Value> {
    let available = notify_available();
    let dests = step!(notify_load(ctx, "destinations"));
    let mut public = Vec::new();
    for d in phpjson::values(&dests) {
        if phpjson::is_array(d) {
            public.push(step!(notify_public(d)));
        }
    }
    // array_slice(array_reverse(notifyLoad('log')), 0, 50): string keys would survive both; only lists are reproduced
    let log = step!(notify_load(ctx, "log"));
    let list: Vec<Value> = match &log {
        Value::Array(a) => a.clone(),
        Value::Object(o) if o.is_empty() => vec![],
        _ => return Step::Php,
    };
    let log: Vec<Value> = list.into_iter().rev().take(50).collect();
    Step::Go(json!({
        "ok": true, "available": available, "destinations": public, "events": pairs(NOTIFY_EVENTS), "services": pairs(NOTIFY_SERVICE), "log": log,
    }))
}

/* ------------------------------------------------------------------ servers ------------------------------------------------------------------ */

const REPORT_REASONS: &[(&str, &str)] = &[
    ("phishing", "Suplantación o robo de datos"), ("malware", "Virus o software malicioso"), ("scam", "Estafa o fraude"),
    ("illegal", "Contenido ilegal"), ("copyright", "Derechos de autor"), ("spam", "Spam"), ("other", "Otro motivo"),
];

/// router.php's servers block (hashcod-nodes-lib.php).
fn nodes(ctx: &mut Ctx, uri: &str) -> Step<Reply> {
    json_headers(ctx);
    let m = method(ctx).to_string();
    let out: Value = match (uri, m.as_str()) {
        ("/api/admin/nodes", "GET") => step!(nodes_admin_list(ctx)),
        ("/api/admin/node-reports", "GET") => step!(nodes_admin_reports(ctx)),
        ("/api/admin/node-report", "POST") => match step!(body_array(ctx, 4096)) {
            Some(input) => step!(node_report_action(ctx, &input)),
            None => json!({"ok": false, "status": 400, "error": "Solicitud no válida."}),
        },
        ("/api/admin/node", "POST") => match step!(body_array(ctx, 4096)) {
            Some(input) => step!(node_action(&input)),
            None => json!({"ok": false, "status": 400, "error": "Solicitud no válida."}),
        },
        _ => json!({"ok": false, "status": 405, "error": "Método no permitido"}),
    };
    let mut out = out;
    let status = out.get("status").and_then(Value::as_u64).unwrap_or(200) as u16;
    if let Some(o) = out.as_object_mut() {
        o.shift_remove("status");
    }
    echo(ctx, status, &out, phpjson::UNICODE_SLASHES)
}

/// `hnodesDir()`, file storage only (`Php` with the shared database).
fn nodes_dir(ctx: &Ctx) -> Step<PathBuf> {
    if env::shared_kv_enabled() {
        return Step::Php;
    }
    let dir = ctx.env.app_dir.join("data_storage/nodes");
    gates::mkdir_0700(&dir);
    Step::Go(dir)
}

/// `hnodesGet($key)` on a file: `Php` where PHP would delete an expired record.
fn nodes_get_file(file: &Path) -> Step<Option<Value>> {
    if !file.is_file() {
        return Step::Go(None);
    }
    let raw = std::fs::read(file).unwrap_or_default();
    let mut d = match phpjson::decode(&raw) {
        Ok(Some(v)) if phpjson::is_array(&v) => v,
        Ok(_) => return Step::Go(None),
        Err(_) => return Step::Php,
    };
    if let Some(exp) = phpjson::get(&d, "__exp") {
        if phpjson::empty(Some(exp)) {
            // falsy: kept, and the key removed
        } else {
            let Some(e) = exp.as_i64() else { return Step::Php };
            if e <= auth::now() {
                return Step::Php; // @unlink($f)
            }
        }
    }
    if let Some(o) = d.as_object_mut() {
        o.shift_remove("__exp");
    }
    Step::Go(Some(d))
}

/// `hnodesKeys($prefix)` then `hnodesGet` of each, in key order.
fn nodes_scan(dir: &Path, prefix: &str) -> Step<Vec<Value>> {
    let file_prefix = prefix.replace(':', "__");
    let mut keys: Vec<String> = Vec::new();
    if let Ok(entries) = std::fs::read_dir(dir) {
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if let Some(stem) = name.strip_suffix(".json") {
                if name.starts_with(&file_prefix) && !name.starts_with('.') {
                    keys.push(stem.replace("__", ":"));
                }
            }
        }
    }
    keys.sort();
    let mut out = Vec::new();
    for k in keys {
        if let Some(v) = step!(nodes_get_file(&dir.join(format!("{}.json", k.replace(':', "__"))))) {
            out.push(v);
        }
    }
    Step::Go(out)
}

/// `hnodesEnvInt($name, $default, $min, $max)`.
fn nodes_env_int(ctx: &Ctx, name: &str, default: i64, min: i64, max: i64) -> Step<i64> {
    let raw = match ctx.env.secret(name) {
        Ok(v) => router_steps::php_trim(&v).to_string(),
        Err(_) => return Step::Php,
    };
    if raw.is_empty() || !raw.bytes().all(|b| b.is_ascii_digit()) {
        return Step::Go(default);
    }
    let n = raw.parse::<i64>().unwrap_or(i64::MAX);
    Step::Go(min.max(n.min(max)))
}

/// `hnodesPlanConfig(false)` and `hnodesPlanConfig(true)`.
fn nodes_plans(ctx: &Ctx) -> Step<(Value, Value)> {
    let pro_servers = step!(nodes_env_int(ctx, "HASHCOD_NODES_PRO_SERVERS", 5, 1, 1000));
    let pro_gb = step!(nodes_env_int(ctx, "HASHCOD_NODES_PRO_GB", 20, 1, 100_000));
    let free_servers = step!(nodes_env_int(ctx, "HASHCOD_NODES_FREE_SERVERS", 1, 0, 1000));
    let monthly = step!(nodes_env_int(ctx, "HASHCOD_NODES_MONTHLY_GB", 1, 1, 100_000));
    let free_gb = step!(nodes_env_int(ctx, "HASHCOD_NODES_FREE_GB", monthly, 1, 100_000));
    let free_public = step!(nodes_env_int(ctx, "HASHCOD_NODES_FREE_PUBLIC", 0, 0, 1)) == 1;
    Step::Go((
        json!({"pro": false, "servers": free_servers, "gb": free_gb, "public": free_public}),
        json!({"pro": true, "servers": pro_servers, "gb": pro_gb, "public": true}),
    ))
}

/// `hnodesAdminList()`, while there is no server (each server's plan reads the owner's Pro from Supabase: `Php`).
fn nodes_admin_list(ctx: &Ctx) -> Step<Value> {
    let dir = step!(nodes_dir(ctx));
    if !step!(nodes_scan(&dir, "node:")).is_empty() {
        return Step::Php;
    }
    let reports = step!(nodes_scan(&dir, "report:"));
    let open = reports.iter().filter(|r| phpjson::get(r, "status").and_then(Value::as_str) == Some("open")).count();
    let (free, pro) = step!(nodes_plans(ctx));
    let default_gb = free["gb"].clone();
    Step::Go(json!({
        "ok": true, "status": 200, "servers": [],
        "totals": {"all": 0, "online": 0, "suspended": 0, "overQuota": 0, "openReports": open},
        "defaultQuotaGb": default_gb, "plans": {"free": free, "pro": pro},
    }))
}

/// `hnodesAdminReports()`, while there is no report.
fn nodes_admin_reports(ctx: &Ctx) -> Step<Value> {
    let dir = step!(nodes_dir(ctx));
    step!(nodes_scan(&dir, "node:")); // read first, as PHP does (an expired record would be deleted)
    if !step!(nodes_scan(&dir, "report:")).is_empty() {
        return Step::Php;
    }
    Step::Go(json!({"ok": true, "status": 200, "reports": [], "reasons": pairs(REPORT_REASONS)}))
}

/// A pattern without the D modifier: the text, or the text and a final "\n" (`Php`: it would reach a store).
fn regex_no_d(s: &str, ok: impl Fn(&str) -> bool) -> Step<bool> {
    if let Some(body) = s.strip_suffix('\n') {
        if ok(body) {
            return Step::Php;
        }
    }
    Step::Go(ok(s))
}

/// `hnodesAdminReportAction($rid, $action, $note)`, up to the stored report.
fn node_report_action(ctx: &Ctx, input: &Value) -> Step<Value> {
    let rid = step!(field_str(input, "id"));
    let action = step!(field_str(input, "action"));
    step!(field_str(input, "note"));
    let rid_ok = step!(regex_no_d(&rid, |s| s.len() == 13 && s.starts_with('r') && s[1..].bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())));
    if !rid_ok || !["suspend", "dismiss", "restore"].contains(&action.as_str()) {
        return Step::Go(json!({"ok": false, "status": 400, "error": "Solicitud no válida."}));
    }
    let dir = step!(nodes_dir(ctx));
    match step!(nodes_get_file(&dir.join(format!("report__{rid}.json")))) {
        None => Step::Go(json!({"ok": false, "status": 404, "error": "Esa denuncia ya no existe."})),
        Some(_) => Step::Php, // the action (server suspension, project takedown, the report update)
    }
}

/// `hnodesAdminAction($id, $action, $reason, $in)`, up to the store.
fn node_action(input: &Value) -> Step<Value> {
    let id = step!(field_str(input, "id"));
    let action = step!(field_str(input, "action"));
    step!(field_str(input, "reason"));
    let id_ok = step!(regex_no_d(&id, |s| s.len() == 11 && s.starts_with('n') && s[1..].bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())));
    if !id_ok {
        return Step::Go(json!({"ok": false, "status": 400, "error": "Servidor no válido."}));
    }
    if action == "quota" {
        let gb = phpjson::get(input, "gb").cloned().unwrap_or(json!(0));
        let ok = gb.as_i64().is_some_and(|g| (0..=100_000).contains(&g)) && !gb.is_f64();
        if !ok {
            return Step::Go(json!({"ok": false, "status": 400, "error": "El límite debe estar entre 0 (el de siempre) y 100000 GB."}));
        }
        return Step::Php;
    }
    if action == "reset-usage" || ["suspend", "resume", "delete"].contains(&action.as_str()) {
        return Step::Php; // the store and Cloudflare
    }
    Step::Go(json!({"ok": false, "status": 400, "error": "Acción no válida."}))
}

#[cfg(test)]
#[path = "admin_ops_tests.rs"]
mod tests;
