//! The IPv6 server pages the admin's CCS terminal publishes (ccs-ipv6-lib.php `ccsIpv6Serve`, docs/CCS_IPV6_ADMIN.md):
//!
//!   /ipv6                         the index page (admin only)
//!   /ipv6/<address>[/index.html]  the commit page
//!   /ipv6/<address>/commit.coffee, commit.yaml, commit.json, api/commit, favicon.svg
//!   /ipv6/<address>/api/transfers GET/HEAD the saved transfer cards, POST one card
//!
//! router.php serves these right after its first gates (TRACE, project hosts, VPN, RaaS debt), before the web security
//! bootstrap: the handler runs those itself (`self_prelude`). Access is `adminCredentialAuthorized()`: outside the
//! admin network it is refused without reading any admin state; inside, `core::admin_auth` reads the ticket, the
//! database (dual entry) and, without a valid ticket, the PHP session.
//!
//! Handed to PHP: a path with `%` escapes (PHP decodes it with `rawurldecode`), and an address whose normal form glibc
//! writes with an embedded IPv4 part, or that PHP's `FILTER_VALIDATE_IP` and Rust's parser judge differently.

use serde_json::{json, Value};

use super::{Fut, Route};
use crate::core::admin_auth::{self as aa, admin_json, Admin};
use crate::core::router_steps::with_default_content_type;
use crate::core::{gates, phpjson, security, Ctx, Reply, Step};
use crate::{step, State};

pub fn route_for(path: &str) -> Option<Route> {
    (path == "/ipv6" || path.starts_with("/ipv6/")).then_some(Route { handler: handle, max_body: 1 << 20 })
}

pub fn self_prelude(path: &str) -> bool {
    route_for(path).is_some()
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        let head = ctx.method == hyper::Method::HEAD;
        crate::core::router_steps::head_without_body(head, serve(state, ctx).await)
    })
}

/* ---------------------------------------------------------------- addresses ---------------------------------------------------------------- */

/// `_php_filter_validate_ipv6()` (ext/filter) for strings without an embedded IPv4 part.
fn php_valid_ipv6(s: &str) -> bool {
    let b = s.as_bytes();
    if !b.contains(&b':') {
        return false;
    }
    let (mut i, end) = (0usize, b.len());
    let mut compressed = false;
    let mut blocks = 0;
    while i < end {
        if b[i] == b':' {
            i += 1;
            if i >= end {
                return false;
            }
            if b[i] == b':' {
                if compressed {
                    return false;
                }
                compressed = true;
                blocks += 1;
                i += 1;
                if i == end {
                    return blocks <= 8;
                }
            } else if i - 1 == 0 {
                return false;
            }
        }
        let start = i;
        while i < end && b[i].is_ascii_hexdigit() {
            i += 1;
        }
        let n = i - start;
        if !(1..=4).contains(&n) {
            return false;
        }
        blocks += 1;
        if blocks > 8 {
            return false;
        }
    }
    (compressed && blocks <= 8) || blocks == 8
}

/// `ccsNormalizeIpv6($addr)`: `Ok(None)` not an IPv6 address, `Err` where PHP's answer is not reproduced.
fn normalize(addr: &str) -> Result<Option<String>, ()> {
    let a = crate::core::env::php_trim(addr).to_ascii_lowercase();
    if a.contains('.') || !a.bytes().all(|c| c.is_ascii_hexdigit() || c == b':') {
        // FILTER_VALIDATE_IP takes only hex digits, colons and an IPv4 tail
        return if a.contains('.') { Err(()) } else { Ok(None) };
    }
    let php = security::filter_valid_ip(&a, false);
    debug_assert_eq!(php, php_valid_ipv6(&a));
    let parsed = a.parse::<std::net::Ipv6Addr>().ok();
    match (php, parsed) {
        (false, None) => Ok(None),
        (true, Some(ip)) => {
            let s = ip.segments();
            if s[..6] == [0; 6] && s[6] != 0 {
                return Err(()); // glibc's inet_ntop writes ::a.b.c.d
            }
            Ok(Some(ip.to_string().to_ascii_lowercase()))
        }
        _ => Err(()),
    }
}

#[cfg(test)]
pub(super) fn normalize_for_tests(addr: &str) -> Result<Option<String>, ()> {
    normalize(addr)
}

