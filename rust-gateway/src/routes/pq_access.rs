//! The entry proofs answered before the platform period: `/api/mldsa-access` (mldsa-access-api.php, the ML-DSA-87
//! challenge of the entry gate), `/api/code-access` (code-access-api.php + numeric-access-lib.php, the numeric series)
//! and `/api/crystalsin-access` (crystalsin-access.php, the Crystalsin key).
//!
//! router.php dispatches `/api/code-access` and `/api/crystalsin-access` right after the background controllers (before
//! `pqaRequirePermitForMutation`), and `/api/mldsa-access` right after it; none of them runs the web bootstrap
//! (`gates::router_prelude` stops at those points). The signed cookies are the platform's (`mldsaSeal`, `core::auth`).
//!
//! `/api/mldsa-access`: `mldsaAccessRequired()` is hard-coded to false (ML-DSA-87 is no longer an entry requirement), so
//! PHP answers every request with `{"ok":true,"required":false,"authorized":true}` before any check; so does this.
//!
//! Handed to PHP: a signing secret only PHP can read or would generate (`auth::access_secret`), a Host that is not
//! UTF-8, and JSON serde cannot read as PHP does — each before anything is counted or written.

use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use super::{Fut, Route};
use crate::core::{auth, phpjson, platform_access, router_steps, security, Ctx, Reply, Step};
use crate::seal::Secret;
use crate::{step, State};

pub fn route_for(path: &str) -> Option<Route> {
    match path {
        "/api/mldsa-access" => Some(Route { handler: mldsa_access, max_body: 12_000 }),
        "/api/code-access" => Some(Route { handler: code_access, max_body: 380_000 }),
        "/api/crystalsin-access" => Some(Route { handler: crystalsin_access, max_body: 32_768 }),
        _ => None,
    }
}

fn mldsa_access<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        let mut r = std::mem::take(&mut ctx.out);
        r.header("Content-Type", "application/json; charset=utf-8");
        r.header("Cache-Control", "no-store, max-age=0, must-revalidate");
        r.header("Pragma", "no-cache");
        r.status = 200;
        r.body = br#"{"ok":true,"required":false,"authorized":true}"#.to_vec();
        Step::Go(r)
    })
}

fn code_access<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move { serve_code(ctx) })
}

fn crystalsin_access<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve_crystalsin(state, ctx))
}

fn sha256_hex(b: &[u8]) -> String {
    Sha256::digest(b).iter().map(|x| format!("{x:02x}")).collect()
}

/// `mldsaUa()`.
fn ua(ctx: &Ctx) -> String {
    let raw = ctx.headers.get("user-agent").map(|v| v.as_bytes()).unwrap_or(b"");
    sha256_hex(raw)[..32].to_string()
}

/// `mldsaHost()` where it goes into or is compared with a signed cookie (`Php` when not UTF-8).
fn host(ctx: &Ctx) -> Step<String> {
    let raw = crate::core::env::php_trim_bytes(ctx.headers.get("host").map(|v| v.as_bytes()).unwrap_or(b"")).to_ascii_lowercase();
    match String::from_utf8(raw) {
        Ok(h) => Step::Go(h),
        Err(_) => Step::Php,
    }
}

fn php_str(v: Option<&Value>) -> String {
    platform_access::php_str(v)
}

fn json_body(ctx: &mut Ctx, status: u16, payload: &Value) -> Step<Reply> {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.body = phpjson::encode(payload, phpjson::UNICODE_SLASHES);
    Step::Go(r)
}

/* ------------------------------------------------------------ /api/code-access ------------------------------------------------------------ */

const SERIES_SHA256: &str = "a01e4963b84fe49738d8daf0ec1b0012c277ec8915e657f3a8b555dca3942519";
const SERIES_ROWS: usize = 9865;
const SERIES_COLUMNS: usize = 8;
const NUMERIC_COOKIE: &str = "l8_numeric_series_access_v1";

/// `numericAccessExpectedDigest()`.
fn expected_digest(ctx: &Ctx) -> Step<String> {
    let configured = step!(router_steps::secret_get(ctx, "L8_NUMERIC_SERIES_SHA256", ""));
    let configured = phpjson::trim(&configured);
    let ok = configured.len() == 64 && configured.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
    Step::Go(if ok { configured.to_string() } else { SERIES_SHA256.to_string() })
}

