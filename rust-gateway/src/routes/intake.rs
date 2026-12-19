//! `GET/POST /api/intake`, the public side of the signed intake (signed-intake-api.php `intakeServePublic`,
//! core/intake.rs): GET answers the mailbox's public keys and limits; POST takes a browser-encrypted envelope
//! (multipart: `envelope` + `files[]`), 6 per hour per address, Turnstile when enabled, then checks, signs (ML-DSA-87)
//! and stores it.
//!
//! router.php reaches it after the web bootstrap and its `OPTIONS` answer (`gates::router_prelude`). Handed to PHP
//! before anything is counted or written: the shared PostgreSQL store, a data key only PHP reads, a multipart body
//! outside the plain form the page sends (other fields, repeated or unnamed parts, an empty file name, more than
//! `max_file_uploads` files, escapes in the part headers), PHP casts not reproduced (floats), and bodies larger than
//! the 413 limit (PHP answers those).

use serde_json::{json, Map, Value};

use super::{Fut, Route};
use crate::core::intake::{self, Store};
use crate::core::router_steps::head_without_body;
use crate::core::{phpjson, security, turnstile_verify as ts, Ctx, Reply, Step};
use crate::{step, State};

const PATH: &str = "/api/intake";
const LIMIT: usize = intake::MAX_TOTAL + 1_048_576;

pub fn route_for(path: &str) -> Option<Route> {
    (path == PATH).then_some(Route { handler: handle, max_body: LIMIT })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        let head = ctx.method == hyper::Method::HEAD;
        head_without_body(head, serve(state, ctx).await)
    })
}

/// `intakeReply($body, $status)`.
fn reply(mut r: Reply, body: &Value, status: u16) -> Reply {
    r.status = status;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store");
    r.header("X-Content-Type-Options", "nosniff");
    r.body = phpjson::encode(body, phpjson::UNICODE_SLASHES);
    r
}

fn unavailable(ctx: &mut Ctx) -> Step<Reply> {
    Step::Go(reply(std::mem::take(&mut ctx.out), &json!({"ok": false, "error": "El buzón no está disponible ahora. Intenta de nuevo en un momento."}), 503))
}

/* ---------------------------------------------------------------- multipart (PHP's rfc1867, the page's plain form) ---------------------------------------------------------------- */

#[derive(Default)]
struct Form {
    envelope: Option<Vec<u8>>,
    files: Vec<Vec<u8>>,
}

fn boundary(content_type: &str) -> Option<String> {
    let (kind, rest) = content_type.split_once(';')?;
    if !kind.trim().eq_ignore_ascii_case("multipart/form-data") {
        return None;
    }
    let mut found = None;
    for p in rest.split(';') {
        let (k, v) = p.split_once('=')?;
        if k.trim().eq_ignore_ascii_case("boundary") {
            if found.is_some() {
                return None;
            }
            let v = v.trim();
            let v = v.strip_prefix('"').and_then(|x| x.strip_suffix('"')).unwrap_or(v);
            if v.is_empty() || v.len() > 70 || !v.bytes().all(|b| b.is_ascii_alphanumeric() || b"'()+_,-./:=?".contains(&b)) {
                return None;
            }
            found = Some(v.to_string());
        } else {
            return None;
        }
    }
    found
}

/// `name="…"` and `filename="…"` of a plain `Content-Disposition: form-data` header.
fn disposition(value: &str) -> Option<(String, Option<String>)> {
    let mut parts = value.split(';');
    if !parts.next()?.trim().eq_ignore_ascii_case("form-data") {
        return None;
    }
    let (mut name, mut filename) = (None, None);
    for p in parts {
        let (k, v) = p.trim().split_once('=')?;
        let v = v.strip_prefix('"').and_then(|x| x.strip_suffix('"'))?;
        if v.contains(['"', '\\', ';']) {
            return None;
        }
        match k {
            "name" if name.is_none() => name = Some(v.to_string()),
            "filename" if filename.is_none() => filename = Some(v.to_string()),
            _ => return None,
        }
    }
    Some((name?, filename))
}

fn find(hay: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    hay.get(from..)?.windows(needle.len()).position(|w| w == needle).map(|i| i + from)
}

