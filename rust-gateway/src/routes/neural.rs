//! `/api/neural/estado` (GET), `/api/neural/sesion` (POST) and `/api/neural/webhook` (POST, GitHub HMAC), moved from
//! `hashcod-neural.php` + `neural-net.php`: the mini neural network of the dashboards.
//!
//! router.php runs `platformPeriodGuard(false)` before estado and sesion (the webhook is exempt: it is authenticated by
//! its own signature), then `pqaRequirePermitForMutation`, then the controller (no `securityBootstrap`; it checks the
//! IP ban itself). With the shared store enabled, PHP answers.

use serde_json::{json, Map, Value};

use super::{Fut, Route};
use crate::core::env::shared_kv_enabled;
use crate::core::neural;
use crate::core::phpjson::{self, NeedsPhp};
use crate::core::{auth, gates, pqa_permit, security, Ctx, Reply, Step};
use crate::{step, State};

pub fn route_for(path: &str) -> Option<Route> {
    matches!(path, "/api/neural/estado" | "/api/neural/sesion" | "/api/neural/webhook").then_some(Route { handler: handle, max_body: 1 << 20 })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        let path = ctx.path.clone();
        if path != "/api/neural/webhook" {
            step!(gates::platform_period_guard(state, ctx, false, true).await);
        }
        step!(pqa_permit::require_for_mutation(ctx, &path));
        serve(ctx, auth::now())
    })
}

/// The lower-cased request headers as the controller builds them from `$_SERVER['HTTP_*']`.
fn header(ctx: &Ctx, name: &str) -> Option<String> {
    let var = format!("HTTP_{}", name.to_ascii_uppercase().replace('-', "_"));
    security::php_server_var(ctx, &var)
}

/// `neuralSameOrigin($h)`.
fn same_origin(ctx: &Ctx) -> bool {
    let site = phpjson::trim(&header(ctx, "sec-fetch-site").unwrap_or_default()).to_ascii_lowercase();
    if !["", "same-origin", "same-site", "none"].contains(&site.as_str()) {
        return false;
    }
    let origin = header(ctx, "origin").unwrap_or_default();
    let origin = phpjson::trim(&origin);
    if origin.is_empty() {
        return true;
    }
    let host = match header(ctx, "x-forwarded-host") {
        Some(h) => h,
        None => header(ctx, "host").unwrap_or_default(),
    };
    let host = crate::core::same_origin::strip_list_tail(&phpjson::trim(&host).to_ascii_lowercase());
    let Some((_, Some(o_host), port)) = auth::parse_url_parts(origin.as_bytes()) else { return false };
    if o_host.is_empty() || o_host == b"0" {
        return false; // !empty($o['host'])
    }
    let mut actual = String::from_utf8_lossy(&o_host).into_owned();
    if let Some(p) = port {
        actual.push_str(&format!(":{p}"));
    }
    actual.to_ascii_lowercase() == host
}

/// `platformPeriodActive()` and the days of the signed period cookie (what the sesion route records).
fn period(ctx: &Ctx, now: i64) -> Step<(bool, i64)> {
    let data = step!(auth::period_data(ctx));
    let days = match data.as_ref().and_then(|d| phpjson::get(d, "days")) {
        None => 0,
        v => match phpjson::intval(v) {
            Ok(n) => n,
            Err(NeedsPhp) => return Step::Php,
        },
    };
    if !step!(auth::auth_ok(ctx)) {
        return Step::Go((false, days));
    }
    if step!(guest_active(ctx, now)) {
        return Step::Go((true, days));
    }
    let active = data.as_ref().is_some_and(|d| {
        phpjson::get(d, "state").and_then(Value::as_str) == Some("active")
            && phpjson::get(d, "days").and_then(Value::as_i64).is_some_and(|n| [10, 20, 30, 60].contains(&n))
            && phpjson::get(d, "expiresAt").and_then(Value::as_i64).is_some_and(|e| e > now)
            && phpjson::get(d, "token").and_then(Value::as_str).is_some_and(|t| !t.is_empty())
    });
    Step::Go((active, days))
}

/// `guestActive()` (platform-invite-lib.php).
fn guest_active(ctx: &Ctx, now: i64) -> Step<bool> {
    let raw = crate::core::same_origin::php_cookie(ctx, "hashcod_guest_v1").unwrap_or_default();
    if raw.is_empty() {
        return Step::Go(false);
    }
    let secret = step!(auth::access_secret(&ctx.env));
    let Some(data) = secret.open(&raw) else { return Step::Go(false) };
    let host_ok = match phpjson::strval(phpjson::get(&data, "host")) {
        Ok(h) => h == auth::host(ctx),
        Err(NeedsPhp) => return Step::Php,
    };
    Step::Go(phpjson::get(&data, "kind").and_then(Value::as_str) == Some("guest-v1") && host_ok && phpjson::get(&data, "expiresAt").and_then(Value::as_i64).is_some_and(|e| e > now))
}

