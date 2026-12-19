//! `/api/platform-period` (GET status, POST entry), moved from `platform-period-api.php`.
//!
//! Every visit asks the Supabase edge function for the visitor's period (`period.status`). In PHP that call held the single
//! PHP process for its whole round trip; here it runs concurrently with everything else.
//!
//! `Step::Php` (before any side effect) where an answer depends on what only PHP reaches: an account Pro grant or add-on
//! assignment while a service key is configured (PHP's cache, then GoTrue), and whatever `core::platform_access::Visitor`
//! cannot read. After the edge call, an answer PHP would decode differently from serde_json (nesting past 128, numbers
//! beyond float range) also goes to PHP.

use serde_json::{json, Map, Value};

use crate::core::platform_access::{self as pa, Visitor};
use crate::core::{auth, hcs, security, Ctx, Reply, Step};
use crate::{step, State};

pub const PATH: &str = "/api/platform-period";
const PERIOD_COOKIE: &str = "hashcod_platform_period_v1";
const DAYS: [i64; 4] = [10, 20, 30, 60];

pub fn route_for(path: &str) -> Option<super::Route> {
    (path == PATH).then_some(super::Route { handler: handle, max_body: 2048 })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> super::Fut<'a> {
    Box::pin(run(state, ctx))
}

fn fail<T>(ctx: &Ctx, error: &str, status: u16) -> Step<T> {
    pa::halt(ctx, json!({"ok": false, "error": error}), status)
}

