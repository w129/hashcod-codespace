//! `/api/nodes`, `/api/nodes/agent` and `/api/nodes/report`, moved from `hashcod-nodes-api.php` (core/nodes.rs holds the
//! library): the signed-in account's servers (GET list; POST pair-start, open, rename, pause, resume, settings,
//! delete), the local agent on the user's machine (POST claim with a pairing code, heartbeat with its token) and the
//! public abuse reports from /denunciar.
//!
//! router.php dispatches them as background controllers (no Pro needed by the generic period guard, `REQUEST_URI`
//! rewritten to `/api/admin-device/status`), so `securityBootstrap('api')` counts them in the status bucket.
//!
//! `Step::Php`, decided before anything is counted or written: the shared KV (PostgreSQL); a service key for the account
//! service, where PHP would ask it for the account's Pro (`accountProEnds`, behind PHP's cache) — the account routes for
//! a signed-in visitor, a claim with a live code, a heartbeat of a known server; a report naming no server (PHP looks
//! for a tokenized project in the constancias store); a body or a field serde_json cannot read as PHP does.

use serde_json::{json, Value};

use super::{Fut, Route};
use crate::core::env::shared_kv_enabled;
use crate::core::nodes::{self, Cfg, Nodes, E};
use crate::core::platform_access as pa;
use crate::core::{auth, gates, hcs, phpjson, security, same_origin, Ctx, Reply, Step};
use crate::{step, State};

const OWNER: &str = "/api/nodes";
const AGENT: &str = "/api/nodes/agent";
const REPORT: &str = "/api/nodes/report";

pub fn route_for(path: &str) -> Option<Route> {
    matches!(path, OWNER | AGENT | REPORT).then_some(Route { handler: handle, max_body: hcs::MAX_BODY })
}

fn handle<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(ctx))
}

fn json(ctx: &mut Ctx, payload: Value, status: u16) -> Step<Reply> {
    Step::Go(std::mem::take(&mut ctx.out).hcs_json(&payload, status))
}

/// `$reply($out)`: the status inside the answer, taken out of it.
fn reply(ctx: &mut Ctx, out: nodes::R<Value>) -> Step<Reply> {
    match out {
        Ok(mut v) => {
            let status = if v.get("status").is_some() { nodes::int(v.get("status")).unwrap_or(200) } else { 200 };
            if let Value::Object(m) = &mut v {
                m.shift_remove("status");
            }
            Step::Go(hcs::json_reply(std::mem::take(&mut ctx.out), &v, u16::try_from(status).unwrap_or(200)))
        }
        Err(e) => fail(ctx, e),
    }
}

fn fail(ctx: &mut Ctx, e: E) -> Step<Reply> {
    match e {
        E::Php => Step::Php,
        E::Storage => json(ctx, json!({"ok": false, "error": "El registro de servidores no está disponible ahora. Intenta de nuevo."}), 503),
    }
}

/// What `hcsBody()` will return, read ahead without answering: `Ok(Some(v))` an array, `Ok(None)` a refusal (413/400)
/// that `hcs::body` gives later, `Err(())` where serde_json cannot say what PHP decodes.
fn peek_body(ctx: &Ctx) -> Result<Option<Value>, ()> {
    let length = ctx.header("content-length").map(|v| hcs::int_of_str(&v)).unwrap_or(0);
    if length > hcs::MAX_BODY as i64 || ctx.body.len() > hcs::MAX_BODY {
        return Ok(None);
    }
    if ctx.body.iter().all(|b| matches!(b, b' ' | b'\t' | b'\n' | b'\r' | b'\0' | b'\x0B')) {
        return Ok(Some(json!({})));
    }
    match hcs::decode_php(&ctx.body) {
        Step::Go(v) => Ok(v),
        _ => Err(()),
    }
}

/// `(string)($body[$k] ?? '')` is reproducible for each of these fields (no floats).
fn strings_ok(body: &Value, keys: &[&str]) -> bool {
    keys.iter().all(|k| phpjson::strval(nodes::get(body, k)).is_ok())
}

