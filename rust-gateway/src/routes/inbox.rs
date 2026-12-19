//! `/api/inbox` (GET list; POST read, read-all, delete), moved from `inbox-api.php` (docs/INBOX.md): the inbox of the
//! signed-in account, polled every 120 s by every signed-in browser.
//!
//! router.php dispatches it as a background controller: no period guard, `REQUEST_URI` rewritten to
//! `/api/admin-device/status` (plus the query) so `securityBootstrap('api')` uses the non-interactive status bucket.
//! Downloads and previews (`?file=`) stream an item's chunks (and check the RaaS debt): PHP answers them. So it does
//! with the shared store, a legacy label inbox still to migrate, or a delete of an item stored in Supabase.

use serde_json::{json, Value};

use super::{Fut, Route};
use crate::core::env::shared_kv_enabled;
use crate::core::inbox::{self, Mutated};
use crate::core::phpjson::{self, NeedsPhp};
use crate::core::{auth, same_origin, secrets_data, security, Ctx, Reply, Step};
use crate::{step, State};

const PATH: &str = "/api/inbox";

pub fn route_for(path: &str) -> Option<Route> {
    (path == PATH).then_some(Route { handler: handle, max_body: 1 << 20 })
}

fn handle<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move { serve(ctx, auth::now()) })
}

/// `ibxJson($payload, $status)` on top of the headers sent so far.
fn json_reply(ctx: &mut Ctx, status: u16, payload: &Value) -> Reply {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store, private");
    r.header("X-Content-Type-Options", "nosniff");
    r.body = phpjson::encode(payload, phpjson::UNICODE_SLASHES);
    r
}

/// `ibxList($items)`.
fn list(ctx: &mut Ctx, items: &[Value]) -> Step<Reply> {
    let mut views = Vec::new();
    for it in items {
        match inbox::view(it) {
            Ok(v) => views.push(v),
            Err(NeedsPhp) => return Step::Php,
        }
    }
    let unread = views.iter().filter(|v| v["read"] == json!(false)).count();
    Step::Go(json_reply(ctx, 200, &json!({"ok": true, "items": views, "unread": unread})))
}

/// `$_GET['file']` is set to something other than '' (or is an array): a download, left to PHP.
fn wants_file(ctx: &Ctx) -> bool {
    let array = ctx.query.split('&').any(|p| crate::core::url_decode(p.split('=').next().unwrap_or("")).trim_start().starts_with("file["));
    array || ctx.get("file").is_some_and(|f| !f.is_empty())
}

/// The POST body as PHP reads it: at most 4097 bytes, decoded only when 4096 or fewer.
fn post_input(ctx: &Ctx) -> Result<Option<Value>, NeedsPhp> {
    let raw = &ctx.body[..ctx.body.len().min(4097)];
    if raw.len() > 4096 {
        return Ok(None);
    }
    Ok(phpjson::decode(raw)?.filter(phpjson::is_array))
}

fn action_and_id(input: &Value) -> (String, String) {
    let action = phpjson::strval(phpjson::get(input, "action")).unwrap_or_else(|_| "?".into());
    let id = phpjson::strval(phpjson::get(input, "id")).unwrap_or_default();
    (action, id)
}

