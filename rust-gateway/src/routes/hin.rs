//! The HIN network routes: `/api/hin/sign-card` and `/api/hin/activate-card` (hin-card-api.php), `/api/hin/export-package`
//! (hin-package-api.php), `/api/hin/train` (hin-train-api.php) and `/api/hin/gate-check` (hin-gate-api.php). The
//! networks, their maths, the signed cards and the export are in `core::hin`; ML-DSA-87 in `core::mldsa`.
//!
//! router.php reaches them after the generic period guard and `pqaRequirePermitForMutation`, before the web security
//! bootstrap (`gates::router_prelude` stops there for them). Each one bans, rate-limits and answers on its own.
//!
//! Handed to PHP before anything is counted or written: a request PHP would read with its numeric-string or keyed-array
//! rules (strings where numbers go, a `state` given as a keyed array), JSON serde cannot read as PHP does, and — when the
//! request would reach the card keypair — no stored keypair yet (PHP generates it once and writes it to its vault).

use serde_json::{json, Value};

use super::{Fut, Route};
use crate::core::{hin, phpjson, raas_debt, router_steps, same_origin, security, Ctx, Reply, Step};
use crate::{step, State};

pub fn route_for(path: &str) -> Option<Route> {
    let handler: for<'a> fn(&'a State, &'a mut Ctx) -> Fut<'a> = match path {
        "/api/hin/sign-card" => sign_card,
        "/api/hin/activate-card" => activate_card,
        "/api/hin/export-package" => export_package,
        "/api/hin/train" => train,
        "/api/hin/gate-check" => gate_check,
        _ => return None,
    };
    Some(Route { handler, max_body: 70_000 })
}

fn sign_card<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move { serve_sign(ctx) })
}
fn activate_card<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move { serve_activate(ctx) })
}
fn export_package<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move { serve_export(ctx) })
}
fn train<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move { serve_train(ctx) })
}
fn gate_check<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move { serve_gate(ctx) })
}

/// `hinCardSameOrigin($headers)` (the same function in every hin-*-api.php).
fn same_origin_ok(ctx: &Ctx) -> Step<bool> {
    let var = |name: &str| match same_origin::server_var(ctx, name) {
        Ok(v) => Step::Go(v),
        Err(()) => Step::Php,
    };
    let site = phpjson::trim(&step!(var("HTTP_SEC_FETCH_SITE")).unwrap_or_default()).to_ascii_lowercase();
    if !["", "same-origin", "same-site", "none"].contains(&site.as_str()) {
        return Step::Go(false);
    }
    let origin = step!(var("HTTP_ORIGIN")).unwrap_or_default();
    let origin = phpjson::trim(&origin);
    if origin.is_empty() {
        return Step::Go(true);
    }
    let host = match step!(var("HTTP_X_FORWARDED_HOST")) {
        Some(h) => h,
        None => step!(var("HTTP_HOST")).unwrap_or_default(),
    };
    let host = same_origin::strip_list_tail(&phpjson::trim(&host).to_ascii_lowercase());
    let Some((_, Some(o_host), port)) = crate::core::auth::parse_url_parts(origin.as_bytes()) else { return Step::Go(false) };
    if o_host.is_empty() || o_host == b"0" {
        return Step::Go(false);
    }
    let mut actual = String::from_utf8_lossy(&o_host).into_owned();
    if let Some(p) = port {
        actual.push_str(&format!(":{p}"));
    }
    Step::Go(actual.to_ascii_lowercase() == host)
}

/// `securityClientIp()` then `securityIpIsBanned($ip)`: the 403 every hin API answers to a banned address.
fn banned(ctx: &mut Ctx) -> Step<Result<String, Reply>> {
    let ip = step!(security::client_ip(ctx));
    if step!(security::ip_is_banned(ctx, &ip)) {
        let mut r = std::mem::take(&mut ctx.out);
        r.status = 403;
        r.header("Content-Type", "application/json");
        r.body = br#"{"ok":false}"#.to_vec();
        return Step::Go(Err(r));
    }
    Step::Go(Ok(ip))
}