/// `/^[a-f0-9-]{36}\.[a-f0-9]{64}$/D`.
fn is_period_token(v: &str) -> bool {
    let Some((id, mac)) = v.split_once('.') else { return false };
    pa::is_receipt(id) && mac.len() == 64 && mac.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn sha256_hex(s: &str) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(s.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

async fn run(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    let now = auth::now();
    let method = ctx.method.as_str().to_ascii_uppercase();
    let post = method == "POST";
    let get = method == "GET";

    // Everything PHP reads that Rust may not reach is settled first, so a hand-over to PHP happens before any side effect.
    let visitor = step!(Visitor::read(ctx));
    if visitor.session.is_some() && visitor.has_admin_key {
        return Step::Php; // accountProLookup / accountAddonsLookup: PHP's cache, then GoTrue
    }
    let version = if post || get { step!(pa::policy_version(ctx)) } else { String::new() };
    let client_ip = step!(security::client_ip(ctx));
    let trial_ends = step!(visitor.trial_ends(ctx));
    let addons = step!(visitor.addons_active(ctx, now));
    if post {
        if let Step::Php = hcs::body(ctx) {
            return Step::Php;
        }
    }

    if !get && !post {
        return fail(ctx, "Method not allowed.", 405);
    }
    if (post || pa::server_var(ctx, "HTTP_ORIGIN").is_some()) && !auth::origin_allowed(ctx) {
        return fail(ctx, "Same-origin request required.", 403);
    }
    if pa::cross_site(ctx) {
        return fail(ctx, "Same-origin request required.", 403);
    }
    if pa::content_length(ctx) > 2048 {
        return fail(ctx, "Request too large.", 413);
    }
    step!(pa::bootstrap_status(ctx));
    let consent_ok = pa::consent_data(ctx, &visitor.secret, &visitor.host, &version).is_some();
    if post && !consent_ok {
        return Step::Halt(pa::consent_refusal(ctx));
    }
    let stored = visitor.period.clone();
    let body = if post { step!(hcs::body(ctx)) } else { Value::Object(Map::new()) };
    let entry = pa::get(&body, "entry");
    let free_entry = post && entry == Some(&json!("free"));
    if post && !visitor.auth_ok(ctx) {
        return pa::halt(ctx, json!({"ok": false, "code": "auth_required", "error": "Inicia sesión para entrar."}), 401);
    }
    if post && entry == Some(&json!("pro")) {
        return fail(ctx, "Premium+ se activa desde el panel de administración.", 410);
    }
    // Identity is always taken from the signed HttpOnly cookie, never the body.
    let token = match stored.as_ref().map(|s| pa::get(s, "token")) {
        None | Some(None) | Some(Some(Value::Null)) => String::new(),
        Some(Some(Value::String(t))) => t.clone(),
        Some(Some(other)) => pa::php_str(Some(other)), // a cookie only the platform signs: never anything but a string
    };
    let mut forward = Map::new();
    forward.insert("token".into(), json!(token));
    if post && !free_entry {
        let days = pa::int(pa::get(&body, "days")).filter(|d| DAYS.contains(d));
        let Some(days) = days else { return fail(ctx, "Selecciona 10, 20, 30 o 60 días.", 400) };
        forward.insert("days".into(), json!(days));
        let code = pa::get(&body, "code").and_then(Value::as_str).unwrap_or("").to_string();
        let code_len = code.len();
        forward.insert("code".into(), json!(code));
        if code_len > 256 {
            return fail(ctx, "Clave de renovación incorrecta.", 400);
        }
        if token.is_empty() {
            return fail(ctx, "Recarga la ventana antes de seleccionar el plazo.", 409);
        }
    }
    let workspace = pa::server_var(ctx, "HTTP_X_HASHCOD_JUPYTER_WORKSPACE");
    let jupyter = get && workspace.is_some();
    if jupyter {
        let ok = visitor.session.as_ref().is_some_and(|s| s.guest_until == 0 && sha256_hex(&format!("jupyter-account:{}", s.uid)) == workspace.clone().unwrap_or_default());
        if !ok {
            return fail(ctx, "La cuenta cambió. Recarga Jupyter MFA antes de continuar.", 409);
        }
    }
    let action = if get { "period.status" } else if free_entry { "period.free" } else { "period.accept" };
    let forward = Value::Object(forward);
    let response = step!(hcs::call(&state.edge, ctx, &client_ip, action, Some(&forward), hcs::AccountPro::NoAccount).await);
    let Some(mut data) = step!(hcs::decode_php(&response.raw)) else { return fail(ctx, "No se pudo verificar el plazo.", 503) };
    if pa::php_empty(pa::get(&data, "ok")) {
        let error = pa::get(&data, "error").filter(|e| !e.is_null()).cloned().unwrap_or(json!("No se pudo verificar el plazo."));
        return Step::Halt(hcs::json_reply(ctx.out.clone(), &json!({"ok": false, "error": error}), response.status));
    }
    // Jupyter submissions use Files, whose cloud period must be live even when the signed cookie keeps a session open.
    if jupyter && pa::get(&data, "state") == Some(&json!("expired")) && !token.is_empty() && pa::get(&data, "token") == Some(&json!(token)) {
        if !consent_ok {
            return Step::Halt(pa::consent_refusal(ctx));
        }
        let renewal = step!(hcs::call(&state.edge, ctx, &client_ip, "period.free", Some(&json!({"token": token})), hcs::AccountPro::NoAccount).await);
        let renewed = step!(hcs::decode_php(&renewal.raw));
        let ok = renewed.as_ref().is_some_and(|r| {
            !pa::php_empty(pa::get(r, "ok")) && pa::get(r, "state") == Some(&json!("active")) && pa::get(r, "token") == Some(&json!(token))
        });
        if !ok {
            return fail(ctx, "No se pudo actualizar la sesión de Files. Intenta de nuevo.", 503);
        }
        data = renewed.unwrap_or_default();
    }
    let state_ok = pa::get(&data, "state").and_then(Value::as_str).filter(|s| ["choose", "active", "expired"].contains(s)).map(str::to_string);
    let token_ok = pa::get(&data, "token").and_then(Value::as_str).is_some_and(is_period_token);
    let valid = match &state_ok {
        Some(s) => {
            token_ok
                && pa::int(pa::get(&data, "serverNow")).is_some()
                && (s == "choose" || (pa::int(pa::get(&data, "days")).is_some_and(|d| DAYS.contains(&d)) && pa::int(pa::get(&data, "expiresAt")).is_some()))
        }
        None => false,
    };
    if !valid {
        return fail(ctx, "No se pudo verificar el plazo.", 503);
    }
    // Missing or malformed entitlement data is not a confirmed free subscription.
    let sub_ok = match pa::get(&data, "subscription") {
        Some(sub @ (Value::Object(_) | Value::Array(_))) => match pa::get(sub, "tier") {
            Some(Value::String(t)) if t == "free" => true,
            Some(Value::String(t)) if t == "pro" => pa::int(pa::get(sub, "expiresAt")).is_some(),
            _ => false,
        },
        _ => false,
    };
    if !sub_ok {
        return pa::halt(ctx, json!({"ok": false, "code": "subscription_unavailable", "error": "No se pudo verificar la suscripción. Intenta de nuevo."}), 503);
    }
    let Value::Object(map) = &mut data else { return Step::Php };
    let Some(Value::Object(sub)) = map.get_mut("subscription") else { return Step::Php };
    if let Some(ends) = trial_ends {
        sub.insert("trial".into(), json!({"active": ends > now, "endsAt": ends}));
    }
    // Pro granted by an administrator: without a service key there is no grant source (accountProLookup answers none).
    sub.insert("tier".into(), json!("free"));
    sub.insert("expiresAt".into(), Value::Null);
    sub.insert("plan".into(), Value::Null);
    sub.insert("monthlyRequests".into(), json!(0));
    let guest_until = visitor.session.as_ref().map_or(0, |s| s.guest_until);
    if guest_until > 0 {
        sub.insert("expiresAt".into(), json!(0i64.min(guest_until)));
        sub.insert("trial".into(), json!({"active": false}));
    }
    let edge_trial = sub.get("trial").cloned();
    let state_now = state_ok.unwrap_or_default();
    if state_now != "choose" {
        map.insert("state".into(), json!("active"));
        map.insert("expiresAt".into(), json!(now + 20 * 365 * 86400));
    }
    let state_now = map.get("state").and_then(Value::as_str).unwrap_or("").to_string();
    // A delayed 'choose' status must not overwrite an accepted cookie in another tab.
    if post || token.is_empty() || state_now != "choose" {
        let trial_cookie = match trial_ends {
            Some(ends) => json!(ends.max(0)),
            None => {
                let t = edge_trial.as_ref();
                let active = t.map(|t| pa::get(t, "active"));
                match (active, t.and_then(|t| pa::int(pa::get(t, "endsAt")))) {
                    (Some(a), Some(e)) if !pa::php_empty(a) => json!(e),
                    _ => json!(0),
                }
            }
        };
        let payload = json!({
            "kind": "platform-period-v1", "host": visitor.host, "token": map.get("token").cloned().unwrap_or(Value::Null),
            "state": map.get("state").cloned().unwrap_or(Value::Null), "days": map.get("days").cloned().unwrap_or(Value::Null),
            "expiresAt": map.get("expiresAt").cloned().unwrap_or(Value::Null),
            "proExpiresAt": 0, "trialEndsAt": trial_cookie,
        });
        let sealed = step!(pa::seal_php(&visitor.secret, &payload));
        auth::set_cookie(ctx, PERIOD_COOKIE, &sealed, now + 5 * 365 * 86400);
    }
    map.shift_remove("token");
    let Some(Value::Object(sub)) = map.get_mut("subscription") else { return Step::Php };
    // The free month is counted by the server and never shown: only whether the tools are open.
    let trial_active = !pa::php_empty(sub.get("trial").and_then(|t| pa::get(t, "active")));
    sub.insert("trial".into(), json!({"active": trial_active}));
    sub.insert("guest".into(), json!({"active": visitor.guest_active(ctx, now)}));
    map.insert("addons".into(), json!(addons));
    Step::Go(hcs::json_reply(std::mem::take(&mut ctx.out), &data, 200))
}

#[cfg(test)]
pub(super) mod harness;

#[cfg(test)]
mod tests;