/// The controller itself (what PHP runs once router.php dispatches it).
pub(crate) fn serve(ctx: &mut Ctx, now: i64) -> Step<Reply> {
    let method = ctx.method.as_str().to_ascii_uppercase();
    // Stores and paths only PHP handles, decided before anything runs.
    if shared_kv_enabled() || (method == "GET" && wants_file(ctx)) {
        return Step::Php;
    }
    let key = step!(secrets_data::data_key(&ctx.env));
    // router.php: $_SERVER['REQUEST_URI'] = '/api/admin-device/status' (+ query) before the controller.
    ctx.path = "/api/admin-device/status".to_string();
    let session = step!(auth::auth_session(ctx));
    if let Some(s) = &session {
        // Everything that could need PHP for this account is checked now, before securityBootstrap counts the request.
        if inbox::has_legacy(ctx, &s.uid) {
            return Step::Php;
        }
        let items = match inbox::peek(ctx, &key, &s.uid) {
            Ok(items) => items,
            Err(NeedsPhp) => return Step::Php,
        };
        if items.iter().any(|it| inbox::view(it).is_err()) {
            return Step::Php;
        }
        if method == "POST" {
            if let Ok(Some(input)) = post_input(ctx) {
                let (action, id) = action_and_id(&input);
                if action == "delete" && inbox::delete_needs_storage(&items, &id) {
                    return Step::Php;
                }
            }
        }
    }
    step!(security::bootstrap(ctx, "api"));
    let Some(session) = session else {
        return Step::Go(json_reply(ctx, 401, &json!({"ok": false, "code": "signin_required", "error": "Inicia sesión para ver tu buzón."})));
    };
    let uid = session.uid;

    if method == "GET" {
        return match inbox::load(ctx, &key, &uid) {
            Ok(items) => list(ctx, &items),
            Err(NeedsPhp) => Step::Php,
        };
    }
    if method != "POST" {
        return Step::Go(json_reply(ctx, 405, &json!({"ok": false, "error": "Método no permitido."})));
    }
    let xhr = match same_origin::server_var(ctx, "HTTP_X_REQUESTED_WITH") {
        Ok(v) => v.unwrap_or_default(),
        Err(()) => return Step::Php,
    };
    if !auth::origin_allowed(ctx) || !xhr.eq_ignore_ascii_case("XMLHttpRequest") {
        return Step::Go(json_reply(ctx, 403, &json!({"ok": false, "error": "Same-origin request required."})));
    }
    let rate = step!(security::rate_allow_sliding(ctx, "inbox", 120, 60, Some(&uid)));
    if !rate.allowed {
        return Step::Go(json_reply(ctx, 429, &json!({"ok": false, "error": "Demasiadas acciones seguidas. Espera un momento."})));
    }
    let input = match post_input(ctx) {
        Ok(Some(v)) => v,
        Ok(None) => return Step::Go(json_reply(ctx, 400, &json!({"ok": false, "error": "Solicitud no válida."}))),
        Err(NeedsPhp) => return Step::Php,
    };
    let (action, id) = action_and_id(&input);
    if (action == "read" || action == "delete") && !inbox::valid_id(&id) {
        return Step::Go(json_reply(ctx, 400, &json!({"ok": false, "error": "Envío no válido."})));
    }
    let outcome = match action.as_str() {
        "read" | "read-all" => {
            let all = action == "read-all";
            inbox::mutate(ctx, &key, &uid, &|items| inbox::mark_read(items, all, &id, now))
        }
        "delete" => inbox::mutate(ctx, &key, &uid, &|items| Ok(inbox::delete(items, &id))),
        _ => return Step::Go(json_reply(ctx, 400, &json!({"ok": false, "error": "Acción no válida."}))),
    };
    match outcome {
        Ok(Mutated::Done(items)) => list(ctx, &items),
        Ok(Mutated::Unavailable) => Step::Go(json_reply(ctx, 503, &json!({"ok": false, "error": "El buzón no está disponible ahora. Intenta de nuevo."}))),
        Err(NeedsPhp) => Step::Php,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::r5_harness::{assert_same, in_child, mask_digits, App, Php, Resp};
    use crate::seal::Secret;

    const HOST: &str = "example.test";
    const ACCESS: &str = "an-access-gate-cookie-secret-of-at-least-32-bytes";
    const KEY_HEX: &str = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
    const UID: &str = "0123abcd-0123-4567-89ab-0123456789ab";

    fn key() -> [u8; 32] {
        let mut k = [0u8; 32];
        for (i, c) in KEY_HEX.as_bytes().chunks(2).enumerate() {
            k[i] = u8::from_str_radix(std::str::from_utf8(c).unwrap(), 16).unwrap();
        }
        k
    }

    fn session(uid: &str) -> String {
        let token = Secret::from_value(ACCESS).seal(&json!({"kind": "auth-v1", "host": HOST, "uid": uid, "email": "a@b.c", "exp": auth::now() + 3600}));
        format!("hashcod_auth_v1={token}")
    }

    fn seed(app: &App, uid: &str, items: &Value) {
        let dir = app.app.join("data_storage/inbox");
        std::fs::create_dir_all(&dir).unwrap();
        let blob = secrets_data::encrypt(&key(), &phpjson::encode(&json!({"v": 2, "items": items}), phpjson::UNICODE_SLASHES));
        std::fs::write(dir.join(format!("{uid}.json")), blob).unwrap();
    }

    /// The inbox files with the index decrypted (encryption uses a fresh IV each time).
    fn files(app: &App) -> Vec<(String, String)> {
        app.files("inbox")
            .into_iter()
            .map(|(n, c)| {
                let c = if n.ends_with(".json") && c.starts_with(b"l8e1:") { secrets_data::decrypt(&key(), &c).unwrap() } else { c };
                (n, mask_digits(&String::from_utf8_lossy(&c)))
            })
            .collect()
    }

    fn both(app: &App, php: &Php, label: &str, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8]) -> Resp {
        app.snapshot("inbox", "before", false);
        let p = php.req(method, target, headers, body);
        let php_files = files(app);
        app.snapshot("inbox", "before", true);
        let r = app.rust(method, target, headers, body, |c| serve(c, auth::now())).unwrap_or_else(|| panic!("{label}: Rust handed it to PHP ({})", p.text()));
        assert_same(label, &p, &r, mask_digits);
        assert_eq!(php_files, files(app), "{label}: files");
        p
    }

    fn app() -> App {
        let mut app = App::new();
        app.set("L8_ACCESS_GATE_COOKIE_SECRET", ACCESS);
        app.set("L8_DATA_ENCRYPTION_KEY", KEY_HEX);
        app
    }

    #[test]
    #[ignore]
    fn r5parity_inbox() {
        if !in_child() {
            return;
        }
        let app = app();
        for router in ["__r5.php", "router.php"] {
            let php = app.serve(router);
            let ip = if router == "router.php" { "10.1.0.2" } else { "10.1.0.1" };
            let cookie = session(UID);
            let anon = [("Host", HOST), ("X-Forwarded-For", ip)];
            let get = [("Host", HOST), ("X-Forwarded-For", ip), ("Cookie", cookie.as_str())];
            let post = [("Host", HOST), ("X-Forwarded-For", ip), ("Cookie", cookie.as_str()), ("Origin", "http://example.test"), ("X-Requested-With", "XMLHttpRequest")];
            app.clear("inbox");
            let label = |l: &str| format!("{router}: {l}");
            both(&app, &php, &label("signed out"), "GET", "/api/inbox", &anon, b"");
            both(&app, &php, &label("forged session"), "GET", "/api/inbox", &[("Host", HOST), ("X-Forwarded-For", ip), ("Cookie", "hashcod_auth_v1=x.y")], b"");
            both(&app, &php, &label("empty"), "GET", "/api/inbox?x=1", &get, b"");
            seed(&app, UID, &json!([
                {"id": "ibx_0123456789abcdef0001", "kind": "file", "tool": "OpencriptG", "title": "Informe ñ/€", "note": "", "ref": "", "name": "a.pdf", "mime": "application/pdf", "preview": "none", "size": 10, "chunks": 2, "store": "kv", "sentAt": 1797600000, "readAt": 0},
                {"id": "ibx_0123456789abcdef0002", "title": 5, "size": "7", "sentAt": 1797500000, "readAt": 1797550000, "extra": {"k": [1, 2.5]}},
                {"id": "lbx_0123456789abcdef0003", "kind": "label", "name": "e.svg", "mime": "image/svg+xml", "preview": "image", "size": 3, "sentAt": 1797400000},
                "not an item",
                {"id": "ibx_0123456789abcdef0004", "store": "supabase", "chunks": 1, "size": 1, "sentAt": 1},
            ]));
            let chunk_dir = app.app.join("data_storage/inbox").join(UID).join("ibx_0123456789abcdef0001");
            std::fs::create_dir_all(&chunk_dir).unwrap();
            std::fs::write(chunk_dir.join("0.bin"), "x").unwrap();
            std::fs::write(chunk_dir.join("1.bin"), "y").unwrap();
            let l = both(&app, &php, &label("list"), "GET", "/api/inbox", &get, b"");
            assert!(l.status == 200 && l.text().contains("Informe ñ/€") && l.text().ends_with("\"unread\":3}"), "{}", l.text());
            assert!(l.header("Content-Security-Policy").is_some(), "securityBootstrap headers");
            assert!(app.rust("GET", "/api/inbox?file=ibx_0123456789abcdef0001", &get, b"", |c| serve(c, auth::now())).is_none(), "downloads stay in PHP");
            both(&app, &php, &label("PUT"), "PUT", "/api/inbox", &get, b"");
            both(&app, &php, &label("no xhr"), "POST", "/api/inbox", &get, br#"{"action":"read-all"}"#);
            both(&app, &php, &label("foreign origin"), "POST", "/api/inbox", &[("Host", HOST), ("X-Forwarded-For", ip), ("Cookie", cookie.as_str()), ("Origin", "http://evil.test"), ("X-Requested-With", "XMLHttpRequest")], br#"{"action":"read-all"}"#);
            both(&app, &php, &label("bad json"), "POST", "/api/inbox", &post, b"[");
            let long = format!(r#"{{"action":"read-all","pad":"{}"}}"#, "p".repeat(4100));
            both(&app, &php, &label("too long"), "POST", "/api/inbox", &post, long.as_bytes());
            both(&app, &php, &label("bad id"), "POST", "/api/inbox", &post, br#"{"action":"read","id":"ibx_nope"}"#);
            both(&app, &php, &label("bad action"), "POST", "/api/inbox", &post, br#"{"action":"archive","id":"ibx_0123456789abcdef0001"}"#);
            both(&app, &php, &label("read missing"), "POST", "/api/inbox", &post, br#"{"action":"read","id":"ibx_ffffffffffffffffffff"}"#);
            both(&app, &php, &label("read"), "POST", "/api/inbox", &post, br#"{"action":"read","id":"ibx_0123456789abcdef0001"}"#);
            both(&app, &php, &label("read-all"), "POST", "/api/inbox", &post, br#"{"action":"read-all"}"#);
            both(&app, &php, &label("delete"), "POST", "/api/inbox", &post, br#"{"action":"delete","id":"ibx_0123456789abcdef0001"}"#);
            assert!(!chunk_dir.exists(), "the deleted item's chunks are gone");
            both(&app, &php, &label("delete legacy-style"), "POST", "/api/inbox", &post, br#"{"action":"delete","id":"lbx_0123456789abcdef0003"}"#);
            assert!(app.rust("POST", "/api/inbox", &post, br#"{"action":"delete","id":"ibx_0123456789abcdef0004"}"#, |c| serve(c, auth::now())).is_none(), "Supabase files stay in PHP");
            both(&app, &php, &label("delete missing"), "POST", "/api/inbox", &post, br#"{"action":"delete","id":"ibx_eeeeeeeeeeeeeeeeeeee"}"#);
            seed(&app, UID, &json!([{"id": "ibx_0123456789abcdef0009", "chunks": 0}]));
            both(&app, &php, &label("delete the last one"), "POST", "/api/inbox", &post, br#"{"action":"delete","id":"ibx_0123456789abcdef0009"}"#);
            both(&app, &php, &label("after the last one"), "GET", "/api/inbox", &get, b"");
            std::fs::write(app.app.join("data_storage/inbox").join(format!("{UID}.json")), "l8e1:garbage").unwrap();
            both(&app, &php, &label("unreadable index"), "GET", "/api/inbox", &get, b"");
            drop(php);
        }

        // Rate limit (120 actions a minute per account) and an IP ban, on fresh keys.
        let php = app.serve("__r5.php");
        let uid2 = "0123abcd-0123-4567-89ab-0123456789ac";
        let cookie = session(uid2);
        let post = [("Host", HOST), ("X-Forwarded-For", "10.1.0.3"), ("Cookie", cookie.as_str()), ("Origin", "http://example.test"), ("X-Requested-With", "XMLHttpRequest")];
        let mut limited = false;
        for n in 0..125 {
            let p = php.req("POST", "/api/inbox", &post, br#"{"action":"read-all"}"#);
            let r = app.rust("POST", "/api/inbox", &post, br#"{"action":"read-all"}"#, |c| serve(c, auth::now())).unwrap();
            assert_eq!(p.status, r.status, "request {n}: {}", p.text());
            if p.status == 429 {
                assert_same("rate limited", &p, &r, mask_digits);
                limited = true;
                break;
            }
        }
        assert!(limited);
        let ban = app.app.join("data_storage/security").join(format!("ban_{}.json", &{
            use sha2::Digest;
            sha2::Sha256::digest(b"10.1.0.4").iter().map(|b| format!("{b:02x}")).collect::<String>()
        }[..24]));
        std::fs::write(&ban, format!(r#"{{"until":{},"reason":"test"}}"#, auth::now() + 600)).unwrap();
        let banned = [("Host", HOST), ("X-Forwarded-For", "10.1.0.4"), ("Cookie", cookie.as_str())];
        both(&app, &php, "banned", "GET", "/api/inbox", &banned, b"");

        // A legacy label inbox is migrated by PHP.
        std::fs::create_dir_all(app.app.join("data_storage/label_inbox")).unwrap();
        std::fs::write(app.app.join("data_storage/label_inbox").join(format!("{uid2}.json")), "x").unwrap();
        assert!(app.rust("GET", "/api/inbox", &post, b"", |c| serve(c, auth::now())).is_none());
    }
}