fn rate(ctx: &Ctx, ip: &str, bucket: &str, limit: u32, window: u64) -> Step<bool> {
    Step::Go(step!(security::rate_allow_sliding(ctx, bucket, limit, window, Some(ip))).allowed)
}

/// The JSON reply of hin-card-api.php, hin-train-api.php and hin-gate-api.php.
fn json_reply(ctx: &mut Ctx, status: u16, payload: &Value) -> Step<Reply> {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store");
    r.header("X-Content-Type-Options", "nosniff");
    r.body = phpjson::encode(payload, phpjson::UNICODE);
    Step::Go(r)
}

fn fail(ctx: &mut Ctx, status: u16, error: &str) -> Step<Reply> {
    json_reply(ctx, status, &json!({"ok": false, "error": error}))
}

/// The body as PHP decodes it; `Php` where it may decode differently.
fn decode(ctx: &Ctx) -> Step<Option<Value>> {
    match phpjson::decode(&ctx.body) {
        Ok(v) => Step::Go(v.filter(phpjson::is_array)),
        Err(_) => Step::Php,
    }
}

fn need<T>(r: Result<T, phpjson::NeedsPhp>) -> Step<T> {
    match r {
        Ok(v) => Step::Go(v),
        Err(_) => Step::Php,
    }
}

/// `(float)($d['Ymrn'] ?? ($d['y'] ?? 0))`.
fn y_of(d: &Value) -> Step<f64> {
    need(phpjson::floatval(phpjson::get(d, "Ymrn").or_else(|| phpjson::get(d, "y"))))
}

/* ------------------------------------------------------------ /api/hin/sign-card ------------------------------------------------------------ */

fn serve_sign(ctx: &mut Ctx) -> Step<Reply> {
    let ip = match step!(banned(ctx)) {
        Ok(ip) => ip,
        Err(r) => return Step::Go(r),
    };
    if ctx.method.as_str().to_ascii_uppercase() != "POST" {
        return fail(ctx, 405, "method");
    }
    if !step!(same_origin_ok(ctx)) {
        return fail(ctx, 403, "origin");
    }
    if ctx.body.len() > 2048 {
        return fail(ctx, 413, "too_large");
    }
    // Everything the answer depends on, read before the rate limit counts the request.
    let d = step!(decode(ctx));
    let mut plan = None;
    if let Some(d) = &d {
        let mrn = step!(need(phpjson::intval(phpjson::get(d, "mrn"))));
        let y = step!(y_of(d));
        let steps = step!(need(phpjson::intval(phpjson::get(d, "steps"))));
        let status = step!(need(phpjson::strval(phpjson::get(d, "status"))));
        let valid = hin::ranges_ok(mrn, y) && (0..=10_000_000).contains(&steps) && ["activo", "entrenando", "sin entrenar"].contains(&status.as_str());
        let kp = if valid { Some(step!(hin::keypair(ctx))) } else { None };
        plan = Some((mrn, y, steps, status, kp));
    }
    if !step!(rate(ctx, &ip, "hin_card_sign", 20, 3600)) {
        return fail(ctx, 429, "rate_limited");
    }
    let Some((mrn, y, steps, status, kp)) = plan else { return fail(ctx, 400, "json") };
    let Some(kp) = kp else { return fail(ctx, 400, "invalid_card") };
    let mut package = hin::package(mrn as usize, y, &status, steps);
    let canonical = String::from_utf8(hin::card_canonical(&package)).unwrap_or_default();
    let Some(signature) = crate::core::mldsa::sign_b64(&kp.secret_key_b64, &canonical) else { return fail(ctx, 400, "invalid_card") };
    let now = crate::core::auth::now();
    package["signature"] = json!({"algorithm": "ML-DSA-87", "public_key_b64": kp.public_key_b64, "signature_b64": signature, "signed_at": router_steps::gmdate_c(now).unwrap_or_default()});
    let mut raw = [0u8; 12];
    if getrandom::getrandom(&mut raw).is_err() {
        return fail(ctx, 400, "invalid_card");
    }
    let id: String = raw.iter().map(|b| format!("{b:02x}")).collect();
    let record = json!({"id": id, "package": package, "canonical": canonical, "status": "signed", "created_at": now, "activated_at": null});
    if !hin::card_store(ctx, &id, &record) {
        return fail(ctx, 400, "invalid_card");
    }
    let sig = &record["package"]["signature"];
    let payload = json!({
        "ok": true, "id": id, "algorithm": sig["algorithm"], "public_key_b64": sig["public_key_b64"], "signature_b64": sig["signature_b64"],
        "created_at": now, "package": record["package"],
    });
    json_reply(ctx, 200, &payload)
}