/// `numericAccessAuthorized()`.
fn numeric_authorized(ctx: &Ctx, secret: &Secret, digest: &str) -> Step<bool> {
    let token = ctx.cookie(NUMERIC_COOKIE).unwrap_or("");
    if token.is_empty() {
        return Step::Go(false);
    }
    let Some(d) = secret.open(token) else { return Step::Go(false) };
    let host = step!(host(ctx));
    let get = |k: &str| phpjson::get(&d, k);
    Step::Go(
        get("kind").and_then(Value::as_str) == Some("numeric-series-access-v1")
            && phpjson::intval(get("exp")).unwrap_or(0) >= auth::now()
            && php_str(get("ua")) == ua(ctx)
            && php_str(get("host")) == host
            && php_str(get("proof")) == digest,
    )
}

/// PCRE2 `\s` with PHP's `/u` (UTF + UCP): `\h`, `\v` and the Unicode space separators.
fn ucp_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\x0B' | '\x0C' | '\r' | ' ' | '\u{85}' | '\u{A0}' | '\u{1680}' | '\u{180E}' | '\u{2000}'..='\u{200A}' | '\u{2028}' | '\u{2029}' | '\u{202F}' | '\u{205F}' | '\u{3000}'
    )
}

/// `numericAccessNormalize($source)`: the SHA-256 of the canonical series, or `None` where PHP answers `ok => false`.
fn normalize(source: &str) -> Option<String> {
    if source.len() > 350_000 {
        return None;
    }
    // preg_split('/\R/u', ...): \r\n, \n, \v, \f, \r, NEL, LS, PS.
    let mut lines = Vec::new();
    let mut cur = String::new();
    let mut chars = source.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\r' => {
                if chars.peek() == Some(&'\n') {
                    chars.next();
                }
                lines.push(std::mem::take(&mut cur));
            }
            '\n' | '\x0B' | '\x0C' | '\u{85}' | '\u{2028}' | '\u{2029}' => lines.push(std::mem::take(&mut cur)),
            c => cur.push(c),
        }
    }
    lines.push(cur);
    let mut out: Vec<String> = Vec::new();
    for line in &lines {
        let line = phpjson::trim(line);
        if line.is_empty() {
            continue;
        }
        // preg_split('/\s+/u', $line): every maximal run of blanks splits, keeping empty fields at the ends.
        let mut parts: Vec<&str> = Vec::new();
        let mut start = 0;
        let mut in_space = false;
        for (i, c) in line.char_indices() {
            if ucp_space(c) {
                if !in_space {
                    parts.push(&line[start..i]);
                    in_space = true;
                }
            } else if in_space {
                start = i;
                in_space = false;
            }
        }
        parts.push(if in_space { "" } else { &line[start..] });
        if parts.len() != SERIES_COLUMNS {
            return None;
        }
        for p in &parts {
            let digits = p.strip_prefix('-').unwrap_or(p);
            if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
        }
        out.push(parts.join(" "));
        if out.len() > SERIES_ROWS {
            return None;
        }
    }
    if out.len() != SERIES_ROWS {
        return None;
    }
    Some(sha256_hex(out.join("\n").as_bytes()))
}

