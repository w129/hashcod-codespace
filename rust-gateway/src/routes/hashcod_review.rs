//! `/api/hashcod-review` and its public read-only routes `/api/hashcod-review/verify` and `/api/hashcod-review/revoked`,
//! moved from `hashcod-review.php`.
//!
//! - verify / revoked: router.php answers them right after the sibling-origin check, with `REQUEST_URI` rewritten to
//!   `/api/admin-device/status` (no query): GET only, `securityBootstrap('api')`, then the review backend
//!   (`POST https://hashcod-review-backend-production.up.railway.app/v1/review`, `{action, id}`) and its answer as it came,
//!   without its `owner`.
//! - `/api/hashcod-review` (background controller): the request-review tool of the admin dashboard. Everything in it needs
//!   the administrator; without a desktop bridge and from outside the admin network PHP answers 403 `admin_required` after
//!   the period guard and the bootstrap, which Rust reproduces.
//!
//! `Step::Php`: any request that may come from the administrator (the admin session only PHP opens), an `id` given as an
//! array or not UTF-8, and a backend answer serde_json cannot read as PHP does (after the call: PHP calls again).

use std::time::Duration;

use serde_json::{json, Value};

use super::{Fut, Route};
use crate::core::outbound::{self, Call, Fail};
use crate::core::platform_access as pa;
use crate::core::{hcs, phpjson, router_steps, vpn_gate, Ctx, Reply, Step};
use crate::{step, State};

const MAIN: &str = "/api/hashcod-review";
const VERIFY: &str = "/api/hashcod-review/verify";
const REVOKED: &str = "/api/hashcod-review/revoked";
const BACKEND: &str = "https://hashcod-review-backend-production.up.railway.app/v1/review";

pub fn route_for(path: &str) -> Option<Route> {
    match path {
        MAIN | VERIFY | REVOKED => Some(Route { handler: handle, max_body: 16384 }),
        _ => None,
    }
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        let path = crate::core::gates::sync_path(&ctx.path);
        if path == MAIN { admin(state, ctx).await } else { public(ctx, if path == VERIFY { "verify" } else { "revoked" }).await }
    })
}

/// The backend's address (tests point it at a local fake).
fn backend_url() -> String {
    #[cfg(test)]
    if let Ok(v) = std::env::var("HASHCOD_REVIEW_BACKEND_TEST_URL") {
        return v;
    }
    BACKEND.to_string()
}

fn json(ctx: &mut Ctx, payload: Value, status: u16) -> Reply {
    std::mem::take(&mut ctx.out).hcs_json(&payload, status)
}

/// `$_GET['id']` when it is a string: `Ok(None)` when absent, `Err(())` where PHP would see an array or bytes that
/// are not UTF-8 (json_encode would fail).
fn query_id(ctx: &Ctx) -> Result<Option<String>, ()> {
    let mut found: Option<String> = None;
    for pair in ctx.query.split('&').filter(|p| !p.is_empty()) {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        let key = crate::core::url_decode(k);
        let key = key.trim_start_matches(' ');
        let base = key.split('[').next().unwrap_or("");
        if base.replace(['.', ' '], "_") != "id" {
            continue;
        }
        if key.contains('[') {
            return Err(());
        }
        let raw = percent_bytes(v);
        match String::from_utf8(raw) {
            Ok(s) => found = Some(s),
            Err(_) => return Err(()),
        }
    }
    Ok(found)
}

fn percent_bytes(s: &str) -> Vec<u8> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'+' => out.push(b' '),
            b'%' if i + 2 < b.len() => {
                let hex = |c: u8| (c as char).to_digit(16);
                match (hex(b[i + 1]), hex(b[i + 2])) {
                    (Some(x), Some(y)) => {
                        out.push((x * 16 + y) as u8);
                        i += 2;
                    }
                    _ => out.push(b'%'),
                }
            }
            c => out.push(c),
        }
        i += 1;
    }
    out
}

/// `reviewBackend($body)`: `Ok((data, status))`, `Err(reply)` for PHP's 503.
async fn backend(ctx: &mut Ctx, body: &Value) -> Step<Result<(Value, u16), Reply>> {
    let unavailable = |ctx: &mut Ctx| Err(json(ctx, json!({"ok": false, "error": "No se pudo conectar con el servicio de revisión."}), 503));
    let url = backend_url();
    let headers = [("Content-Type", "application/json".to_string()), ("Accept", "application/json".to_string())];
    let answer = outbound::send(Call {
        method: "POST",
        url: &url,
        headers: &headers,
        body: Some(phpjson::encode(body, phpjson::UNICODE_SLASHES)),
        connect_timeout: Duration::from_secs(8),
        total_timeout: Duration::from_secs(140),
        max_bytes: Some(262_144),
    })
    .await;
    let answer = match answer {
        Ok(a) => a,
        Err(Fail::Network) | Err(Fail::TooLarge) => return Step::Go(unavailable(ctx)),
    };
    if answer.status < 200 || answer.status >= 600 {
        return Step::Go(unavailable(ctx));
    }
    let Some(mut data) = step!(hcs::decode_php(&answer.body)) else { return Step::Go(unavailable(ctx)) };
    if let Value::Object(map) = &mut data {
        map.shift_remove("owner");
    } else if let Value::Array(_) = &data {
        // A list has no "owner" key.
    }
    Step::Go(Ok((data, answer.status)))
}

async fn public(ctx: &mut Ctx, which: &str) -> Step<Reply> {
    if ctx.method.as_str() != "GET" {
        return Step::Go(json(ctx, json!({"ok": false, "error": "Method not allowed."}), 405));
    }
    let id = match query_id(ctx) {
        Ok(v) => v.unwrap_or_default(),
        Err(()) => return Step::Php,
    };
    step!(pa::bootstrap_status(ctx));
    match step!(backend(ctx, &json!({"action": which, "id": id})).await) {
        Ok((data, status)) => Step::Go(hcs::json_reply(std::mem::take(&mut ctx.out), &data, status)),
        Err(reply) => Step::Go(reply),
    }
}

