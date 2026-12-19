//! `/api/toolbook` (GET the dock; POST add-repo, refresh, add-code, update-code, remove, order) and
//! `/api/toolbook/avatar?id=N` (GET), moved from `toolbook-dock-api.php` (core/toolbook.rs, docs/TOOLDOCK.md).
//!
//! router.php runs the generic period guard for them without Premium+ and without the peak-hours pause (any active
//! session), then dispatches the controller, which checks the origin and runs `securityBootstrap('api')` itself.
//! With the shared PostgreSQL store configured the docks live there, so the route is PHP's.

use serde_json::{json, Map, Value};

use super::{Fut, Route};
use crate::core::env::shared_kv_enabled;
use crate::core::router_steps::with_default_content_type;
use crate::core::toolbook::{self, Fail};
use crate::core::{auth, hcs, journal, phpjson, platform_access, security, Ctx, Reply, Step};
use crate::{step, State};

/// `TBD_CODE_BYTES * 2 + 4096`: what PHP reads of the body.
const MAX_INPUT: usize = toolbook::CODE_BYTES * 2 + 4096;

pub fn route_for(path: &str) -> Option<Route> {
    (path == "/api/toolbook" || path == "/api/toolbook/avatar").then_some(Route { handler: handle, max_body: MAX_INPUT })
}

fn handle<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(ctx))
}

fn json_reply(ctx: &mut Ctx, payload: Value, status: u16) -> Step<Reply> {
    Step::Go(hcs::json_reply(std::mem::take(&mut ctx.out), &payload, status))
}

fn obj(v: Value) -> Map<String, Value> {
    match v {
        Value::Object(m) => m,
        _ => Map::new(),
    }
}

/// `ctype_digit($id) && strlen($id) <= 12`.
fn avatar_id(ctx: &Ctx) -> Option<i64> {
    let id = ctx.get("id").unwrap_or_default();
    (!id.is_empty() && id.len() <= 12 && id.bytes().all(|b| b.is_ascii_digit())).then(|| id.parse().unwrap_or(0))
}

pub(crate) async fn serve(ctx: &mut Ctx) -> Step<Reply> {
    let path = ctx.path.clone();
    let method = ctx.method.as_str().to_string();
    if shared_kv_enabled() || super::twindesk::query_has_array(ctx) {
        return Step::Php;
    }
    if !auth::origin_allowed(ctx) || platform_access::cross_site(ctx) {
        return json_reply(ctx, json!({"ok": false, "error": "Same-origin request required."}), 403);
    }
    let app = ctx.env.app_dir.clone();
    // Everything that could need PHP, decided before securityBootstrap counts the request.
    let owner = step!(journal::peek_owner(ctx));
    if toolbook::peek(&app, &owner).is_err() {
        return Step::Php;
    }
    let input = if path == "/api/toolbook" && method == "POST" {
        match phpjson::decode(&ctx.body) {
            Ok(v) => v.filter(phpjson::is_array),
            Err(_) => return Step::Php,
        }
    } else {
        None
    };
    if let Some(input) = &input {
        if toolbook::precheck(&app, &owner, input) == Err(Fail::Php) {
            return Step::Php;
        }
    }
    if path == "/api/toolbook/avatar" && method == "GET" {
        if let Some(id) = avatar_id(ctx) {
            if !matches!(toolbook::avatar_needs_php(&app, &owner, id), Ok(false)) {
                return Step::Php;
            }
        }
    }

    step!(security::bootstrap(ctx, "api"));
    let session = step!(auth::auth_session(ctx));
    let owner = step!(journal::owner(ctx, session.as_ref()));

    let outcome = run(ctx, &app, &owner, &path, &method, input.as_ref()).await;
    match outcome {
        Ok(reply) => reply,
        Err(Fail::Php) => Step::Php,
        Err(Fail::Tbd(e)) => {
            let mut m = Map::new();
            m.insert("ok".into(), Value::Bool(false));
            m.insert("code".into(), Value::from(e.code.clone()));
            m.insert("error".into(), Value::from(e.msg.clone()));
            if e.code == "stale" {
                match toolbook::read(&app, &owner) {
                    Ok(d) => m.extend(toolbook::public(&d)),
                    Err(_) => return Step::Php,
                }
            }
            json_reply(ctx, Value::Object(m), e.status)
        }
        Err(Fail::Storage) => json_reply(ctx, json!({"ok": false, "error": "Tu tooldock no está disponible ahora. Intenta de nuevo."}), 503),
    }
}