fn gmdate_c(t: i64) -> String {
    chrono::DateTime::from_timestamp(t, 0).map(|d| d.format("%Y-%m-%dT%H:%M:%S+00:00").to_string()).unwrap_or_default()
}

fn err(status: u16, e: &str) -> (u16, Value) {
    (status, json!({"ok": false, "error": e}))
}

/// The controller itself (what PHP runs once router.php's guards let the request through).
pub(crate) fn serve(ctx: &mut Ctx, now: i64) -> Step<Reply> {
    if shared_kv_enabled() {
        return Step::Php;
    }
    let route = ctx.path.strip_prefix("/api/neural/").unwrap_or("").to_string();
    let method = ctx.method.as_str().to_ascii_uppercase();
    let body: Vec<u8> = ctx.body[..ctx.body.len().min(70000)].to_vec();

    // Everything that could need PHP, decided before the first counter or file changes.
    let topo = if neural::enabled() {
        match neural::topology(ctx) {
            Ok(t) => Some(t),
            Err(NeedsPhp) => return Step::Php,
        }
    } else {
        None
    };
    let mut input: Option<Value> = None;
    match route.as_str() {
        "estado" if method == "GET" => {
            for (ns, key) in [("neural", "model"), ("neural", "ctx")] {
                if neural::check_doc(ctx, ns, key).is_err() {
                    return Step::Php;
                }
            }
        }
        "sesion" if method == "POST" && body.len() <= 4096 => {
            input = match phpjson::decode(&body) {
                Ok(v) => v.filter(phpjson::is_array),
                Err(NeedsPhp) => return Step::Php,
            };
            if let Some(d) = &input {
                for k in ["acciones", "ejecuciones", "errores", "latencia_ms"] {
                    if !matches!(phpjson::get(d, k), None | Some(Value::Number(_))) {
                        return Step::Php;
                    }
                }
                let mut docs = vec![("neural", "model".to_string()), ("neural", "ctx".to_string())];
                for k in ["sid", "prev"] {
                    if let Some(Value::String(s)) = phpjson::get(d, k) {
                        docs.push(("neural-sess", s.clone()));
                    }
                }
                for (ns, key) in docs {
                    if neural::check_doc(ctx, ns, &key).is_err() {
                        return Step::Php;
                    }
                }
            }
        }
        "webhook" if method == "POST" => {
            if phpjson::decode(&body).is_err() || neural::check_doc(ctx, "neural", "ctx").is_err() {
                return Step::Php;
            }
            let delivery: String = header(ctx, "x-neural-delivery").unwrap_or_default().chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-').collect();
            if neural::check_doc(ctx, "neural-dlv", &delivery.chars().take(60).collect::<String>()).is_err() {
                return Step::Php;
            }
        }
        _ => {}
    }
    let period = if route == "sesion" { step!(period(ctx, now)) } else { (false, 0) };
    let secret = if route == "webhook" {
        match ctx.env.secret("HASHCOD_NEURAL_WEBHOOK_SECRET") {
            Ok(s) => s,
            Err(_) => return Step::Php,
        }
    } else {
        String::new()
    };
    let ip = step!(security::client_ip(ctx));
    if step!(security::ip_is_banned(ctx, &ip)) {
        let mut r = std::mem::take(&mut ctx.out);
        r.status = 403;
        r.header("Content-Type", "application/json");
        r.body = b"{\"ok\":false}".to_vec();
        return Step::Go(r);
    }

    let outcome = handle_route(ctx, &route, &method, &body, input, period, &secret, &ip, topo.as_ref(), now);
    let (status, payload) = match outcome {
        Ok(Some(o)) => o,
        Ok(None) => return Step::Php,
        Err(NeedsPhp) => return Step::Php,
    };
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store");
    r.header("X-Content-Type-Options", "nosniff");
    r.body = phpjson::encode(&payload, phpjson::UNICODE);
    Step::Go(r)
}