async fn admin(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if !vpn_gate::admin_surely_not(ctx) {
        return Step::Php;
    }
    // The controller runs with REQUEST_URI = /api/admin-device/status (router.php).
    let path = std::mem::replace(&mut ctx.path, pa::STATUS_URI.to_string());
    let guard = router_steps::period_guard(state, ctx, false, true).await;
    ctx.path = path;
    step!(guard);
    step!(pa::bootstrap_status(ctx));
    Step::Go(json(ctx, json!({"ok": false, "code": "admin_required", "error": "La revisión de solicitudes es solo para el administrador."}), 403))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ctx_with_query(q: &str) -> Ctx {
        let env = std::sync::Arc::new(crate::core::env::Env { app_dir: "/nonexistent".into(), secrets_dir: "/nonexistent".into() });
        Ctx {
            method: hyper::Method::GET,
            path: VERIFY.into(),
            query: q.into(),
            headers: Default::default(),
            remote_addr: "127.0.0.1".parse().unwrap(),
            cookies: Default::default(),
            body: vec![],
            out: Reply::new(),
            env,
        }
    }

    #[test]
    fn query_id_like_php() {
        assert_eq!(query_id(&ctx_with_query("id=HC-1")), Ok(Some("HC-1".into())));
        assert_eq!(query_id(&ctx_with_query("x=1")), Ok(None));
        assert_eq!(query_id(&ctx_with_query("id=a&id=b%20c")), Ok(Some("b c".into())));
        assert_eq!(query_id(&ctx_with_query("id[]=a")), Err(()));
        assert_eq!(query_id(&ctx_with_query("id=%FF")), Err(()));
        assert_eq!(query_id(&ctx_with_query("i.d=1")), Ok(None));
        assert_eq!(route_for("/api/hashcod-review/other").is_none(), true);
    }
}

#[cfg(test)]
mod parity {
    use super::super::e2_harness::{app, both, in_child, patch, period_cookies, rust, HOST};
    use crate::core::outbound::fake::Fake;

    #[test]
    #[ignore]
    fn e2parity_review() {
        if !in_child() {
            return;
        }
        let fake = Fake::start();
        let app = app();
        patch(&app, "hashcod-review.php", super::BACKEND, &format!("{}/v1/review", fake.url()));
        std::env::set_var("HASHCOD_REVIEW_BACKEND_TEST_URL", format!("{}/v1/review", fake.url()));
        let php = app.serve("router.php");
        let h = [("Host", HOST), ("X-Forwarded-For", "10.2.0.1")];
        let answers = [
            (200, r#"{"ok":true,"owner":"secret-uid","valid":true,"name":"Señal ñ/€","n":1.5,"list":{"0":"a"}}"#),
            (404, r#"{"ok":false,"error":"No existe."}"#),
            (500, r#"{"ok":false}"#),
            (200, r#"not json"#),
            (200, r#""a string""#),
            (302, r#"[1,2]"#),
        ];
        for (n, (status, text)) in answers.iter().enumerate() {
            for which in ["verify", "revoked"] {
                fake.push(*status, text);
                fake.push(*status, text);
                let target = format!("/api/hashcod-review/{which}?id=HC-2026-00000{n}&x=%C3%B1");
                let p = both(&app, &php, &[], &format!("{which} answer {n}"), "GET", &target, &h, b"");
                assert!(p.header("Content-Security-Policy").is_some());
                let seen = fake.take();
                assert_eq!(seen.len(), 2, "one backend call on each side");
                assert_eq!(seen[0].body, seen[1].body);
                assert_eq!(seen[0].headers, seen[1].headers);
                assert_eq!((seen[0].method.as_str(), seen[0].target.as_str()), ("POST", "/v1/review"));
            }
        }
        fake.push(200, r#"{"ok":true}"#);
        fake.push(200, r#"{"ok":true}"#);
        both(&app, &php, &[], "no id", "GET", "/api/hashcod-review/verify", &h, b"");
        assert_eq!(String::from_utf8_lossy(&fake.take()[1].body), r#"{"action":"verify","id":""}"#);
        both(&app, &php, &[], "POST", "POST", "/api/hashcod-review/verify", &h, b"{}");
        assert!(rust(&app, "GET", "/api/hashcod-review/verify?id[]=1", &h, b"").is_none());
        // The backend down.
        drop(php);
        let app2 = super::super::e2_harness::app();
        patch(&app2, "hashcod-review.php", super::BACKEND, "http://127.0.0.1:9/v1/review");
        std::env::set_var("HASHCOD_REVIEW_BACKEND_TEST_URL", "http://127.0.0.1:9/v1/review");
        let php = app2.serve("router.php");
        both(&app2, &php, &[], "backend down", "GET", "/api/hashcod-review/revoked", &h, b"");
        // The admin tool, from outside the admin network.
        let period = period_cookies(false);
        let hp = [("Host", HOST), ("X-Forwarded-For", "10.2.0.2"), ("Cookie", period.as_str())];
        both(&app2, &php, &[], "admin tool GET", "GET", "/api/hashcod-review", &hp, b"");
        both(&app2, &php, &[], "admin tool POST", "POST", "/api/hashcod-review?x=1", &hp, br#"{"action":"start"}"#);
        both(&app2, &php, &[], "no period", "GET", "/api/hashcod-review", &h, b"");
        let p = php.req("GET", "/api/hashcod-review", &hp, b"");
        assert!(p.text().contains("admin_required"), "{}", p.text());
    }
}