fn same_origin_xhr(ctx: &Ctx) -> Option<bool> {
    let xhr = same_origin::server_var(ctx, "HTTP_X_REQUESTED_WITH").ok()?.unwrap_or_default();
    Some(auth::origin_allowed(ctx) && xhr.eq_ignore_ascii_case("XMLHttpRequest"))
}

async fn serve(ctx: &mut Ctx) -> Step<Reply> {
    if shared_kv_enabled() {
        return Step::Php;
    }
    let Ok(cfg) = Cfg::read(ctx) else { return Step::Php };
    let admin_key = !step!(pa::admin_key(ctx)).is_empty();
    let path = gates::sync_path(&ctx.path);
    let method = ctx.method.as_str().to_ascii_uppercase();
    let app = ctx.env.app_dir.clone();
    let lib = Nodes::new(&app, &cfg);
    match path.as_str() {
        REPORT => report(ctx, &lib, &method).await,
        AGENT => agent(ctx, &lib, &method, admin_key).await,
        _ => owner(ctx, &lib, &method, admin_key).await,
    }
}

async fn report(ctx: &mut Ctx, lib: &Nodes<'_>, method: &str) -> Step<Reply> {
    if method != "POST" {
        return json(ctx, json!({"ok": false, "error": "Method not allowed."}), 405);
    }
    let Ok(peek) = peek_body(ctx) else { return Step::Php };
    let mut node = None;
    if let Some(body) = &peek {
        if !strings_ok(body, &["server", "reason", "details", "contact", "url"]) {
            return Step::Php;
        }
        let contact = nodes::trim(&phpjson::strval(nodes::get(body, "contact")).unwrap_or_default()).to_ascii_lowercase();
        if !contact.is_empty() && contact.len() <= 254 && crate::core::filter_email::validate(&contact).is_none() {
            return Step::Php;
        }
        match lib.find_by_reference(&phpjson::strval(nodes::get(body, "server")).unwrap_or_default()) {
            Ok(Some(n)) => node = Some(n),
            _ => return Step::Php, // a tokenized project (constancias store) or an unreadable record
        }
    }
    step!(pa::bootstrap_status(ctx));
    let Some(same) = same_origin_xhr(ctx) else { return Step::Php };
    if !same {
        return json(ctx, json!({"ok": false, "error": "Same-origin request required."}), 403);
    }
    let rate = step!(security::rate_allow_sliding(ctx, "hnodes_report", 5, 3600, None));
    if !rate.allowed {
        return json(ctx, json!({"ok": false, "error": "Ya enviaste varias denuncias. Espera un rato antes de enviar otra."}), 429);
    }
    let body = step!(hcs::body(ctx));
    let Some(node) = node else { return Step::Php };
    let out = lib.report(&node, &body);
    reply(ctx, out)
}

