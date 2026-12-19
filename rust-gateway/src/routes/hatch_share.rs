//! `/api/hatch-share`, moved from `hatch-share-api.php` (with hatch-share-lib.php and hatch-share-tust.php):
//! `GET ?action=check&slug=…` says whether a slug is free; `POST {slug, code, …}` or `{slug, label, files:[…]}` (only
//! a paid Hashcod Pro account, `platformPaidGuard`) publishes a code snapshot at `https://<host>/<slug>`.
//!
//! router.php rewrites `REQUEST_URI` to `/api/admin-device/status` first, so `securityBootstrap('api')` runs with that
//! path. The shares are PHP's files (`core::hatch_share`), read by the public page router.php serves.
//!
//! `Step::Php` (before anything is counted or written): with the shared Redis state configured (shares and rate
//! counters live there), query strings with array parameters, a Host that is not UTF-8, a body serde_json cannot read
//! as PHP does or whose `action` is a float, and a create whose `platformPaidGuard()` needs what only PHP reaches (an
//! account Pro grant while a service key is configured).

use serde_json::{json, Map, Value};

use crate::core::hatch_share::{self as hs, Created};
use crate::core::platform_access as pa;
use crate::core::router_steps::{php_index, php_string, php_trim};
use crate::core::{auth, hcs, security, Ctx, Reply, Step};
use crate::{step, State};

pub const PATH: &str = "/api/hatch-share";

pub fn route_for(path: &str) -> Option<super::Route> {
    (path == PATH).then_some(super::Route { handler: handle, max_body: hcs::MAX_BODY })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> super::Fut<'a> {
    Box::pin(run(state, ctx))
}

fn fail<T>(ctx: &Ctx, error: &str, status: u16) -> Step<T> {
    pa::halt(ctx, json!({"ok": false, "error": error}), status)
}

fn query_has_array(ctx: &Ctx) -> bool {
    ctx.query.split('&').any(|pair| crate::core::url_decode(pair.split_once('=').map_or(pair, |(k, _)| k)).contains('['))
}

/// `(string)(hcsBody()['action'] ?? 'create')`: `None` where PHP's string form of a float would be needed.
fn post_action(body: &Value) -> Option<String> {
    match php_index(body, "action") {
        None | Some(Value::Null) => Some("create".into()),
        other => php_string(other),
    }
}

/// `substr($s, 0, $n)` (bytes).
fn substr(s: &str, n: usize) -> &[u8] {
    &s.as_bytes()[..s.len().min(n)]
}

/// `gmdate('Y-m-d\TH:i:s\Z')`.
fn created_at(t: i64) -> String {
    let c = crate::core::router_steps::gmdate_c(t).unwrap_or_default();
    format!("{}Z", c.trim_end_matches("+00:00"))
}