/* ---------------------------------------------------------------- the store ---------------------------------------------------------------- */

/// `ccsRoot()`: `CCS_IPV6_ROOT` (absolute, no `..`) or `data_storage/ccs-ipv6`, created 0700.
fn root(ctx: &Ctx) -> std::path::PathBuf {
    let env = std::env::var("CCS_IPV6_ROOT").ok().filter(|v| v.starts_with('/') && !v.contains(".."));
    let dir = env.map(std::path::PathBuf::from).unwrap_or_else(|| ctx.env.app_dir.join("data_storage/ccs-ipv6"));
    if !dir.is_dir() {
        use std::os::unix::fs::DirBuilderExt;
        let _ = std::fs::DirBuilder::new().recursive(true).mode(0o700).create(&dir);
    }
    dir
}

/// `ccsIndex()` read without side effects.
fn index_rows(ctx: &Ctx) -> Result<Vec<Value>, ()> {
    let env = std::env::var("CCS_IPV6_ROOT").ok().filter(|v| v.starts_with('/') && !v.contains(".."));
    let dir = env.map(std::path::PathBuf::from).unwrap_or_else(|| ctx.env.app_dir.join("data_storage/ccs-ipv6"));
    let Ok(raw) = std::fs::read(dir.join("pages/index.json")) else { return Ok(Vec::new()) };
    let Some(data) = phpjson::decode(&raw).map_err(|_| ())? else { return Ok(Vec::new()) };
    if !phpjson::is_array(&data) {
        return Ok(Vec::new());
    }
    Ok(phpjson::values(&data)
        .into_iter()
        .filter(|r| phpjson::is_array(r) && phpjson::get(r, "ipv6").is_some_and(Value::is_string) && phpjson::get(r, "dir").is_some_and(Value::is_string))
        .cloned()
        .collect())
}

fn s(row: &Value, k: &str) -> String {
    phpjson::get(row, k).and_then(Value::as_str).unwrap_or("").to_string()
}

/// `(string)($row[$k] ?? '')`; `Err` for floats.
fn sv(row: &Value, k: &str) -> Result<String, ()> {
    phpjson::strval(phpjson::get(row, k)).map_err(|_| ())
}

/// `ccsPublicBase()`.
fn public_base(ctx: &Ctx) -> String {
    let host = security::php_server_var(ctx, "HTTP_HOST").unwrap_or_else(|| "hashcodcodespace.dev".into()).to_lowercase();
    let host = match host.rfind(':') {
        Some(i) if i + 1 < host.len() && host[i + 1..].bytes().all(|b| b.is_ascii_digit()) => host[..i].to_string(),
        _ => host,
    };
    let host = if !host.is_empty() && host.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'-') { host } else { "hashcodcodespace.dev".to_string() };
    let https = security::php_server_var(ctx, "HTTP_X_FORWARDED_PROTO").as_deref() == Some("https") || host == "hashcodcodespace.dev" || host == "www.hashcodcodespace.dev";
    format!("{}://{host}/ipv6", if https { "https" } else { "http" })
}

/// PHP's `substr($s, 0, $n)` (bytes; the result may cut a character, then json_encode would fail: `Err`).
fn substr(s: &str, n: usize) -> Result<String, ()> {
    let b = &s.as_bytes()[..s.len().min(n)];
    String::from_utf8(b.to_vec()).map_err(|_| ())
}

struct PubRow {
    ipv6: String,
    path: String,
    repo: String,
    subject: String,
}

/// `ccsPublicRows()` (the fields the index page shows).
fn public_rows(rows: &[Value]) -> Result<Vec<PubRow>, ()> {
    let mut out = Vec::new();
    for r in rows {
        let ipv6 = s(r, "ipv6");
        if normalize(&ipv6)?.is_none() {
            continue;
        }
        out.push(PubRow { path: format!("/ipv6/{ipv6}"), repo: substr(&sv(r, "repo")?, 120)?, subject: substr(&sv(r, "subject")?, 180)?, ipv6 });
        sv(r, "hash")?;
    }
    Ok(out)
}

/* ---------------------------------------------------------------- answers ---------------------------------------------------------------- */