/// `neuralHandle($req, $rate)`: `Ok(None)` where a shared step needs PHP.
#[allow(clippy::too_many_arguments)]
fn handle_route(ctx: &Ctx, route: &str, method: &str, body: &[u8], input: Option<Value>, period: (bool, i64), secret: &str, ip: &str, topo: Option<&neural::Topology>, now: i64) -> Result<Option<(u16, Value)>, NeedsPhp> {
    let Some(topo) = topo else { return Ok(Some(err(404, "disabled"))) };
    let rate = |bucket: &str, limit: u32, window: u64| -> Option<bool> {
        match security::rate_allow_sliding(ctx, bucket, limit, window, Some(ip)) {
            Step::Go(r) => Some(r.allowed),
            _ => None,
        }
    };
    macro_rules! rate {
        ($b:expr, $l:expr, $w:expr) => {
            match rate($b, $l, $w) {
                Some(a) => a,
                None => return Ok(None),
            }
        };
    }
    let gmdate = gmdate_c(now);
    match route {
        "estado" => {
            if method != "GET" {
                return Ok(Some(err(405, "method")));
            }
            if !rate!("neural_read", 60, 60) {
                return Ok(Some(err(429, "rate_limited")));
            }
            let mut out = Map::new();
            out.insert("ok".into(), json!(true));
            out.extend(neural::status(ctx, topo, now)?);
            Ok(Some((200, Value::Object(out))))
        }
        "sesion" => {
            if method != "POST" {
                return Ok(Some(err(405, "method")));
            }
            if !same_origin(ctx) {
                return Ok(Some(err(403, "origin")));
            }
            if body.len() > 4096 {
                return Ok(Some(err(413, "too_large")));
            }
            if !rate!("neural_pulse", 40, 60) {
                return Ok(Some(err(429, "rate_limited")));
            }
            let Some(mut d) = input else { return Ok(Some(err(400, "json"))) };
            let sid = phpjson::strval(phpjson::get(&d, "sid")).unwrap_or_default();
            let tipo = phpjson::strval(phpjson::get(&d, "tipo")).unwrap_or_default();
            let sid_ok = phpjson::dollar_match(&sid, |s| (16..=32).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)));
            if !sid_ok || !(tipo == "hb" || tipo == "bye") {
                return Ok(Some(err(400, "invalid")));
            }
            if let Value::Object(m) = &mut d {
                m.insert("periodo_activo".into(), json!(period.0));
                m.insert("periodo_dias".into(), json!(period.1));
            } else {
                return Ok(None); // a JSON list: PHP adds string keys to it
            }
            let can_train = rate!("neural_train", 10, 3600);
            let mut trained = false;
            if let Some(Value::String(prev)) = phpjson::get(&d, "prev") {
                if !phpjson::empty(phpjson::get(&d, "prev")) && *prev != sid && can_train {
                    trained = neural::dropped(ctx, topo, prev, now, &gmdate)?;
                }
            }
            if tipo == "bye" && !can_train {
                neural::pulse(ctx, topo, &sid, "hb", &d, now, &gmdate)?;
                return Ok(Some((200, json!({"ok": true, "learned": false}))));
            }
            let r = neural::pulse(ctx, topo, &sid, &tipo, &d, now, &gmdate)?;
            Ok(Some((200, json!({"ok": true, "learned": trained || r}))))
        }
        "webhook" => {
            if method != "POST" {
                return Ok(Some(err(405, "method")));
            }
            if secret.is_empty() {
                return Ok(Some(err(404, "disabled")));
            }
            if body.len() > 65536 {
                return Ok(Some(err(413, "too_large")));
            }
            if !rate!("neural_webhook", 30, 60) {
                return Ok(Some(err(429, "rate_limited")));
            }
            let ts = phpjson::intval_str(&header(ctx, "x-neural-timestamp").unwrap_or_default()).unwrap_or(0);
            if !neural::verify_webhook(body, &header(ctx, "x-neural-signature").unwrap_or_default(), secret, ts, now) {
                return Ok(Some(err(401, "signature")));
            }
            let delivery: String = header(ctx, "x-neural-delivery").unwrap_or_default().chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-').collect();
            if delivery.is_empty() {
                return Ok(Some(err(400, "delivery")));
            }
            let key: String = delivery.chars().take(60).collect();
            let mut fresh = false;
            neural::update(ctx, "neural-dlv", &key, |d| {
                if d.is_some() {
                    return Ok(None);
                }
                fresh = true;
                Ok(Some(json!({"at": now})))
            })?;
            if !fresh {
                return Ok(Some((200, json!({"ok": true, "duplicate": true}))));
            }
            let e = phpjson::decode(body)?.filter(phpjson::is_array);
            let event = e.as_ref().map(|e| phpjson::strval(phpjson::get(e, "event")).unwrap_or_default()).unwrap_or_default();
            let counts = if event == "push" {
                e.as_ref().and_then(|e| phpjson::get(e, "ref")).and_then(Value::as_str) == Some("refs/heads/main")
            } else {
                event == "pull_request" && !phpjson::empty(e.as_ref().and_then(|e| phpjson::get(e, "merged")))
            };
            if counts {
                neural::note_repo_event(ctx, now)?;
            }
            Ok(Some((200, json!({"ok": true, "counted": counts}))))
        }
        _ => Ok(Some(err(404, "route"))),
    }
}
