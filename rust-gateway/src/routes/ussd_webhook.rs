//! `POST /ussd` (platform-ussd-lib.php `ussdWebhookServe`) and `POST /sms` (platform-sms-lib.php `smsWebhookServe`),
//! docs/USSD.md: the operator's aggregator and the «SMS Gateway for Android» app call them server to server.
//!
//! router.php answers both right after TRACE and the isolated-host checks, before the VPN gate and every other gate, with
//! no session, CSRF or security bootstrap: the handler runs those first steps itself (`routes::self_prelude`).
//!
//! Left to PHP, decided before any rate counter moves: the shared PostgreSQL store (the USSD records, the SMS «seen»
//! list and the journal live there), a form body or query `parse_str` would read with array keys, and any case
//! core/ussd_webhook.rs's dry run cannot answer as PHP would (a PIN hash only `password_verify` reads, a journal or
//! budget file PHP's `json_decode` reads differently).

use std::time::Duration;

use serde_json::{json, Value};

use super::{Fut, Route};
use crate::core::env::shared_kv_enabled;
use crate::core::raas_php as php;
use crate::core::ussd_webhook::{self as uw, Unavailable};
use crate::core::{auth, gates, http_out, raas, security, Ctx, Reply, Step};
use crate::{step, State};

/// `file_get_contents('php://input', …, 8193)` / `16385`: what PHP reads of each body.
const USSD_READ: usize = 8193;
const SMS_READ: usize = 16385;

pub fn route_for(path: &str) -> Option<Route> {
    if path.starts_with("//") {
        return None;
    }
    match gates::sync_path(path).as_str() {
        "/ussd" => Some(Route { handler: handle_ussd, max_body: USSD_READ }),
        "/sms" => Some(Route { handler: handle_sms, max_body: SMS_READ }),
        _ => None,
    }
}

/// Both run router.php's steps before them themselves.
pub fn self_prelude(path: &str) -> bool {
    route_for(path).is_some()
}

fn handle_ussd<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        let head = ctx.method.as_str() == "HEAD";
        step!(first_steps(ctx));
        head_cut(head, ussd(ctx, auth::now()))
    })
}

fn handle_sms<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        let head = ctx.method.as_str() == "HEAD";
        step!(first_steps(ctx));
        head_cut(head, sms(ctx, auth::now()).await)
    })
}

/// PHP's built-in server sends no body to HEAD.
fn head_cut(head: bool, step: Step<Reply>) -> Step<Reply> {
    let cut = |mut r: Reply| {
        if head {
            r.body.clear();
        }
        r
    };
    match step {
        Step::Go(r) => Step::Go(cut(r)),
        Step::Halt(r) => Step::Halt(cut(r)),
        Step::Php => Step::Php,
    }
}

/// router.php before `/ussd` and `/sms`: the isolated hosts and TRACE.
fn first_steps(ctx: &mut Ctx) -> Step<()> {
    step!(gates::project_hosts(ctx));
    if ctx.path.starts_with("//") {
        return Step::Php;
    }
    if let Some(reply) = gates::trace(ctx) {
        return Step::Halt(reply);
    }
    Step::Go(())
}

/* ------------------------------------------------------------ /ussd ------------------------------------------------------------ */

/// `$send($body, $status)` of `ussdWebhookServe`.
fn text(ctx: &mut Ctx, body: &str, status: u16) -> Step<Reply> {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.header("Content-Type", "text/plain; charset=utf-8");
    r.header("Cache-Control", "no-store");
    r.header("X-Content-Type-Options", "nosniff");
    r.body = body.as_bytes().to_vec();
    Step::Go(r)
}