async fn agent(ctx: &mut Ctx, lib: &Nodes<'_>, method: &str, admin_key: bool) -> Step<Reply> {
    if method != "POST" {
        return json(ctx, json!({"ok": false, "error": "Method not allowed."}), 405);
    }
    let Ok(peek) = peek_body(ctx) else { return Step::Php };
    let authorization = pa::server_var(ctx, "HTTP_AUTHORIZATION").unwrap_or_default();
    if let Some(body) = &peek {
        if !strings_ok(body, &["action", "code", "name", "os", "agent"]) {
            return Step::Php;
        }
        let action = phpjson::strval(nodes::get(body, "action")).unwrap_or_default();
        if admin_key {
            // The account's Pro would be asked of the account service.
            let live = if action == "claim" {
                let code = nodes::normalize_code(&phpjson::strval(nodes::get(body, "code")).unwrap_or_default());
                !code.is_empty() && lib.pair_exists(&code).unwrap_or(true)
            } else {
                action == "heartbeat" && lib.auth(&authorization).map(|n| n.is_some()).unwrap_or(true)
            };
            if live {
                return Step::Php;
            }
        }
    }
    step!(pa::bootstrap_status(ctx));
    let body = step!(hcs::body(ctx));
    let Ok(action) = phpjson::strval(nodes::get(&body, "action")) else { return Step::Php };
    if action == "claim" {
        let rate = step!(security::rate_allow_sliding(ctx, "hnodes_claim", 30, 600, None));
        if !rate.allowed {
            return json(ctx, json!({"ok": false, "error": "Demasiados intentos. Espera unos minutos."}), 429);
        }
        let out = lib.claim(&body).await;
        return reply(ctx, out);
    }
    let node = match lib.auth(&authorization) {
        Ok(Some(n)) => n,
        Ok(None) => return json(ctx, json!({"ok": false, "code": "unknown_server", "error": "Este equipo ya no está conectado a ninguna cuenta."}), 401),
        Err(e) => return fail(ctx, e),
    };
    if action == "heartbeat" {
        let id = nodes::string(nodes::get(&node, "id")).unwrap_or_default();
        let rate = step!(security::rate_allow_sliding(ctx, &format!("hnodes_hb_{id}"), 12, 60, None));
        if !rate.allowed {
            return json(ctx, json!({"ok": false, "error": "Demasiadas señales seguidas."}), 429);
        }
        let out = lib.heartbeat(node, &body).await;
        return reply(ctx, out);
    }
    json(ctx, json!({"ok": false, "error": "Acción no válida."}), 400)
}

async fn owner(ctx: &mut Ctx, lib: &Nodes<'_>, method: &str, admin_key: bool) -> Step<Reply> {
    let session = step!(auth::auth_session(ctx));
    if session.is_some() {
        if admin_key {
            return Step::Php;
        }
        if method == "POST" {
            match peek_body(ctx) {
                Err(()) => return Step::Php,
                Ok(Some(body)) if !strings_ok(&body, &["action", "id", "name"]) => return Step::Php,
                Ok(_) => {}
            }
        }
    }
    // platformProActive() on this request, asked before anything is counted.
    let pro_active = if session.is_some() { step!(gates::pro_active(&pa::probe_copy(ctx))) } else { false };
    step!(pa::bootstrap_status(ctx));
    let Some(session) = session else {
        return json(ctx, json!({"ok": false, "code": "signin_required", "error": "Inicia sesión con tu cuenta para conectar tus servidores."}), 401);
    };
    let uid = session.uid.clone();
    let session_pro = if pro_active {
        let period = step!(auth::period_data(ctx));
        match phpjson::intval(period.as_ref().and_then(|p| phpjson::get(p, "proExpiresAt"))) {
            Ok(v) => v,
            Err(_) => return Step::Php,
        }
    } else {
        0
    };
    let pro_until = match lib.record_owner_pro(&uid, session_pro) {
        Ok(v) => v,
        Err(e) => return fail(ctx, e),
    };
    if method == "GET" {
        let plan = lib.cfg.plan_config(pro_until > nodes::now());
        let servers = match lib.for_owner(&uid).and_then(|list| list.iter().map(|n| lib.view(n)).collect::<nodes::R<Vec<Value>>>()) {
            Ok(v) => v,
            Err(e) => return fail(ctx, e),
        };
        let out = json!({"ok": true, "servers": servers, "max": plan["servers"], "plan": plan,
            "plans": {"free": lib.cfg.plan_config(false), "pro": lib.cfg.plan_config(true)}, "heartbeatSeconds": nodes::HEARTBEAT_SECONDS});
        return Step::Go(hcs::json_reply(std::mem::take(&mut ctx.out), &out, 200));
    }
    if method != "POST" {
        return json(ctx, json!({"ok": false, "error": "Method not allowed."}), 405);
    }
    let Some(same) = same_origin_xhr(ctx) else { return Step::Php };
    if !same {
        return json(ctx, json!({"ok": false, "error": "Same-origin request required."}), 403);
    }
    let rate = step!(security::rate_allow_sliding(ctx, "hnodes_owner", 60, 60, Some(&uid)));
    if !rate.allowed {
        return json(ctx, json!({"ok": false, "error": "Demasiadas acciones seguidas. Espera un momento."}), 429);
    }
    let body = step!(hcs::body(ctx));
    let (Ok(action), Ok(id)) = (phpjson::strval(nodes::get(&body, "action")), phpjson::strval(nodes::get(&body, "id"))) else { return Step::Php };
    let out = match action.as_str() {
        "pair-start" => lib.pair_start(&uid, &session.email, pro_until),
        "open" => lib.open_link(&uid, &id).await,
        _ => lib.owner_action(&uid, &id, &action, &body).await,
    };
    reply(ctx, out)
}