fn text_reply(mut r: Reply, status: u16, body: &str, no_store: bool) -> Reply {
    r.status = status;
    r.header("Content-Type", "text/plain; charset=utf-8");
    if no_store {
        r.header("Cache-Control", "no-store");
    }
    r.body = body.as_bytes().to_vec();
    r
}

fn html_headers(r: &mut Reply, commit_page: bool) {
    r.header("Content-Type", "text/html; charset=utf-8");
    r.header("Cache-Control", "no-store, private");
    r.header("X-Content-Type-Options", "nosniff");
    r.header("Referrer-Policy", "no-referrer");
    r.header("X-Frame-Options", "SAMEORIGIN");
    r.header("X-Robots-Tag", "noindex");
    let script = if commit_page { "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'; " } else { "script-src 'none'; " };
    r.header(
        "Content-Security-Policy",
        format!(
            "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'self'; form-action 'none'; {script}style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://avatars.githubusercontent.com https://api.dicebear.com; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; frame-src 'self' blob:"
        ),
    );
}

/// `htmlspecialchars($v, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8')` of valid UTF-8.
fn esc(v: &str) -> String {
    let mut out = String::with_capacity(v.len());
    for c in v.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#039;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            c => out.push(c),
        }
    }
    out
}

fn index_page(ctx: &Ctx, mut r: Reply, rows: &[PubRow]) -> Reply {
    html_headers(&mut r, false);
    let mut body = String::from("<!doctype html><html lang=\"es\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta name=\"robots\" content=\"noindex\"><title>IPv6 · Hashcod Codespace</title><style>body{margin:0;background:#fff;color:#09090b;font:15px/1.5 ui-sans-serif,system-ui,sans-serif}main{max-width:760px;margin:0 auto;padding:32px 20px 64px}h1{font-size:22px;font-weight:650;letter-spacing:-.02em;margin:0 0 8px}p{color:#3f3f46;margin:0 0 20px}ul{list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:10px}a.row{display:block;padding:14px 16px;border:1px solid #e4e4e7;border-radius:12px;color:inherit;text-decoration:none}a.row:hover{border-color:#09090b}code{font-family:ui-monospace,monospace;font-size:13px}small{display:block;color:#52525b;margin-top:4px}a.back{color:#09090b}</style></head><body><main><h1>Servidores IPv6</h1>");
    body.push_str(&format!("<p>Alias de <code>{}</code>. Se publican desde el admin, en CCS.</p>", esc(&public_base(ctx))));
    if rows.is_empty() {
        body.push_str("<p>Todavía no hay ninguno. En el admin abre CCS, lista un repositorio y ejecuta <code>ipv6 #1</code>.</p>");
    } else {
        body.push_str("<ul>");
        for row in rows {
            let repo = if row.repo.is_empty() { String::new() } else { format!("{} · ", row.repo) };
            body.push_str(&format!("<li><a class=\"row\" href=\"{}\"><code>{}</code><small>{}{}</small></a></li>", esc(&row.path), esc(&row.ipv6), esc(&repo), esc(&row.subject)));
        }
        body.push_str("</ul>");
    }
    body.push_str("<p style=\"margin-top:24px\"><a class=\"back\" href=\"/hashcod-admin#ccs\">Abrir la terminal CCS</a></p></main></body></html>");
    r.body = body.into_bytes();
    r
}

fn send_file(mut r: Reply, file: &std::path::Path, kind: &str, head: bool) -> Reply {
    let Ok(bytes) = std::fs::read(file).map_err(|_| ()).and_then(|b| if file.is_file() { Ok(b) } else { Err(()) }) else {
        return text_reply(r, 404, "No encontrado\n", true);
    };
    r.header("Content-Type", kind);
    r.header("Content-Length", bytes.len().to_string());
    r.header("Cache-Control", "no-store, private");
    r.header("X-Content-Type-Options", "nosniff");
    r.header("X-Frame-Options", "SAMEORIGIN");
    r.header("Referrer-Policy", "no-referrer");
    if !head {
        r.body = bytes;
    }
    r
}