/* ------------------------------------------------------------ /api/hin/activate-card ------------------------------------------------------------ */

fn serve_activate(ctx: &mut Ctx) -> Step<Reply> {
    let ip = match step!(banned(ctx)) {
        Ok(ip) => ip,
        Err(r) => return Step::Go(r),
    };
    if ctx.method.as_str().to_ascii_uppercase() != "GET" {
        return fail(ctx, 405, "method");
    }
    // `$_GET['id']` given as an array (or overridden by one) is PHP's to read.
    if ctx.query.split('&').any(|p| crate::core::url_decode(p.split('=').next().unwrap_or("")).starts_with("id[")) {
        return Step::Php;
    }
    let id = ctx.get("id").unwrap_or_default();
    let id_ok = id.len() == 24 && id.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
    // Before the rate limit: whether the answer needs the card keypair (PHP would create it if missing).
    if id_ok {
        let path = hin::card_dir(ctx).join(format!("{id}.json"));
        if let Ok(raw) = std::fs::read(&path) {
            let record = step!(need(phpjson::decode(&raw)));
            if let Some(record) = record.filter(phpjson::is_array) {
                let valid = phpjson::get(&record, "package").is_some_and(hin::validate);
                if valid && step!(hin::card_signature_parts(&record)).is_some() {
                    step!(hin::keypair(ctx));
                }
                if valid {
                    let capacity = phpjson::get(phpjson::get(&record, "package").unwrap(), "capacity");
                    if capacity.is_some_and(|c| !phpjson::is_array(c)) {
                        return Step::Php; // `$package['capacity']['regions']` on a scalar
                    }
                }
            }
        }
    }
    if !step!(rate(ctx, &ip, "hin_card_activate", 60, 3600)) {
        return fail(ctx, 429, "rate_limited");
    }
    if !id_ok {
        return fail(ctx, 400, "invalid_id");
    }
    let Some(mut record) = step!(hin::card_load(ctx, &id)) else { return fail(ctx, 404, "not_found") };
    let valid = phpjson::get(&record, "package").is_some_and(hin::validate);
    let signed = valid
        && match step!(hin::card_signature_parts(&record)) {
            Some(parts) => hin::card_signature_ok(&record, &parts, &step!(hin::keypair(ctx)).public_key_b64),
            None => false,
        };
    if !signed {
        return fail(ctx, 404, "invalid_signature");
    }
    if phpjson::get(&record, "status").and_then(Value::as_str) != Some("active") {
        let now = crate::core::auth::now();
        if let Value::Object(m) = &mut record {
            m.insert("status".into(), json!("active"));
            m.insert("activated_at".into(), json!(now));
        }
        hin::card_store(ctx, &id, &record);
    }
    let package = phpjson::get(&record, "package").cloned().unwrap_or(Value::Null);
    let field = |v: &Value, k: &str| phpjson::get(v, k).cloned().unwrap_or(Value::Null);
    let capacity = field(&package, "capacity");
    let payload = json!({
        "ok": true, "status": field(&record, "status"), "activated_at": field(&record, "activated_at"),
        "network": {"name": field(&package, "name"), "mrn": field(&package, "mrn"), "Ymrn": field(&package, "Ymrn"),
            "regions": field(&capacity, "regions"), "training": field(&package, "training")},
    });
    json_reply(ctx, 200, &payload)
}