fn serve_code(ctx: &mut Ctx) -> Step<Reply> {
    ctx.out.header("Content-Type", "application/json; charset=utf-8");
    ctx.out.header("Cache-Control", "no-store, max-age=0, must-revalidate");
    ctx.out.header("Pragma", "no-cache");
    let fail = |ctx: &mut Ctx, code: &str, msg: &str, status: u16| json_body(ctx, status, &json!({"ok": false, "code": code, "error": msg}));

    let required = step!(router_steps::secret_get(ctx, "L8_CODE_ACCESS_REQUIRED", "1"));
    if ["0", "false", "off", "no"].contains(&phpjson::trim(&required).to_ascii_lowercase().as_str()) {
        return json_body(ctx, 200, &json!({"ok": true, "required": false, "authorized": true}));
    }
    let env = ctx.env.clone();
    let secret = step!(auth::access_secret(&env));
    let digest = step!(expected_digest(ctx));
    let method = ctx.method.as_str().to_ascii_uppercase();

    // Read before the rate limit counts the request: what the POST body decodes to.
    let body = if method == "POST" { Some(step!(match phpjson::decode(&ctx.body) {
        Ok(v) => Step::Go(v),
        Err(_) => Step::Php,
    })) } else { None };
    if method == "GET" {
        step!(host(ctx)); // a non-UTF-8 Host is compared with the cookie's: PHP's
    }

    let limit = if method == "POST" { 6 } else { 40 };
    let rate = step!(security::rate_allow_sliding(ctx, &format!("hashcod_numeric_access_v4_{method}"), limit, 60, None));
    if !rate.allowed {
        return fail(ctx, "access_unavailable", "Acceso no disponible.", 429);
    }
    if method == "GET" {
        let authorized = step!(numeric_authorized(ctx, &secret, &digest));
        return json_body(
            ctx,
            200,
            &json!({"ok": true, "required": true, "authorized": authorized, "bound": authorized, "available": true, "protocol": "HASHCOD-NUMERIC-SERIES/1", "expected_rows": SERIES_ROWS, "columns_per_row": SERIES_COLUMNS}),
        );
    }
    if method != "POST" {
        ctx.out.header("Allow", "GET, POST");
        return fail(ctx, "method_not_allowed", "Acceso no disponible.", 405);
    }
    let site = phpjson::trim(&ctx.header("sec-fetch-site").unwrap_or_default()).to_ascii_lowercase();
    if !site.is_empty() && site != "same-origin" && site != "same-site" {
        return fail(ctx, "access_unavailable", "Acceso no disponible.", 403);
    }
    if ctx.headers.contains_key("origin") && !auth::origin_allowed(ctx) {
        return fail(ctx, "access_unavailable", "Solicitud no permitida.", 403);
    }
    let declared = phpjson::intval_str(&ctx.header("content-length").unwrap_or_default()).unwrap_or(0);
    if declared > 380_000 || ctx.body.len() > 380_000 {
        return fail(ctx, "access_unavailable", "Solicitud demasiado grande.", 413);
    }
    let Some(body) = body.flatten().filter(phpjson::is_array) else { return fail(ctx, "access_unavailable", "Acceso no disponible.", 400) };
    if phpjson::trim(&ctx.header("x-hashcod-numeric-series").unwrap_or_default()) != "1" {
        return fail(ctx, "access_unavailable", "Acceso no disponible.", 400);
    }
    let series = match phpjson::get(&body, "series") {
        Some(Value::String(s)) if !phpjson::trim(s).is_empty() => s.clone(),
        _ => return fail(ctx, "access_denied", "Credencial incorrecta.", 400),
    };
    if normalize(&series).as_deref() != Some(digest.as_str()) {
        return fail(ctx, "access_denied", "Credencial incorrecta.", 401);
    }
    let ttl_raw = step!(router_steps::secret_get(ctx, "L8_NUMERIC_SERIES_ACCESS_TTL", "7200"));
    let ttl = phpjson::intval_str(&ttl_raw).unwrap_or(7200).clamp(300, 86_400);
    let now = auth::now();
    let host = step!(host(ctx));
    let token = secret.seal(&json!({"kind": "numeric-series-access-v1", "iat": now, "exp": now + ttl, "ua": ua(ctx), "host": host, "proof": digest}));
    auth::set_cookie(ctx, NUMERIC_COOKIE, &token, now + ttl);
    json_body(ctx, 200, &json!({"ok": true, "required": true, "authorized": true, "bound": true, "protocol": "HASHCOD-NUMERIC-SERIES/1", "message": "Acceso confirmado."}))
}

/* ------------------------------------------------------------ /api/crystalsin-access ------------------------------------------------------------ */