/// `ccsTransfers($dir)`.
fn transfers(ctx: &Ctx, mut r: Reply, dir: &std::path::Path) -> Result<Reply, ()> {
    let file = dir.join("transfers.json");
    let method = ctx.method.as_str();
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store, private");
    r.header("X-Content-Type-Options", "nosniff");
    let stored = || -> Result<Option<Value>, ()> {
        match std::fs::read(&file) {
            Ok(raw) if file.is_file() => phpjson::decode(&raw).map_err(|_| ()),
            _ => Ok(None),
        }
    };
    if method == "GET" || method == "HEAD" {
        let mut body = serde_json::Map::new();
        body.insert("ok".into(), json!(true));
        if let Some(st) = stored()? {
            if phpjson::is_array(&st) && phpjson::get(&st, "coffee").is_some() && phpjson::get(&st, "mcsi").is_some() {
                body.insert("transfers".into(), st);
            }
        }
        if method != "HEAD" {
            r.body = phpjson::encode(&Value::Object(body), phpjson::UNICODE_SLASHES);
        }
        return Ok(r);
    }
    if method != "POST" {
        r.status = 405;
        r.body = "{\"ok\":false,\"error\":\"Método no permitido.\"}".as_bytes().to_vec();
        return Ok(r);
    }
    let raw = &ctx.body[..ctx.body.len().min(65537)];
    let input = if raw.len() <= 65536 { phpjson::decode(raw).map_err(|_| ())? } else { None };
    let block = match &input {
        Some(i) if phpjson::is_array(i) => phpjson::strval(phpjson::get(i, "block_id")).unwrap_or_default(),
        _ => String::new(),
    };
    let card = input.as_ref().filter(|i| phpjson::is_array(i)).and_then(|i| phpjson::get(i, "card")).cloned();
    let Some(card) = card.filter(|c| phpjson::is_array(c)).filter(|_| block == "coffee" || block == "mcsi") else {
        r.status = 400;
        r.body = "{\"ok\":false,\"error\":\"Datos de transferencia inválidos.\"}".as_bytes().to_vec();
        return Ok(r);
    };
    let mut st = match stored()? {
        Some(v) if phpjson::is_array(&v) => v,
        _ => json!({}),
    };
    // `$stored[$block] = $card` on a PHP array: a list gets a string key (it stops being a list).
    let mut map = match st.take() {
        Value::Object(m) => m,
        Value::Array(a) => a.into_iter().enumerate().map(|(i, v)| (i.to_string(), v)).collect(),
        _ => serde_json::Map::new(),
    };
    map.insert(block.clone(), card.clone());
    let tmp = dir.join("transfers.json.tmp");
    let _ = std::fs::write(&tmp, phpjson::encode(&Value::Object(map), phpjson::UNICODE_SLASHES));
    let _ = std::fs::rename(&tmp, &file);
    r.body = phpjson::encode(&json!({"ok": true, "block_id": block, "card": card}), phpjson::UNICODE_SLASHES);
    Ok(r)
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if ctx.path.contains('%') || ctx.query.contains('\u{0}') {
        return Step::Php;
    }
    step!(gates::router_prelude_gates_only(state, ctx).await);
    if ctx.method.as_str() == "OPTIONS" {
        let mut r = std::mem::take(&mut ctx.out);
        r.status = 204;
        return Step::Go(with_default_content_type(r));
    }
    let desktop = security::desktop_bridge_valid(ctx);
    if desktop {
        return Step::Php;
    }
    // What the page needs is read first, so PHP gets anything not reproduced before an admin session is touched.
    let rows = match index_rows(ctx) {
        Ok(r) => r,
        Err(()) => return Step::Php,
    };
    let path = ctx.path.clone();
    let rest = path["/ipv6".len()..].trim_matches('/').to_string();
    let (first, sub) = match rest.split_once('/') {
        Some((a, b)) => (a.to_string(), b.to_string()),
        None => (rest.clone(), String::new()),
    };
    let target = if rest.is_empty() {
        None
    } else {
        let want = match normalize(&first) {
            Ok(w) => w,
            Err(()) => return Step::Php,
        };
        let mut found = None;
        if let Some(want) = want {
            for row in &rows {
                match normalize(&s(row, "ipv6")) {
                    Err(()) => return Step::Php,
                    Ok(Some(have)) if have == want => {
                        found = Some(row.clone());
                        break;
                    }
                    _ => {}
                }
            }
        }
        Some(found)
    };
    let pub_rows = if rest.is_empty() {
        match public_rows(&rows) {
            Ok(r) => Some(r),
            Err(()) => return Step::Php,
        }
    } else {
        None
    };
    if let Some(Some(row)) = &target {
        if s(row, "dir").ends_with('\n') {
            return Step::Php; // the pattern's `$` also takes a final newline
        }
    }

    let ip = aa::client_ip(ctx, false);
    let mut admin = None;
    let authorized = if aa::ip_allowed(&ip, false) {
        let mut a = step!(Admin::prepare(ctx));
        let ok = a.credential_authorized(ctx);
        admin = Some(a);
        ok
    } else {
        false
    };
    let reply = answer(ctx, authorized, pub_rows, target, &sub);
    if let Some(a) = admin {
        a.finish();
    }
    Step::Go(reply)
}