/// What the body asks for, once it is read: an answer that needs no lookup, or a phone and a text.
enum UssdInput {
    Answer(&'static str),
    Ask { phone: String, text: String },
}

/// The body as `ussdWebhookServe` reads it (JSON or form), up to the checks of the phone and the text.
fn ussd_input(ctx: &Ctx) -> Step<UssdInput> {
    if ctx.body.len() > 8192 {
        return Step::Go(UssdInput::Answer("END Peticion demasiado grande."));
    }
    let content_type = ctx.header("content-type").unwrap_or_default().to_lowercase();
    let (phone_raw, text_raw) = if content_type.contains("application/json") {
        let decoded = step!(php::decode(&ctx.body));
        let input = decoded.filter(|v| v.is_object() || v.is_array());
        (uw::scalar_string(php::get(input.as_ref(), "phoneNumber")), uw::scalar_string(php::get(input.as_ref(), "text")))
    } else {
        let raw = String::from_utf8_lossy(&ctx.body).into_owned();
        if std::str::from_utf8(&ctx.body).is_err() || uw::query_unusual(&raw) {
            return Step::Php;
        }
        let form = crate::core::parse_query(&raw);
        (form.get("phoneNumber").cloned(), form.get("text").cloned())
    };
    let phone = phone_raw.and_then(|p| uw::phone(&p, true));
    let text = text_raw.map(|t| uw::trim(&t).to_string()).unwrap_or_default();
    let Some(phone) = phone else { return Step::Go(UssdInput::Answer("END Numero no valido.")) };
    if text.len() > 64 || !text.bytes().all(|b| b.is_ascii_digit() || b == b'*' || b == b'#') {
        return Step::Go(UssdInput::Answer("END Opcion no valida."));
    }
    Step::Go(UssdInput::Ask { phone, text })
}

fn per_phone_ip(phone: &str) -> String {
    format!("p{}", &php::sha256_hex(phone.as_bytes())[..24])
}

pub(crate) fn ussd(ctx: &mut Ctx, now: i64) -> Step<Reply> {
    if ctx.method.as_str() != "POST" {
        ctx.out.header("Allow", "POST");
        return text(ctx, "END Metodo no permitido.", 405);
    }
    if uw::query_unusual(&ctx.query) {
        return Step::Php;
    }
    if !uw::authorized(ctx) {
        return text(ctx, "END No autorizado.", 401);
    }
    // Everything only PHP can answer, decided before the first rate counter moves.
    if shared_kv_enabled() || !raas::stores_reachable() {
        return Step::Php;
    }
    let app = ctx.env.app_dir.clone();
    let input = step!(ussd_input(ctx));
    let key = match &input {
        UssdInput::Ask { phone, text } => {
            let key = step!(php::access_key(&ctx.env));
            let _ = step!(uw::respond(&app, &key, phone, text, now, false));
            Some(key)
        }
        UssdInput::Answer(_) => None,
    };

    let rate = step!(security::rate_allow_sliding(ctx, "ussd_webhook", 600, 60, None));
    if !rate.allowed {
        return text(ctx, "END Servicio ocupado. Intenta de nuevo.", 429);
    }
    let (phone, text_in) = match input {
        UssdInput::Answer(a) => return text(ctx, a, 200),
        UssdInput::Ask { phone, text } => (phone, text),
    };
    let per_phone = step!(security::rate_allow_sliding(ctx, "ussd_phone", 30, 600, Some(&per_phone_ip(&phone))));
    if !per_phone.allowed {
        return text(ctx, "END Demasiados intentos. Intenta mas tarde.", 200);
    }
    match step!(uw::respond(&app, &key.expect("asked"), &phone, &text_in, now, true)) {
        Ok(answer) => text(ctx, &answer, 200),
        Err(Unavailable) => text(ctx, "END Servicio no disponible. Intenta mas tarde.", 200),
    }
}

/* ------------------------------------------------------------ /sms ------------------------------------------------------------ */

/// `$send($body, $status)` of `smsWebhookServe` (`json_encode` with default flags).
fn json_reply(ctx: &mut Ctx, body: Value, status: u16) -> Step<Reply> {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store");
    r.header("X-Content-Type-Options", "nosniff");
    r.body = php::encode(&body, php::DEFAULT).into_bytes();
    Step::Go(r)
}

/// What the signed body asks for once checked: an answer that needs no lookup, or a message to answer.
enum SmsInput {
    Answer(Value, u16),
    Message { id: String, phone: String, msg: String },
}

/// `mb_substr($s, 0, 160)` of a UTF-8 string.
fn first_chars(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

fn sms_input(ctx: &Ctx, key: &str, now: i64) -> Step<SmsInput> {
    if ctx.body.len() > 16384 {
        return Step::Go(SmsInput::Answer(json!({"ok": false, "error": "too_large"}), 413));
    }
    let ts = gates::server_var(ctx, "HTTP_X_TIMESTAMP").unwrap_or_default();
    let sig = gates::server_var(ctx, "HTTP_X_SIGNATURE").unwrap_or_default();
    if !uw::sms_signature_ok(&ctx.body, &ts, &sig, key, now) {
        return Step::Go(SmsInput::Answer(json!({"ok": false, "error": "signature"}), 401));
    }
    let decoded = step!(php::decode(&ctx.body)).filter(|v| v.is_object() || v.is_array());
    let payload = php::get(decoded.as_ref(), "payload").filter(|p| p.is_object() || p.is_array()).cloned();
    let ignored = |what: &str| Step::Go(SmsInput::Answer(json!({"ok": true, "ignored": what}), 200));
    let (Some(input), Some(p)) = (decoded.as_ref(), payload.as_ref()) else { return ignored("event") };
    if php::get(Some(input), "event").map_or(true, |e| e != &Value::String("sms:received".into())) {
        // `($in['event'] ?? '') !== 'sms:received'`
        return ignored("event");
    }
    let id_value = match php::get(Some(input), "id").filter(|v| !v.is_null()) {
        Some(v) => Some(v),
        None => php::get(Some(p), "messageId").filter(|v| !v.is_null()),
    };
    let id = id_value.and_then(uw::string_cast).unwrap_or_default();
    let phone = uw::sms_sender(php::get(Some(p), "sender"));
    let msg = match php::get(Some(p), "message") {
        Some(Value::String(m)) => first_chars(m, 160),
        _ => String::new(),
    };
    match phone {
        Some(phone) if !id.is_empty() => Step::Go(SmsInput::Message { id, phone, msg }),
        _ => ignored("sender"),
    }
}

pub(crate) async fn sms(ctx: &mut Ctx, now: i64) -> Step<Reply> {
    if ctx.method.as_str() != "POST" {
        ctx.out.header("Allow", "POST");
        return json_reply(ctx, json!({"ok": false, "error": "method"}), 405);
    }
    let key = php::getenv("SMS_WEBHOOK_SECRET");
    if key.is_empty() {
        return json_reply(ctx, json!({"ok": false, "error": "not_configured"}), 503);
    }
    // Everything only PHP can answer, decided before the first rate counter moves.
    if shared_kv_enabled() || !raas::stores_reachable() {
        return Step::Php;
    }
    let app = ctx.env.app_dir.clone();
    let input = step!(sms_input(ctx, &key, now));
    let access = match &input {
        SmsInput::Message { phone, msg, .. } => {
            let access = step!(php::access_key(&ctx.env));
            step!(uw::sms_seen_readable(&app));
            let _ = step!(uw::sms_respond(&app, &access, phone, msg, now, false));
            Some(access)
        }
        SmsInput::Answer(..) => None,
    };

    let rate = step!(security::rate_allow_sliding(ctx, "sms_webhook", 120, 60, None));
    if !rate.allowed {
        return json_reply(ctx, json!({"ok": false, "error": "busy"}), 429);
    }
    let (id, phone, msg) = match input {
        SmsInput::Answer(body, status) => return json_reply(ctx, body, status),
        SmsInput::Message { id, phone, msg } => (id, phone, msg),
    };
    let unavailable = |ctx: &mut Ctx| json_reply(ctx, json!({"ok": false, "error": "unavailable"}), 200);
    match step!(uw::sms_first_time(&app, &id, now)) {
        Ok(true) => {}
        Ok(false) => return json_reply(ctx, json!({"ok": true, "ignored": "duplicate"}), 200),
        Err(Unavailable) => return unavailable(ctx),
    }
    let per_phone = step!(security::rate_allow_sliding(ctx, "sms_phone", 10, 3600, Some(&per_phone_ip(&phone))));
    if !per_phone.allowed {
        return json_reply(ctx, json!({"ok": true, "ignored": "rate"}), 200);
    }
    let answer = match step!(uw::sms_respond(&app, &access.expect("asked"), &phone, &msg, now, true)) {
        Ok(a) => a,
        Err(Unavailable) => return unavailable(ctx),
    };
    let replied = send(&phone, &answer).await;
    json_reply(ctx, json!({"ok": true, "replied": replied}), 200)
}

/// `smsSend($to, $text)`: POST {base}/messages with Basic auth, HTTPS only, 5 s to connect, 12 s in all.
async fn send(to: &str, text: &str) -> bool {
    let Some((url, user, pass, body)) = uw::sms_request(to, text) else { return false };
    let headers = [
        ("Authorization", http_out::basic_auth(&user, &pass)),
        ("Content-Type", "application/json".to_string()),
        ("Accept", "application/json".to_string()),
    ];
    match http_out::request(hyper::Method::POST, &url, &headers, Some(body), Duration::from_secs(5), Duration::from_secs(12), usize::MAX, true).await {
        Some(a) => (200..300).contains(&a.status),
        None => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths() {
        assert!(route_for("/ussd").is_some() && route_for("/l8/sms").is_some() && route_for("/L8-codespace/ussd").is_some());
        assert!(route_for("/ussd/").is_none() && route_for("//ussd").is_none() && route_for("/api/ussd").is_none());
        assert!(self_prelude("/sms"));
    }
}