/* ------------------------------------------------------------ /api/hin/train ------------------------------------------------------------ */

fn serve_train(ctx: &mut Ctx) -> Step<Reply> {
    let ip = match step!(banned(ctx)) {
        Ok(ip) => ip,
        Err(r) => return Step::Go(r),
    };
    if ctx.method.as_str().to_ascii_uppercase() != "POST" {
        return fail(ctx, 405, "method");
    }
    if !step!(same_origin_ok(ctx)) {
        return fail(ctx, 403, "origin");
    }
    if ctx.body.len() > 2048 {
        return fail(ctx, 413, "too_large");
    }
    let d = step!(decode(ctx));
    let mut args = None;
    if let Some(d) = &d {
        let mrn = step!(need(phpjson::intval(phpjson::get(d, "mrn"))));
        let y = step!(y_of(d));
        let steps = step!(need(phpjson::intval(phpjson::get(d, "steps"))));
        let technique = match phpjson::get(d, "technique") {
            None => "none".to_string(),
            v => step!(need(phpjson::strval(v))),
        };
        let sparsity = step!(need(phpjson::floatval(phpjson::get(d, "sparsity"))));
        args = Some((mrn, y, steps, technique, sparsity));
    }
    if !step!(rate(ctx, &ip, "hin_train", 15, 3600)) {
        return fail(ctx, 429, "rate_limited");
    }
    let Some((mrn, y, steps, technique, sparsity)) = args else { return fail(ctx, 400, "json") };
    match hin::train_and_prune(mrn, y, steps, &technique, sparsity) {
        Some(t) => json_reply(ctx, 200, &t.payload()),
        None => fail(ctx, 400, "invalid_request"),
    }
}

/* ------------------------------------------------------------ /api/hin/gate-check ------------------------------------------------------------ */

fn serve_gate(ctx: &mut Ctx) -> Step<Reply> {
    let ip = match step!(banned(ctx)) {
        Ok(ip) => ip,
        Err(r) => return Step::Go(r),
    };
    if ctx.method.as_str().to_ascii_uppercase() != "POST" {
        return fail(ctx, 405, "method");
    }
    if !step!(same_origin_ok(ctx)) {
        return fail(ctx, 403, "origin");
    }
    if ctx.body.len() > 512 {
        return fail(ctx, 413, "too_large");
    }
    let d = step!(decode(ctx));
    let mut check = None;
    if let Some(d) = &d {
        let code = step!(need(phpjson::strval(phpjson::get(d, "code"))));
        let norm = hin::gate_normalize(&code);
        let key = if norm.len() == 8 { Some(step!(hin::keypair(ctx)).secret_key_b64) } else { None };
        check = Some((norm, key));
    }
    if !step!(rate(ctx, &ip, "hin_gate_check", 30, 300)) {
        return fail(ctx, 429, "rate_limited");
    }
    let Some((norm, key)) = check else { return fail(ctx, 400, "json") };
    let ok = key.is_some_and(|k| hin::gate_verify(&k, &norm, crate::core::auth::now()));
    json_reply(ctx, 200, &json!({"ok": ok}))
}

/* ------------------------------------------------------------ /api/hin/export-package ------------------------------------------------------------ */

/// The error replies of hin-package-api.php: `json_encode` without flags, `Content-Type: application/json`.
fn export_fail(ctx: &mut Ctx, status: u16, error: &str) -> Step<Reply> {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.header("Content-Type", "application/json");
    r.header("Cache-Control", "no-store");
    r.header("X-Content-Type-Options", "nosniff");
    r.body = phpjson::encode(&json!({"ok": false, "error": error}), phpjson::DEFAULT);
    Step::Go(r)
}