async fn run(ctx: &mut Ctx, app: &std::path::Path, owner: &str, path: &str, method: &str, input: Option<&Value>) -> toolbook::R<Step<Reply>> {
    if path == "/api/toolbook/avatar" {
        if method != "GET" {
            return Ok(json_reply(ctx, json!({"ok": false, "error": "Método no permitido"}), 405));
        }
        let rate = match security::rate_allow_sliding(ctx, "toolbook_avatar", 240, 60, None) {
            Step::Go(r) => r,
            Step::Halt(r) => return Ok(Step::Halt(r)),
            Step::Php => return Ok(Step::Php),
        };
        if !rate.allowed {
            return Ok(json_reply(ctx, json!({"ok": false, "error": "Demasiadas consultas."}), 429));
        }
        let img = match avatar_id(ctx) {
            Some(id) => toolbook::avatar(app, owner, id).await?,
            None => None,
        };
        let mut r = std::mem::take(&mut ctx.out);
        let Some((bytes, kind)) = img else {
            r.status = 404;
            r.header("Cache-Control", "no-store");
            return Ok(Step::Go(with_default_content_type(r)));
        };
        r.header("Content-Type", kind);
        r.header("X-Content-Type-Options", "nosniff");
        r.header("Content-Security-Policy", "default-src 'none'; sandbox");
        r.header("Cache-Control", "private, max-age=86400");
        r.header("Content-Length", bytes.len().to_string());
        r.body = bytes;
        return Ok(Step::Go(r));
    }
    if path != "/api/toolbook" {
        return Ok(json_reply(ctx, json!({"ok": false, "error": "No encontrado"}), 404));
    }
    if method == "GET" {
        let rate = match security::rate_allow_sliding(ctx, "toolbook_read", 60, 60, None) {
            Step::Go(r) => r,
            Step::Halt(r) => return Ok(Step::Halt(r)),
            Step::Php => return Ok(Step::Php),
        };
        if !rate.allowed {
            return Ok(json_reply(ctx, json!({"ok": false, "error": "Demasiadas consultas. Espera un minuto."}), 429));
        }
        let mut m = obj(json!({"ok": true}));
        m.extend(toolbook::public(&toolbook::read(app, owner)?));
        return Ok(json_reply(ctx, Value::Object(m), 200));
    }
    if method != "POST" {
        return Ok(json_reply(ctx, json!({"ok": false, "error": "Método no permitido"}), 405));
    }
    let Some(input) = input else {
        return Ok(json_reply(ctx, json!({"ok": false, "error": "Solicitud no válida."}), 400));
    };
    let action = phpjson::get(input, "action");
    let github = action == Some(&Value::from("add-repo")) || action == Some(&Value::from("refresh"));
    let bucket = if github { format!("toolbook_github_{}", &journal::sha256_hex(owner.as_bytes())[..16]) } else { "toolbook_write".into() };
    let rate = match security::rate_allow_sliding(ctx, &bucket, if github { 30 } else { 120 }, if github { 600 } else { 60 }, None) {
        Step::Go(r) => r,
        Step::Halt(r) => return Ok(Step::Halt(r)),
        Step::Php => return Ok(Step::Php),
    };
    if !rate.allowed {
        let error = if github { "Agregaste muchos repositorios seguidos. Espera unos minutos." } else { "Demasiados cambios seguidos. Espera un minuto." };
        return Ok(json_reply(ctx, json!({"ok": false, "code": "rate", "error": error}), 429));
    }
    let result = toolbook::action(app, owner, input).await?;
    let mut m = obj(json!({"ok": true}));
    for (k, v) in result {
        m.entry(k).or_insert(v);
    }
    for (k, v) in toolbook::public(&toolbook::read(app, owner)?) {
        m.entry(k).or_insert(v);
    }
    Ok(json_reply(ctx, Value::Object(m), 200))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::b2_harness::{app, assert_same, block, both, in_child, mask, session, visitor, App, HOST};

    const UID: &str = "0123abcd-0123-4567-89ab-0123456789ab";
    const SUBS: &[&str] = &["toolbook-dock", "toolbook-avatars"];

    fn dock_path(app: &App, owner: &str) -> std::path::PathBuf {
        app.app.join("data_storage/toolbook-dock").join(format!("{}.json", journal::sha256_hex(owner.as_bytes())))
    }

    fn seed(app: &App, owner: &str, dock: &Value) {
        let p = dock_path(app, owner);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, phpjson::encode(dock, phpjson::UNICODE_SLASHES)).unwrap();
    }

    fn dock(app: &App, owner: &str) -> Value {
        serde_json::from_slice(&std::fs::read(dock_path(app, owner)).unwrap()).unwrap()
    }

    fn repo(id: &str, full: &str, owner_id: i64, fetched: i64) -> Value {
        json!({"type": "repo", "id": id, "addedAt": 1, "repo": {"fullName": full, "name": "x", "owner": "o", "ownerId": owner_id, "fetchedAt": fetched}})
    }

    #[test]
    #[ignore]
    fn b2parity_toolbook() {
        if !in_child() {
            return;
        }
        let mut app = app();
        app.set("HASHCOD_GITHUB_API", "https://127.0.0.1:1");
        app.set("HASHCOD_GITHUB_AVATARS", "https://127.0.0.1:1/");
        std::env::set_var("HASHCOD_GITHUB_API", "https://127.0.0.1:1");
        std::env::set_var("HASHCOD_GITHUB_AVATARS", "https://127.0.0.1:1/");
        let owner = format!("u:{UID}");
        let php = app.serve("__b2.php");
        let cookie = session(UID, 0);
        let h = |ip: &'static str, c: &str| -> Vec<(&'static str, String)> {
            vec![("Host", HOST.into()), ("X-Forwarded-For", ip.into()), ("Origin", "http://example.test".into()), ("Cookie", c.to_string())]
        };
        let signed_v = h("10.3.0.1", &cookie);
        let signed: Vec<(&str, &str)> = signed_v.iter().map(|(a, b)| (*a, b.as_str())).collect();
        let run = |label: &str, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8]| both(&app, &php, SUBS, false, label, method, target, headers, body, |c| block(serve(c)));
        let post = |label: &str, body: &str| run(label, "POST", "/api/toolbook", &signed, body.as_bytes());

        run("foreign origin", "GET", "/api/toolbook", &[("Host", HOST), ("Origin", "http://evil.test"), ("Cookie", cookie.as_str())], b"");
        run("cross-site", "GET", "/api/toolbook", &[("Host", HOST), ("Sec-Fetch-Site", "cross-site"), ("Cookie", cookie.as_str())], b"");
        run("empty dock", "GET", "/api/toolbook", &signed, b"");
        let vis = visitor("0123456789abcdef0123456789abcdef");
        run("visitor dock", "GET", "/api/toolbook", &[("Host", HOST), ("X-Forwarded-For", "10.3.0.1"), ("Sec-Fetch-Site", "same-origin"), ("Cookie", vis.as_str())], b"");
        run("PUT", "PUT", "/api/toolbook", &signed, b"");
        post("bad json", "{");
        post("not an action", "[]");
        post("unknown action", r#"{"action":"rename"}"#);
        post("add-code no title", r#"{"action":"add-code","code":"x"}"#);
        post("add-code long title", &format!(r#"{{"action":"add-code","title":"{}","code":"x"}}"#, "é".repeat(81)));
        post("add-code bad lang", r#"{"action":"add-code","title":"t","lang":"cobol","code":"x"}"#);
        post("add-code no code", r#"{"action":"add-code","title":"t","code":"  \n "}"#);
        post("add-code too long", &format!(r#"{{"action":"add-code","title":"t","code":"{}"}}"#, "x".repeat(65537)));
        post("add-code", r#"{"action":"add-code","title":"  Hola \t mundo  ","lang":" Rust ","code":"fn main() {}\r\nñ/€"}"#);
        post("add-code int title", r#"{"action":"add-code","title":12,"lang":"text","code":true}"#);
        let id0 = dock(&app, &owner)["items"][0]["id"].as_str().unwrap().to_string();
        let id1 = dock(&app, &owner)["items"][1]["id"].as_str().unwrap().to_string();
        post("update-code", &format!(r#"{{"action":"update-code","id":"{id0}","code":"print(1)","lang":null}}"#));
        post("update-code missing", r#"{"action":"update-code","id":"nope","code":"x"}"#);
        post("update-code bad", &format!(r#"{{"action":"update-code","id":"{id0}","title":""}}"#));
        post("order stale", &format!(r#"{{"action":"order","ids":["{id0}"]}}"#));
        post("order bad", r#"{"action":"order","ids":"x"}"#);
        let r = post("order", &format!(r#"{{"action":"order","ids":["{id1}","{id0}","{id1}"]}}"#));
        assert!(r.status == 200 && r.text().find(&id1) < r.text().find(&id0), "{}", r.text());
        post("remove", &format!(r#"{{"action":"remove","id":"{id1}"}}"#));
        post("remove missing", &format!(r#"{{"action":"remove","id":"{id1}"}}"#));
        post("add-repo bad url", r#"{"action":"add-repo","url":"http://example.com/a/b"}"#);

        let now = auth::now();
        let mut items: Vec<Value> = vec![repo("aaaaaaaaaaaa", "Vercel/Next.js", 14985020, now), repo("bbbbbbbbbbbb", "a/stale", 7, now - 7 * 3600)];
        seed(&app, &owner, &json!({"items": items.clone(), "v": 4, "extra": {"k": 1.5}}));
        post("add-repo duplicate", r#"{"action":"add-repo","url":"https://github.com/vercel/next.js.git"}"#);
        let r = post("add-repo unreachable", r#"{"action":"add-repo","url":"rust-lang/rust"}"#);
        assert!(r.status == 502 && r.text().contains("github_unreachable"), "{}", r.text());
        post("refresh fresh", r#"{"action":"refresh","id":"aaaaaaaaaaaa"}"#);
        let r = post("refresh stale", r#"{"action":"refresh","id":"bbbbbbbbbbbb"}"#);
        assert!(r.text().starts_with(r#"{"ok":true,"fresh":false,"error":"No se pudo conectar"#) && r.text().contains(r#""extra":"#) == false, "{}", r.text());
        post("refresh forced", r#"{"action":"refresh","id":"aaaaaaaaaaaa","force":1}"#);
        post("refresh missing", r#"{"action":"refresh","id":"cccccccccccc"}"#);
        for n in 0..24 {
            items.push(repo(&format!("{n:012}"), &format!("o/r{n}"), 100 + n, now));
        }
        seed(&app, &owner, &json!({"items": items, "v": 9}));
        post("add-repo full", r#"{"action":"add-repo","url":"o/new"}"#);

        // avatars
        run("avatar unknown owner", "GET", "/api/toolbook/avatar?id=99", &signed, b"");
        run("avatar bad id", "GET", "/api/toolbook/avatar?id=7x", &signed, b"");
        run("avatar POST", "POST", "/api/toolbook/avatar?id=7", &signed, b"{}");
        run("avatar unreachable", "GET", "/api/toolbook/avatar?id=7", &signed, b"");
        let dir = app.app.join("data_storage/toolbook-avatars");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("14985020.img"), b"\x89PNG\r\n\x1a\nimage-bytes").unwrap();
        let img = run("avatar cached", "GET", "/api/toolbook/avatar?id=14985020", &signed, b"");
        assert_eq!(img.status, 200);
        assert_eq!(img.header("Content-Type"), Some("image/png"));
        std::fs::write(dir.join("14985020.img"), b"not an image").unwrap();
        run("avatar cache not an image", "GET", "/api/toolbook/avatar?id=14985020", &signed, b"");

        // stays in PHP: a float in the input, a test CA, an array query
        assert!(app.rust("POST", "/api/toolbook", &signed, br#"{"action":"add-code","title":1.5,"code":"x"}"#, |c| block(serve(c))).is_none());
        assert!(app.rust("GET", "/api/toolbook/avatar?id[]=1", &signed, b"", |c| block(serve(c))).is_none());
        let ca = app.app.join("ca.pem");
        std::fs::write(&ca, "x").unwrap();
        std::env::set_var("HASHCOD_GITHUB_CA", &ca);
        assert!(app.rust("POST", "/api/toolbook", &signed, br#"{"action":"add-repo","url":"a/b"}"#, |c| block(serve(c))).is_none());
        std::env::remove_var("HASHCOD_GITHUB_CA");

        // Rate limit: 60 reads a minute.
        let limited_v = h("10.3.0.9", &cookie);
        let limited_h: Vec<(&str, &str)> = limited_v.iter().map(|(a, b)| (*a, b.as_str())).collect();
        let mut limited = false;
        for n in 0..70 {
            let p = php.req("GET", "/api/toolbook", &limited_h, b"");
            let r = app.rust("GET", "/api/toolbook", &limited_h, b"", |c| block(serve(c))).unwrap();
            assert_eq!(p.status, r.status, "request {n}: {}", p.text());
            if p.status == 429 {
                assert_same("rate limited", &p, &r, mask);
                limited = true;
                break;
            }
        }
        assert!(limited);
    }
}