/// The form, or `None` for anything outside what this reproduces.
fn parse_form(ctx: &Ctx) -> Option<Form> {
    let ct = ctx.header("content-type").unwrap_or_default();
    let kind = ct.split([';', ',']).next().unwrap_or("").trim().to_ascii_lowercase();
    if kind != "multipart/form-data" && kind != "application/x-www-form-urlencoded" {
        return Some(Form::default()); // no post handler: $_POST and $_FILES stay empty
    }
    let b = boundary(&ct)?;
    let body = &ctx.body;
    let open = format!("--{b}\r\n");
    if !body.starts_with(open.as_bytes()) {
        return None;
    }
    let delim = format!("\r\n--{b}");
    let mut at = open.len();
    let mut form = Form::default();
    loop {
        let head_end = find(body, b"\r\n\r\n", at)?;
        let head = std::str::from_utf8(&body[at..head_end]).ok()?;
        let mut disp = None;
        for line in head.split("\r\n") {
            let (k, v) = line.split_once(':')?;
            if k.eq_ignore_ascii_case("content-disposition") {
                if disp.is_some() {
                    return None;
                }
                disp = Some(disposition(v.trim())?);
            } else if !k.eq_ignore_ascii_case("content-type") {
                return None;
            }
        }
        let (name, filename) = disp?;
        let start = head_end + 4;
        let end = find(body, delim.as_bytes(), start)?;
        let content = body[start..end].to_vec();
        match (name.as_str(), filename) {
            ("envelope", None) if form.envelope.is_none() => form.envelope = Some(content),
            ("files[]", Some(f)) if !f.is_empty() && form.files.len() < 20 => form.files.push(content),
            _ => return None,
        }
        at = end + delim.len();
        match body.get(at..at + 2) {
            Some(b"\r\n") => at += 2,
            Some(b"--") => {
                let tail = &body[at + 2..];
                return (tail.is_empty() || tail == b"\r\n").then_some(form);
            }
            _ => return None,
        }
    }
}

/* ---------------------------------------------------------------- serve ---------------------------------------------------------------- */

async fn serve(_state: &State, ctx: &mut Ctx) -> Step<Reply> {
    let method = ctx.method.as_str().to_string();
    if method != "GET" && method != "POST" {
        return Step::Go(reply(std::mem::take(&mut ctx.out), &json!({"ok": false, "error": "Método no permitido"}), 405));
    }
    let mut store = step!(Store::open(ctx));
    if method == "GET" {
        return match store.public().await {
            Ok(public) => {
                let mut m = Map::new();
                m.insert("ok".into(), json!(true));
                m.extend(public);
                Step::Go(reply(std::mem::take(&mut ctx.out), &Value::Object(m), 200))
            }
            Err(_) => unavailable(ctx),
        };
    }

    // Everything the request carries is read before the rate limit counts it.
    let Some(form) = parse_form(ctx) else { return Step::Php };
    let env = match form.envelope.as_deref().map(phpjson::decode).unwrap_or(Ok(None)) {
        Ok(v) => v,
        Err(_) => return Step::Php,
    };
    let env = env.filter(|e| phpjson::is_array(e) && phpjson::get(e, "v").map(crate::core::router_steps::php_intval).unwrap_or(0) == 2);
    let token = match &env {
        Some(e) => match phpjson::strval(phpjson::get(e, "turnstileToken")) {
            Ok(t) => t,
            Err(_) => return Step::Php,
        },
        None => String::new(),
    };
    let cfg = step!(ts::config(ctx));
    let verdict = step!(ts::local_verdict(ctx, &cfg, &token));

    let rate = step!(security::rate_allow_sliding(ctx, "intake_submit", 6, 3600, None));
    if !rate.allowed {
        ctx.out.header("Retry-After", rate.retry_after.to_string());
        return Step::Go(reply(std::mem::take(&mut ctx.out), &json!({"ok": false, "code": "rate_limited", "error": "Demasiados envíos desde esta conexión. Espera un poco."}), 429));
    }
    let Some(env) = env else {
        return Step::Go(reply(std::mem::take(&mut ctx.out), &json!({"ok": false, "error": "Falta el sobre cifrado. Recarga la página."}), 400));
    };
    if cfg.enabled {
        let success = match verdict {
            Some(v) => v,
            None => {
                let ip = step!(security::client_ip(ctx));
                ts::ask(ts::SITEVERIFY, &ts::form(&cfg, &token, &ip)).await
            }
        };
        if !success {
            return Step::Go(reply(std::mem::take(&mut ctx.out), &json!({"ok": false, "code": "turnstile", "error": "Completa la verificación de Cloudflare antes de enviar."}), 403));
        }
    }
    for f in &form.files {
        if f.len() > intake::MAX_FILE + intake::TAG {
            return Step::Go(reply(std::mem::take(&mut ctx.out), &json!({"ok": false, "error": "Un archivo pasa de 10 MB."}), 400));
        }
    }
    let e = match intake::check_envelope(&store, &env, &form.files) {
        Ok(e) => e,
        Err((status, error)) => return Step::Go(reply(std::mem::take(&mut ctx.out), &json!({"ok": false, "error": error}), status)),
    };
    match store.store(&e, crate::core::auth::now()).await {
        Ok(Ok(receipt)) => Step::Go(reply(std::mem::take(&mut ctx.out), &json!({"ok": true, "receipt": receipt}), 200)),
        Ok(Err((status, error))) => Step::Go(reply(std::mem::take(&mut ctx.out), &json!({"ok": false, "error": error}), status)),
        Err(_) => unavailable(ctx),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn boundary_and_disposition() {
        assert_eq!(boundary("multipart/form-data; boundary=----abc").as_deref(), Some("----abc"));
        assert_eq!(boundary("multipart/form-data; boundary=\"x y\""), None);
        assert_eq!(boundary("application/json"), None);
        assert_eq!(disposition("form-data; name=\"files[]\"; filename=\"a.bin\""), Some(("files[]".into(), Some("a.bin".into()))));
        assert_eq!(disposition("form-data; name=\"a\\\"b\""), None);
    }
}
