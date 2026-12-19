//! `/api/policy-consent` (GET status, POST acceptance), moved from `policy-consent-api.php`.
//!
//! `Step::Php` (before any side effect) for a signed-in account while a service key is configured: PHP then keeps the
//! acceptance in step with the account (`policyConsentSyncAccount`, its cache and GoTrue), which Rust does not reach.

use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::core::platform_access::{self as pa, Visitor};
use crate::core::{auth, hcs, security, Ctx, Reply, Step};
use crate::{step, State};

pub const PATH: &str = "/api/policy-consent";

pub fn route_for(path: &str) -> Option<super::Route> {
    (path == PATH).then_some(super::Route { handler: handle, max_body: 512 })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> super::Fut<'a> {
    Box::pin(run(state, ctx))
}

fn fail<T>(ctx: &Ctx, error: &str, status: u16) -> Step<T> {
    pa::halt(ctx, json!({"ok": false, "error": error}), status)
}

/// `mldsaUa()`: the first 32 hex characters of sha256(User-Agent).
pub fn ua_hash(ctx: &Ctx) -> String {
    let ua = pa::server_var(ctx, "HTTP_USER_AGENT").unwrap_or_default();
    Sha256::digest(ua.as_bytes()).iter().map(|b| format!("{b:02x}")).collect::<String>()[..32].to_string()
}

/// `policyConsentClientHash($ip)`: `hash_hmac('sha256', 'policy-consent|' . $ip, mldsaAccessSecret())`.
fn client_hash(key: &[u8], ip: &str) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(key).expect("any key length works");
    mac.update(format!("policy-consent|{ip}").as_bytes());
    mac.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect()
}

async fn run(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    let now = auth::now();
    let method = ctx.method.as_str().to_ascii_uppercase();
    let post = method == "POST";

    let visitor = step!(Visitor::read(ctx));
    if visitor.session.is_some() && visitor.has_admin_key {
        return Step::Php; // policyConsentSyncAccount / policyConsentSaveToAccount: PHP's cache and GoTrue
    }
    let version = step!(pa::policy_version(ctx));
    let client_ip = step!(security::client_ip(ctx));
    if post {
        if let Step::Php = hcs::body(ctx) {
            return Step::Php;
        }
    }

    if method != "GET" && !post {
        return fail(ctx, "Method not allowed.", 405);
    }
    if (post || pa::server_var(ctx, "HTTP_ORIGIN").is_some()) && !auth::origin_allowed(ctx) {
        return fail(ctx, "Same-origin request required.", 403);
    }
    if pa::cross_site(ctx) {
        return fail(ctx, "Same-origin request required.", 403);
    }
    if pa::content_length(ctx) > 512 {
        return fail(ctx, "Request too large.", 413);
    }
    step!(pa::bootstrap_status(ctx));
    // policyConsentSyncAccount(): without a session or without a service key it does nothing.
    let existing = pa::consent_data(ctx, &visitor.secret, &visitor.host, &version);

    if !post {
        let accepted_at = existing.as_ref().map_or(Value::Null, |c| json!(c.accepted_at));
        return Step::Go(std::mem::take(&mut ctx.out).hcs_json(&json!({"ok": true, "accepted": existing.is_some(), "version": version, "acceptedAt": accepted_at}), 200));
    }

    let body = step!(hcs::body(ctx));
    if pa::get(&body, "accept") != Some(&json!(true)) || pa::get(&body, "version") != Some(&json!(version)) {
        return fail(ctx, "Acepta la versión vigente de las Políticas de uso y privacidad.", 400);
    }
    // A valid receipt is already on file for this browser: keep it, never append duplicates.
    if let Some(c) = existing {
        return Step::Go(std::mem::take(&mut ctx.out).hcs_json(&json!({"ok": true, "accepted": true, "version": version, "acceptedAt": c.accepted_at}), 200));
    }
    let payload = json!({
        "version": version,
        "client": client_hash(visitor.secret.key_bytes(), &client_ip),
        "agent": ua_hash(ctx),
        "host": visitor.host,
    });
    let response = step!(hcs::call(&state.edge, ctx, &client_ip, "policy.consent", Some(&payload), hcs::AccountPro::NoAccount).await);
    let data = step!(hcs::decode_php(&response.raw));
    // Fail closed: without a stored receipt there is no evidence, so no cookie and no access.
    let receipt = data.as_ref().filter(|d| !pa::php_empty(pa::get(d, "ok"))).and_then(|d| pa::get(d, "receipt")).and_then(Value::as_str).filter(|r| pa::is_receipt(r));
    let accepted_at = data.as_ref().and_then(|d| pa::int(pa::get(d, "acceptedAt")));
    let (Some(receipt), Some(accepted_at)) = (receipt, accepted_at) else {
        let status = if response.status >= 400 { response.status } else { 503 };
        return fail(ctx, "No se pudo guardar tu aceptación. Intenta de nuevo.", status);
    };
    let receipt = receipt.to_string();
    pa::issue_consent_cookie(ctx, &visitor.secret, &visitor.host, &version, &receipt, accepted_at, now);
    // Signed in: PHP would also keep it on the account, but only with a service key (handed to PHP above).
    Step::Go(std::mem::take(&mut ctx.out).hcs_json(&json!({"ok": true, "accepted": true, "version": version, "acceptedAt": accepted_at}), 200))
}

#[cfg(test)]
mod tests;