fn answer(ctx: &mut Ctx, authorized: bool, pub_rows: Option<Vec<PubRow>>, target: Option<Option<Value>>, sub: &str) -> Reply {
    let mut r = std::mem::take(&mut ctx.out);
    if !authorized {
        let accept = security::php_server_var(ctx, "HTTP_ACCEPT").unwrap_or_else(|| "text/html".into()).to_lowercase();
        if accept.contains("text/html") {
            r.status = 302;
            r.header("Location", "/hashcod-admin");
            r.header("Cache-Control", "no-store");
            return with_default_content_type(r);
        }
        return admin_json(r, 403, &json!({"ok": false, "error": "Acceso administrativo restringido."}));
    }
    let root = root(ctx);
    let head = ctx.method.as_str() == "HEAD";
    let Some(target) = target else { return index_page(ctx, r, &pub_rows.unwrap_or_default()) };
    let dir = target.and_then(|row| {
        let d = s(&row, "dir");
        (!d.is_empty() && d.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b) || b == b'_')).then(|| root.join("pages").join(d)).filter(|p| p.is_dir())
    });
    let Some(dir) = dir else { return text_reply(r, 404, "No hay un servidor IPv6 con esa dirección.\n", true) };
    if sub.is_empty() || sub == "index.html" {
        let page = dir.join("page.html");
        let Ok(bytes) = std::fs::read(&page).map_err(|_| ()).and_then(|b| if page.is_file() { Ok(b) } else { Err(()) }) else {
            return text_reply(r, 404, "No encontrado\n", false);
        };
        html_headers(&mut r, true);
        r.header("Content-Length", bytes.len().to_string());
        if !head {
            r.body = bytes;
        }
        return r;
    }
    let file = match sub {
        "commit.coffee" => Some(("commit.coffee", "text/plain; charset=utf-8")),
        "commit.yaml" => Some(("commit.yaml", "text/yaml; charset=utf-8")),
        "commit.json" | "api/commit" => Some(("commit.json", "application/json; charset=utf-8")),
        "favicon.svg" => Some(("favicon.svg", "image/svg+xml; charset=utf-8")),
        _ => None,
    };
    if let Some((name, kind)) = file {
        return send_file(r, &dir.join(name), kind, head);
    }
    if sub == "api/transfers" {
        // decided before the session (`transfers` reads only the request and this file)
        return transfers(ctx, r.clone(), &dir).unwrap_or_else(|()| text_reply(r, 500, "", false));
    }
    text_reply(r, 404, "No encontrado\n", false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addresses_like_php() {
        assert_eq!(normalize("2001:DB8::1").unwrap().as_deref(), Some("2001:db8::1"));
        assert_eq!(normalize("2001:0db8:0000:0000:0000:0000:0000:0001").unwrap().as_deref(), Some("2001:db8::1"));
        assert_eq!(normalize("1:2:3:4:5:6:7::").unwrap().as_deref(), Some("1:2:3:4:5:6:7:0"));
        assert_eq!(normalize("nope").unwrap(), None);
        assert_eq!(normalize("1::2:3:4:5:6:7:8").unwrap(), None);
        assert_eq!(normalize(":1::2").unwrap(), None);
        assert_eq!(normalize("12345::1").unwrap(), None);
        assert!(normalize("::1.2.3.4").is_err());
        assert!(normalize("::102:304").is_err());
        assert_eq!(normalize("::1").unwrap().as_deref(), Some("::1"));
        assert_eq!(normalize("::").unwrap().as_deref(), Some("::"));
    }
}