async fn run(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if security::shared_state_configured() || query_has_array(ctx) {
        return Step::Php;
    }
    step!(pa::host(ctx));
    let method = ctx.method.as_str().to_string();
    // What would end in PHP, decided before anything is counted or written.
    if method == "POST" {
        let body = match hcs::body(ctx) {
            Step::Php => return Step::Php,
            Step::Go(b) => Some(b),
            Step::Halt(_) => None,
        };
        if let Some(body) = body {
            let Some(action) = post_action(&body) else { return Step::Php };
            if action == "create" {
                let mut probe = pa::probe_copy(ctx);
                if let Step::Php = crate::core::gates::platform_paid_guard(state, &mut probe).await {
                    return Step::Php;
                }
                let period = step!(auth::period_data(ctx));
                if php_string(period.as_ref().and_then(|d| php_index(d, "token"))).is_none() {
                    return Step::Php;
                }
            }
        }
    }

    if method != "GET" && method != "POST" {
        return fail(ctx, "Method not allowed.", 405);
    }
    if !auth::origin_allowed(ctx) || pa::cross_site(ctx) {
        return fail(ctx, "Same-origin request required.", 403);
    }
    step!(pa::bootstrap_status(ctx));
    step!(crate::core::gates::policy_consent_guard(ctx));

    let action = if method == "GET" {
        ctx.get("action").unwrap_or_else(|| "check".into())
    } else {
        let body = step!(hcs::body(ctx));
        let Some(action) = post_action(&body) else { return Step::Php };
        action
    };

    if action == "check" {
        let rate = step!(security::rate_allow_sliding(ctx, "hatch_share_check", 60, 60, None));
        if !rate.allowed {
            return fail(ctx, "Demasiados intentos. Espera un minuto.", 429);
        }
        let slug = ctx.get("slug").map(|s| php_trim(&s).to_ascii_lowercase()).unwrap_or_default();
        if !hs::slug_valid(&slug) {
            return Step::Go(std::mem::take(&mut ctx.out).hcs_json(&json!({"ok": true, "valid": false, "available": false}), 200));
        }
        let available = !hs::RESERVED_SLUGS.contains(&slug.as_str()) && !hs::exists(ctx, &slug);
        return Step::Go(std::mem::take(&mut ctx.out).hcs_json(&json!({"ok": true, "valid": true, "available": available}), 200));
    }
    if action != "create" {
        return fail(ctx, "Acción no soportada.", 400);
    }
    if method != "POST" {
        return fail(ctx, "Method not allowed.", 405);
    }

    step!(crate::core::gates::platform_paid_guard(state, ctx).await);
    let rate = step!(security::rate_allow_sliding(ctx, "hatch_share_create", 20, 60, None));
    if !rate.allowed {
        return fail(ctx, "Demasiados intentos. Espera un minuto.", 429);
    }
    let body = step!(hcs::body(ctx));
    let slug = match php_index(&body, "slug") {
        Some(Value::String(s)) => php_trim(s).to_ascii_lowercase(),
        _ => String::new(),
    };
    if !hs::slug_valid(&slug) {
        return fail(ctx, "El nombre solo puede tener letras minúsculas, números y guiones (2 a 40 caracteres).", 400);
    }

    let period = step!(auth::period_data(ctx));
    let Some(owner_token) = php_string(period.as_ref().and_then(|d| php_index(d, "token"))) else { return Step::Php };
    let owner = if owner_token.is_empty() { Value::Null } else { json!(crate::core::gates::sha256_hex(owner_token.as_bytes())) };
    let created = created_at(auth::now());

    let files_branch = matches!(&body, Value::Object(m) if m.contains_key("files"));
    let encoded = if files_branch {
        let files = hs::tust_files(php_index(&body, "files"));
        let label = match php_index(&body, "label") {
            None | Some(Value::Null) => json!("Tust"),
            Some(v) => v.clone(),
        };
        let Some(files) = files.filter(|_| hs::text_valid(Some(&label), hs::MAX_LABEL, false) && hs::keys_within(&body, &["action", "slug", "label", "files"]))
        else {
            return fail(ctx, "Selecciona de 1 a 58 bloques válidos, con un máximo total de 80 000 bytes de código.", 400);
        };
        Some(crate::seal::php_json_unicode(&hs::tust_payload(files, &label, &owner, &created)))
    } else {
        let text = |k: &str| match php_index(&body, k) {
            Some(Value::String(s)) => Some(s.clone()),
            _ => None,
        };
        let code = text("code").unwrap_or_default();
        let old_code = text("oldCode").unwrap_or_else(|| code.clone());
        let lang = text("lang").unwrap_or_default();
        let filename = text("filename").unwrap_or_default();
        let label = text("label").unwrap_or_default();
        if code.is_empty() {
            return fail(ctx, "No hay código para compartir.", 400);
        }
        if code.len() > hs::MAX_CODE_BYTES || old_code.len() > hs::MAX_CODE_BYTES {
            return fail(ctx, "El código es demasiado largo para compartir.", 400);
        }
        // substr() counts bytes: a cut inside a character leaves bytes json_encode refuses (then nothing is stored).
        let cut = |s: &str, n: usize| String::from_utf8(substr(s, n).to_vec()).ok();
        match (cut(&lang, 40), cut(&filename, hs::MAX_FILENAME), cut(&label, hs::MAX_LABEL)) {
            (Some(lang), Some(filename), Some(label)) => {
                let mut m = Map::new();
                m.insert("code".into(), json!(code));
                m.insert("oldCode".into(), json!(old_code));
                m.insert("lang".into(), json!(lang));
                m.insert("filename".into(), json!(if filename.is_empty() { "code.txt".to_string() } else { filename }));
                m.insert("label".into(), json!(if label.is_empty() { slug.clone() } else { label }));
                m.insert("ownerUid".into(), owner.clone());
                m.insert("createdAt".into(), json!(created));
                Some(crate::seal::php_json_unicode(&Value::Object(m)))
            }
            _ => None,
        }
    };

    match hs::create(ctx, &slug, encoded) {
        Created::Taken => pa::halt(ctx, json!({"ok": false, "code": "slug_taken", "error": "Ese nombre ya está en uso. Elige otro."}), 409),
        Created::Error => fail(ctx, "No se pudo crear el enlace. Intenta de nuevo.", 503),
        Created::Created => {
            let host = pa::server_var(ctx, "HTTP_HOST").unwrap_or_else(|| "hashcodcodespace.dev".into());
            let url = format!("{}://{host}/{slug}", auth::scheme(ctx));
            Step::Go(std::mem::take(&mut ctx.out).hcs_json(&json!({"ok": true, "slug": slug, "url": url}), 200))
        }
    }
}

#[cfg(test)]
mod tests;