fn serve_export(ctx: &mut Ctx) -> Step<Reply> {
    let ip = match step!(banned(ctx)) {
        Ok(ip) => ip,
        Err(r) => return Step::Go(r),
    };
    if ctx.method.as_str().to_ascii_uppercase() != "POST" {
        return export_fail(ctx, 405, "method");
    }
    if !step!(same_origin_ok(ctx)) {
        return export_fail(ctx, 403, "origin");
    }
    if ctx.body.len() > 8192 {
        return export_fail(ctx, 413, "too_large");
    }
    let d = step!(decode(ctx));
    let mut plan = None;
    if let Some(d) = &d {
        let mrn = step!(need(phpjson::intval(phpjson::get(d, "mrn"))));
        let y = step!(y_of(d));
        let steps = step!(need(phpjson::intval(phpjson::get(d, "steps")))).clamp(0, 10_000_000);
        let status = match phpjson::get(d, "status") {
            None => "sin entrenar".to_string(),
            v => step!(need(phpjson::strval(v))),
        };
        let state = match hin::input_state(phpjson::get(d, "state"), mrn, y) {
            Ok(s) => s,
            Err(()) => return Step::Php,
        };
        let valid = hin::ranges_ok(mrn, y) && !matches!(state, hin::InputState::Refused);
        let kp = if valid { Some(step!(hin::keypair(ctx))) } else { None };
        // raasDebtNoDownload() runs after a successful build: what it decides is read here, before anything is counted.
        let debt = if valid {
            match step!(raas_debt::session_uid(ctx)) {
                Some(uid) => step!(raas_debt::status(ctx, &uid, raas_debt::now())),
                None => None,
            }
        } else {
            None
        };
        plan = Some((mrn, y, steps, status, state, kp, debt));
    }
    if !step!(rate(ctx, &ip, "hin_export_package", 20, 3600)) {
        return export_fail(ctx, 429, "rate_limited");
    }
    let Some((mrn, y, steps, status, state, kp, debt)) = plan else { return export_fail(ctx, 400, "json") };
    let (Some(kp), true) = (kp, hin::ranges_ok(mrn, y)) else { return export_fail(ctx, 400, "invalid_network") };
    let status = hin::safe_status(&status).to_string();
    let state = match state {
        hin::InputState::Numbers(w, v, b) => Some((w, v, b)),
        _ => None,
    };
    let now = crate::core::auth::now();
    let stamp = router_steps::gmdate_c(now).unwrap_or_default();
    let Some((pkg, regions)) = hin::export_package(mrn, y, steps, &status, state, &stamp) else { return export_fail(ctx, 400, "invalid_network") };
    let Some(json) = hin::sign_export(pkg, &kp, &stamp) else { return export_fail(ctx, 400, "invalid_network") };
    let svg = hin::card_svg(mrn, y, steps, &status, regions);
    let zip = hin::zip(&[("card.svg", svg.as_bytes()), ("hin-package.json", &json)], now);
    if let Some(debt) = debt.filter(|s| s.get("state").and_then(Value::as_str) != Some("clear")) {
        let code = if debt.get("state").and_then(Value::as_str) == Some("blocked") { "account_blocked" } else { "debt_download_blocked" };
        return Step::Go(raas_debt::deny(std::mem::take(&mut ctx.out), &debt, code, true));
    }
    let mut r = std::mem::take(&mut ctx.out);
    r.status = 200;
    r.header("Content-Type", "application/zip");
    r.header("Cache-Control", "no-store");
    r.header("X-Content-Type-Options", "nosniff");
    r.header("Content-Disposition", format!("attachment; filename=\"{}-package.zip\"", hin::file_name(mrn, y)));
    r.body = zip;
    Step::Go(r)
}