async fn serve_crystalsin(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    ctx.out.header("Content-Type", "application/json; charset=utf-8");
    ctx.out.header("Cache-Control", "no-store");
    ctx.out.header("X-Content-Type-Options", "nosniff");
    let reply = |ctx: &mut Ctx, status: u16, v: Value| json_body(ctx, status, &v);

    step!(router_steps::period_guard(state, ctx, true, true).await);
    // accountAddonGuard('jupyter'): Jupyter MFA is open to every signed-in account that is not an invited guest.
    if std::env::var("HASHCOD_ADDONS_OPEN").as_deref() != Ok("1") {
        let session = step!(auth::auth_session(ctx));
        if session.is_none_or(|s| s.guest_until > 0) {
            ctx.out.header("Content-Type", "application/json; charset=utf-8");
            ctx.out.header("Cache-Control", "no-store");
            let mut r = std::mem::take(&mut ctx.out);
            r.status = 403;
            r.body = phpjson::encode(
                &json!({"ok": false, "code": "addon_required", "addon": "jupyter", "error": "Jupyter MFA se contrata aparte y aún no está asignado a tu cuenta. Pídelo al asesor por WhatsApp."}),
                phpjson::UNICODE,
            );
            return Step::Go(r);
        }
    }
    if !auth::origin_allowed(ctx) || ctx.header("sec-fetch-site").as_deref() == Some("cross-site") {
        return reply(ctx, 403, json!({"error": "Origen no autorizado."}));
    }
    let method = ctx.method.as_str().to_string();
    if method != "GET" && method != "POST" {
        ctx.out.header("Allow", "GET, POST");
        return reply(ctx, 405, json!({"error": "Método no permitido."}));
    }
    let Some(session) = step!(auth::auth_session(ctx)) else { return reply(ctx, 401, json!({"error": "Inicia sesión en Jupyter MFA."})) };
    let key_hash = step!(router_steps::secret_get(ctx, "HASHCOD_CRYSTALSIN_ACCESS_KEY_SHA256", ""));
    let key_hash = phpjson::trim(&key_hash).to_string();
    if !(key_hash.len() == 64 && key_hash.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))) {
        return reply(ctx, 503, json!({"error": "Crystalsin está bloqueado hasta configurar su clave."}));
    }
    // Read before the rate limit counts the request: the grant cookie and the body.
    let env = ctx.env.clone();
    let secret = step!(auth::access_secret(&env));
    let host = step!(host(ctx));
    let binding = sha256_hex(
        format!("{}|{}|{}|{}|{}", session.uid, sha256_hex(ctx.cookie(auth::AUTH_COOKIE).unwrap_or("").as_bytes()), host, auth::scheme(ctx), key_hash).as_bytes(),
    );
    let now = auth::now();
    let grant = secret.open(ctx.cookie("l8_crystalsin_access_v2").unwrap_or(""));
    let mut granted_until = None;
    if let Some(g) = &grant {
        if phpjson::get(g, "kind").and_then(Value::as_str) == Some("crystalsin-access-v2") {
            let exp = phpjson::get(g, "exp");
            let live = match exp {
                None => false,
                Some(Value::Number(n)) => n.as_f64().is_some_and(|e| e > now as f64),
                Some(_) => return Step::Php, // PHP's loose comparison of a non-number
            };
            if live && php_str(phpjson::get(g, "binding")) == binding {
                granted_until = exp.cloned();
            }
        }
    }
    let content_type = ctx.header("content-type").unwrap_or_default();
    let json_type = {
        let lower = content_type.to_ascii_lowercase();
        let rest = lower.strip_prefix("application/json");
        rest.is_some_and(|r| r.is_empty() || r.starts_with(';') || r == "\n")
    };
    let body = if method == "POST" && granted_until.is_none() && json_type && ctx.body.len() <= 32_768 {
        step!(match phpjson::decode(&ctx.body) {
            Ok(v) => Step::Go(v),
            Err(_) => Step::Php,
        })
    } else {
        None
    };

    let limit = if method == "POST" { 8 } else { 40 };
    let rate = step!(security::rate_allow_sliding(ctx, &format!("crystalsin_{}", method.to_ascii_lowercase()), limit, 60, None));
    if !rate.allowed {
        return reply(ctx, 429, json!({"error": "Espera antes de volver a intentarlo."}));
    }
    if let Some(exp) = granted_until {
        return reply(ctx, 200, json!({"authorized": true, "expires_at": exp}));
    }
    if method == "GET" {
        return reply(ctx, 200, json!({"authorized": false}));
    }
    if !json_type {
        return reply(ctx, 415, json!({"error": "La clave debe enviarse como JSON."}));
    }
    if ctx.body.len() > 32_768 {
        return reply(ctx, 413, json!({"error": "Solicitud demasiado grande."}));
    }
    let key = body.as_ref().filter(|b| phpjson::is_array(b)).and_then(|b| phpjson::get(b, "key"));
    let ok = match key {
        Some(Value::String(k)) => {
            let stripped: Vec<u8> = k.bytes().filter(|b| !matches!(b, b' ' | b'\t' | b'\r' | b'\n' | b'\x0C' | b'\x0B' | 0x85)).collect();
            sha256_hex(&stripped) == key_hash
        }
        _ => false,
    };
    if !ok {
        return reply(ctx, 401, json!({"error": "Clave de Crystalsin incorrecta."}));
    }
    let expires = session.exp.min(now + 900);
    let token = secret.seal(&json!({"kind": "crystalsin-access-v2", "binding": binding, "exp": expires}));
    auth::set_cookie(ctx, "l8_crystalsin_access_v2", &token, expires);
    reply(ctx, 200, json!({"authorized": true, "expires_at": expires}))
}