#[cfg(test)]
mod parity {
    use serde_json::json;

    use super::super::e2_harness::{app, assert_same, in_child, rust, session, state, App, Php, Resp, HOST};
    use crate::core::nodes::{code_key, sha256_hex};
    use crate::core::outbound::fake::Fake;
    use crate::core::r5_harness::mask_digits;

    const UID: &str = "0123abcd-0123-4567-89ab-0123456789ab";
    const OTHER: &str = "0123abcd-0123-4567-89ab-0123456789ac";
    const SECRET: &str = "0000000000000000000000000000000000000000000000000000000000000001";
    const TUNNEL: &str = "0123abcd-0123-4567-89ab-0123456789ff";

    /// Masks what is random on each side: server ids (`n` + 10), report ids (`r` + 12), pairing codes, hex runs of 12
    /// or more (tokens, secrets, access keys, file names derived from codes), base64url entry links; then digits.
    fn nmask(s: &str) -> String {
        let mut out = String::new();
        let mut run = String::new();
        let flush = |run: &mut String, out: &mut String| {
            let r = std::mem::take(run);
            let hexish = r.len() >= 12 && r.bytes().all(|b| b.is_ascii_hexdigit());
            let id = (r.len() == 11 && r.starts_with('n')) || (r.len() == 13 && r.starts_with('r'));
            let long = r.len() >= 40;
            out.push_str(if hexish || id || long { "<R>" } else { &r });
        };
        for c in s.chars() {
            if c.is_ascii_alphanumeric() || c == '_' && false {
                run.push(c);
            } else {
                flush(&mut run, &mut out);
                out.push(c);
            }
        }
        flush(&mut run, &mut out);
        let out = out.replace("HCN-", "HCN-<");
        let mut cleaned = String::new();
        let mut skip = 0;
        for (i, c) in out.char_indices() {
            if skip > 0 {
                skip -= 1;
                continue;
            }
            if out[i..].starts_with("HCN-<") {
                cleaned.push_str("HCN-<C>");
                skip = 4 + out[i + 5..].chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '-').count();
                continue;
            }
            cleaned.push(c);
        }
        mask_digits(&cleaned)
    }

    fn files(app: &App) -> Vec<(String, String)> {
        let mut v: Vec<(String, String)> = app.files("nodes").into_iter().filter(|(n, _)| n != ".lock").map(|(n, c)| (nmask(&n), nmask(&String::from_utf8_lossy(&c)))).collect();
        v.sort();
        v
    }

    fn both(app: &App, php: &Php, fake: Option<&Fake>, label: &str, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8], answers: &[(u16, &str)]) -> Resp {
        app.snapshot("nodes", "before", false);
        if let Some(f) = fake {
            for (s, t) in answers {
                f.push(*s, t);
            }
        }
        let p = php.req(method, target, headers, body);
        let php_files = files(app);
        let php_calls = fake.map(|f| f.take()).unwrap_or_default();
        app.snapshot("nodes", "before", true);
        if let Some(f) = fake {
            for (s, t) in answers {
                f.push(*s, t);
            }
        }
        if std::env::var("E2_SHOW").is_ok() { eprintln!("{label}: {} {}", p.status, p.text()); }
        let r = rust(app, method, target, headers, body).unwrap_or_else(|| panic!("{label}: Rust handed it to PHP ({} {})", p.status, p.text()));
        let rust_calls = fake.map(|f| f.take()).unwrap_or_default();
        assert_same(label, &p, &r, nmask);
        assert_eq!(php_files, files(app), "{label}: files");
        assert_eq!(php_calls.len(), rust_calls.len(), "{label}: Cloudflare calls");
        for (a, b) in php_calls.iter().zip(&rust_calls) {
            assert_eq!((a.method.as_str(), nmask(&a.target)), (b.method.as_str(), nmask(&b.target)), "{label}: call");
            assert_eq!(a.headers, b.headers, "{label}: call headers");
            assert_eq!(nmask(&String::from_utf8_lossy(&a.body)), nmask(&String::from_utf8_lossy(&b.body)), "{label}: call body");
        }
        p
    }

    fn node(id: &str, number: i64, owner: &str, extra: serde_json::Value) -> serde_json::Value {
        let mut n = json!({"id": id, "number": number, "owner_uid": owner, "owner_email": "a@b.c", "name": "Mi PC ñ", "os": "linux", "agent": "1.0",
            "port": 8080, "visibility": "private", "status": "active", "owner_pro_until": 0, "secret_hash": sha256_hex(SECRET.as_bytes()),
            "created_at": 1797000000, "updated_at": 1797000000});
        if let (Some(m), Some(e)) = (n.as_object_mut(), extra.as_object()) {
            for (k, v) in e {
                m.insert(k.clone(), v.clone());
            }
        }
        n
    }

    fn seed(app: &App, key: &str, value: &serde_json::Value) {
        let dir = app.app.join("data_storage/nodes");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(format!("{}.json", key.replace(':', "__"))), crate::core::phpjson::encode(value, crate::core::phpjson::UNICODE)).unwrap();
    }

    fn scenario(app: &App, php: &Php, fake: Option<&Fake>, tag: &str, ip: &str) {
        let now = crate::core::auth::now();
        let l = |s: &str| format!("{tag}: {s}");
        let cookie = session(UID, 0);
        let anon = [("Host", HOST), ("X-Forwarded-For", ip)];
        let get = [("Host", HOST), ("X-Forwarded-For", ip), ("Cookie", cookie.as_str())];
        let post = [("Host", HOST), ("X-Forwarded-For", ip), ("Cookie", cookie.as_str()), ("Origin", "http://example.test"), ("X-Requested-With", "XMLHttpRequest")];
        let ok_cf = r#"{"success":true,"result":{"id":"dns0000001"}}"#;
        let tunnel = format!(r#"{{"success":true,"result":{{"id":"{TUNNEL}"}}}}"#);
        let token = r#"{"success":true,"result":"eyJhIjoiYWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXoifQ"}"#;
        app.clear("nodes");
        both(app, php, fake, &l("signed out"), "GET", "/api/nodes", &anon, b"", &[]);
        both(app, php, fake, &l("empty list"), "GET", "/api/nodes", &get, b"", &[]);
        both(app, php, fake, &l("PUT"), "PUT", "/api/nodes", &get, b"", &[]);
        both(app, php, fake, &l("no xhr"), "POST", "/api/nodes", &get, br#"{"action":"pair-start"}"#, &[]);
        both(app, php, fake, &l("bad json"), "POST", "/api/nodes", &post, b"[", &[]);
        let p = both(app, php, fake, &l("pair-start"), "POST", "/api/nodes", &post, br#"{"action":"pair-start"}"#, &[]);
        assert!(p.text().contains("HCN-"), "{}", p.text());
        both(app, php, fake, &l("bad id"), "POST", "/api/nodes", &post, br#"{"action":"rename","id":"x"}"#, &[]);
        both(app, php, fake, &l("missing server"), "POST", "/api/nodes", &post, br#"{"action":"rename","id":"nzzzzzzzzzz"}"#, &[]);
        // Seeded servers: one of the account's, one of another account's.
        app.clear("nodes");
        seed(app, "node:nabcdefgh01", &node("nabcdefgh01", 1, UID, json!({})));
        seed(app, "node:nabcdefgh02", &node("nabcdefgh02", 2, OTHER, json!({"owner_pro_until": now + 9999})));
        seed(app, "seen:nabcdefgh01", &json!({"at": now - 5, "os": "", "agent": "2.0", "uptime": 5, "tunnel": "running", "appUp": true}));
        seed(app, &format!("usage:nabcdefgh01:{}", crate::core::nodes::month(now)), &json!({"bytes": 1234, "updated_at": now}));
        seed(app, "counter", &json!({"n": 2}));
        both(app, php, fake, &l("list"), "GET", "/api/nodes", &get, b"", &[]);
        both(app, php, fake, &l("pair-start at the limit"), "POST", "/api/nodes", &post, br#"{"action":"pair-start"}"#, &[]);
        both(app, php, fake, &l("another owner's"), "POST", "/api/nodes", &post, br#"{"action":"pause","id":"nabcdefgh02"}"#, &[]);
        both(app, php, fake, &l("rename"), "POST", "/api/nodes", &post, "{\"action\":\"rename\",\"id\":\"nabcdefgh01\",\"name\":\" <x> Servidor ñ\\u0001 \"}".as_bytes(), &[(200, &tunnel), (200, ok_cf), (200, r#"{"success":true}"#)]);
        both(app, php, fake, &l("pause"), "POST", "/api/nodes", &post, br#"{"action":"pause","id":"nabcdefgh01"}"#, &[(200, r#"{"success":true}"#)]);
        both(app, php, fake, &l("open paused"), "POST", "/api/nodes", &post, br#"{"action":"open","id":"nabcdefgh01"}"#, &[]);
        both(app, php, fake, &l("resume"), "POST", "/api/nodes", &post, br#"{"action":"resume","id":"nabcdefgh01"}"#, &[(200, r#"{"success":true}"#)]);
        both(app, php, fake, &l("bad port"), "POST", "/api/nodes", &post, br#"{"action":"settings","id":"nabcdefgh01","port":70000}"#, &[]);
        both(app, php, fake, &l("bad visibility"), "POST", "/api/nodes", &post, br#"{"action":"settings","id":"nabcdefgh01","visibility":"all"}"#, &[]);
        both(app, php, fake, &l("public on Gratis"), "POST", "/api/nodes", &post, br#"{"action":"settings","id":"nabcdefgh01","visibility":"public"}"#, &[]);
        both(app, php, fake, &l("settings"), "POST", "/api/nodes", &post, br#"{"action":"settings","id":"nabcdefgh01","port":3000}"#, &[]);
        both(app, php, fake, &l("unknown action"), "POST", "/api/nodes", &post, br#"{"action":"reboot","id":"nabcdefgh01"}"#, &[]);
        both(app, php, fake, &l("open"), "POST", "/api/nodes", &post, br#"{"action":"open","id":"nabcdefgh01"}"#, &[]);
        // The agent.
        let bearer = format!("Bearer nabcdefgh01.{SECRET}");
        let agent = [("Host", HOST), ("X-Forwarded-For", ip), ("Authorization", bearer.as_str())];
        both(app, php, fake, &l("agent GET"), "GET", "/api/nodes/agent", &agent, b"", &[]);
        both(app, php, fake, &l("agent unknown"), "POST", "/api/nodes/agent", &[("Host", HOST), ("X-Forwarded-For", ip), ("Authorization", "Bearer nabcdefgh09.00")], br#"{"action":"heartbeat"}"#, &[]);
        both(app, php, fake, &l("heartbeat"), "POST", "/api/nodes/agent", &agent, br#"{"action":"heartbeat","bytes":5000,"os":"","agent":"3.1","uptime":-4,"tunnel":"running","appUp":false}"#, &[(200, token)]);
        both(app, php, fake, &l("heartbeat with key"), "POST", "/api/nodes/agent", &agent, br#"{"action":"heartbeat","hasKey":true,"keyId":"x","hasToken":true}"#, &[]);
        both(app, php, fake, &l("agent other action"), "POST", "/api/nodes/agent", &agent, br#"{"action":"reboot"}"#, &[]);
        both(app, php, fake, &l("claim bad code"), "POST", "/api/nodes/agent", &anon, br#"{"action":"claim","code":"nope"}"#, &[]);
        both(app, php, fake, &l("claim unknown code"), "POST", "/api/nodes/agent", &anon, br#"{"action":"claim","code":"HCN-2345-6789"}"#, &[]);
        seed(app, &code_key("HCN-2345-6789"), &json!({"uid": OTHER, "email": "b@c.d", "at": now, "pro_until": now + 9999, "__exp": now + 600}));
        both(app, php, fake, &l("claim"), "POST", "/api/nodes/agent", &anon, br#"{"action":"claim","code":"hcn 2345 6789","name":"Casa","os":"win","agent":"1.2","port":8081}"#, &[(200, &tunnel), (200, ok_cf), (200, r#"{"success":true}"#)]);
        both(app, php, fake, &l("delete"), "POST", "/api/nodes", &post, br#"{"action":"delete","id":"nabcdefgh01"}"#, &[(200, r#"{"success":true}"#), (200, r#"{"success":true}"#), (200, r#"{"success":true}"#)]);
        // Reports.
        let form = [("Host", HOST), ("X-Forwarded-For", ip), ("Origin", "http://example.test"), ("X-Requested-With", "XMLHttpRequest")];
        both(app, php, fake, &l("report GET"), "GET", "/api/nodes/report", &form, b"", &[]);
        both(app, php, fake, &l("report no reason"), "POST", "/api/nodes/report", &form, br#"{"server":"s2.hashcodcodespace.dev","reason":"x"}"#, &[]);
        both(app, php, fake, &l("report short"), "POST", "/api/nodes/report", &form, br##"{"server":"#2","reason":"spam","details":"corto"}"##, &[]);
        both(app, php, fake, &l("report bad contact"), "POST", "/api/nodes/report", &form, br#"{"server":"2","reason":"spam","details":"Esto es spam de verdad.","contact":"x@"}"#, &[]);
        both(app, php, fake, &l("report"), "POST", "/api/nodes/report", &form, "{\"server\":\"https://S2.hashcodcodespace.dev/x\",\"reason\":\"phishing\",\"details\":\"  Pide contraseñas\\u0007 del banco  \",\"contact\":\"A@B.co\",\"url\":\"https://s2.hashcodcodespace.dev/login\"}".as_bytes(), &[]);
        both(app, php, fake, &l("report no xhr"), "POST", "/api/nodes/report", &anon, br#"{"server":"2"}"#, &[]);
        assert!(rust(app, "POST", "/api/nodes/report", &form, br#"{"server":"mi-web.p.hashcodcodespace.dev","reason":"spam","details":"0123456789"}"#).is_none(), "projects stay in PHP");
    }

    #[test]
    #[ignore]
    fn e2parity_nodes() {
        if !in_child() {
            return;
        }
        let app = app();
        let php = app.serve("router.php");
        scenario(&app, &php, None, "no Cloudflare", "10.4.0.1");
        drop(php);

        let fake = Fake::start();
        let mut app = super::super::e2_harness::app();
        app.set("CLOUDFLARE_API_TOKEN", "cf-token");
        app.set("CLOUDFLARE_ACCOUNT_ID", "0123456789abcdef0123456789abcdef");
        app.set("CLOUDFLARE_ZONE_ID", "fedcba9876543210fedcba9876543210");
        app.set("APP_ENV", "test");
        app.set("HASHCOD_CLOUDFLARE_API_BASE", &fake.url());
        std::env::set_var("APP_ENV", "test");
        std::env::set_var("HASHCOD_CLOUDFLARE_API_BASE", fake.url());
        let php = app.serve("router.php");
        scenario(&app, &php, Some(&fake), "Cloudflare", "10.4.0.2");

        // A service key: the account's Pro would be asked of GoTrue.
        let mut app = super::super::e2_harness::app();
        app.set("HASHCOD_AUTH_SUPABASE_SERVICE_KEY", "service-key");
        let cookie = session(UID, 0);
        assert!(rust(&app, "GET", "/api/nodes", &[("Host", HOST), ("Cookie", cookie.as_str())], b"").is_none());
        let _ = state;
    }
}
