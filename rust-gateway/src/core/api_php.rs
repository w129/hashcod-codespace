//! What every request that router.php hands to `api.php` goes through before api.php's own route code, and the output
//! handler that wraps its answer (docs/RUST_GATEWAY.md). Shared by the routes ported out of api.php.
//!
//! router.php, for a path it does not serve itself: the generic period guard, `pqaRequirePermitForMutation`,
//! `securityBootstrap('web')`, `OPTIONS` → 204; then `api.php`: `loadEnvFile()`, `securityBootstrap('api')` a second time
//! (its rate buckets count twice, as in PHP), `ob_start('ob_gzhandler')`, the `data_storage`, `uploads` and
//! `data_storage/repos` directories, and the SQLite index (`SuperGlobalDatabase`). `preamble` runs all of that; the
//! route's answer then goes through `finish`, which is what `ob_gzhandler` and the SAPI do to it on the way out.
//!
//! `ob_gzhandler` (PHP 8.3, ext/zlib): the encoding is chosen once from `$_SERVER['HTTP_ACCEPT_ENCODING']` — "gzip"
//! anywhere in it, else "deflate" anywhere (case-sensitive substrings) — and the output is compressed with that coding
//! (`deflate` is the zlib format), with `Content-Encoding` and `Vary: Accept-Encoding` added after the headers the script
//! sent. Without an encoding the body passes unchanged and only `Vary: Accept-Encoding` is added. When the script set a
//! `Content-Length` itself, PHP turns compression off: with an encoding chosen, neither header is added and the body is
//! not compressed. A route that empties the output buffers (`while (ob_get_level()) ob_end_clean();`) before sending
//! removes the handler: nothing is added (`Output::Raw`).
//!
//! Handed to PHP before anything is counted or written (`needs_php`): when one of the `.env` files `loadEnvFile` reads
//! exists (it changes PHP's environment), and when `data_storage/super_database.sqlite` does not exist yet (PHP creates
//! it).

use std::io::Write;
use std::path::Path;

use serde_json::{json, Value};

use super::router_steps::{pqa_require_permit_for_mutation, server_var, with_default_content_type};
use super::{gates, phpjson, security, Ctx, Reply, Step};
use crate::{step, State};

/// The api.php paths whose handlers run router.php's steps (period guard, permit, web bootstrap) themselves through
/// `preamble`, so they decide whether PHP must answer before anything is counted: the pipeline runs only the gates for
/// them (`routes::GATES_ONLY` lists exact paths; these include path families).
pub fn runs_router_steps(path: &str) -> bool {
    matches!(
        path,
        "/api/tokens/status" | "/api/tokens/consume" | "/api/tokens/unlock" | "/api/agents" | "/api/platform/state" | "/api/session/state"
            | "/api/repo/tree" | "/api/repo/file" | "/api/hashcod-craft"
    ) || path.starts_with("/api/agents/")
        || path.starts_with("/api/prs/")
        || path.starts_with("/api/file/get/")
        || path.starts_with("/api/forms-library/")
        || path.starts_with("/api/backend-runtime/")
        || path.starts_with("/api/drawdb-share/gists")
        || path.starts_with("/api/constancia/")
        || super::ai_relay::runs_router_steps(path)
}

/// What only PHP can answer exactly (see the module notes).
pub fn needs_php(ctx: &Ctx) -> bool {
    let app = &ctx.env.app_dir;
    let secrets = &ctx.env.secrets_dir;
    let env_files = [app.join(".env"), secrets.join(".env"), secrets.join("env"), secrets.join(".env.local"), secrets.join("dotenv")];
    env_files.iter().any(|p| p.exists()) || !app.join("data_storage/super_database.sqlite").is_file()
}

/// `if (!file_exists($dir)) @mkdir($dir, 0777, true);`
pub fn ensure_dir(path: &Path) {
    if !path.exists() {
        use std::os::unix::fs::DirBuilderExt;
        let _ = std::fs::DirBuilder::new().recursive(true).mode(0o777).create(path);
    }
}

/// router.php's steps for this path and api.php's preamble, up to its route code. `Halt` for every answer PHP gives on
/// the way (period, permit, bans and rate limits, the router's `OPTIONS` 204); these come before `ob_start`, so they
/// are final as they are. Call `needs_php` first.
pub async fn preamble(state: &State, ctx: &mut Ctx) -> Step<()> {
    let path = ctx.path.clone();
    if !gates::period_bootstrap_route(&path) && gates::period_guard_path(&path) {
        step!(super::router_steps::period_guard(state, ctx, gates::period_requires_pro(&path), gates::period_peak(&path)).await);
    }
    step!(pqa_require_permit_for_mutation(ctx, &path));
    step!(security::bootstrap(ctx, "web"));
    if ctx.method.as_str() == "OPTIONS" {
        let mut reply = ctx.out.clone();
        reply.status = 204;
        return Step::Halt(with_default_content_type(reply));
    }
    // api.php
    step!(security::bootstrap(ctx, "api"));
    let app = ctx.env.app_dir.clone();
    ensure_dir(&app.join("data_storage"));
    ensure_dir(&app.join("uploads"));
    ensure_dir(&app.join("data_storage/repos"));
    Step::Go(())
}

/// The coding `ob_gzhandler` picks for this request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Coding {
    Identity,
    Gzip,
    Deflate,
}

pub fn coding(ctx: &Ctx) -> Coding {
    match server_var(ctx, "HTTP_ACCEPT_ENCODING") {
        Some(v) if v.contains("gzip") => Coding::Gzip,
        Some(v) if v.contains("deflate") => Coding::Deflate,
        _ => Coding::Identity,
    }
}

/// How the answer leaves api.php.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Output {
    /// Through `ob_gzhandler`.
    Buffered,
    /// The route emptied the output buffers first: sent as it is.
    Raw,
}

pub fn gzip(data: &[u8]) -> Vec<u8> {
    let mut enc = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::new(6));
    let _ = enc.write_all(data);
    enc.finish().unwrap_or_default()
}

/// The zlib format, which is what PHP sends as `deflate`.
pub fn zlib(data: &[u8]) -> Vec<u8> {
    let mut enc = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::new(6));
    let _ = enc.write_all(data);
    enc.finish().unwrap_or_default()
}

/// The answer as the client receives it: `ob_gzhandler` (see the module notes), then the SAPI's default
/// `Content-type` when the script sent none.
pub fn finish(ctx: &Ctx, mut reply: Reply, output: Output) -> Reply {
    if output == Output::Buffered {
        let script_length = reply.get_header("content-length").is_some();
        match coding(ctx) {
            Coding::Identity => reply.add_header("Vary", "Accept-Encoding"),
            _ if script_length => {}
            c => {
                if c == Coding::Gzip {
                    reply.body = gzip(&reply.body);
                    reply.header("Content-Encoding", "gzip");
                } else {
                    reply.body = zlib(&reply.body);
                    reply.header("Content-Encoding", "deflate");
                }
                reply.add_header("Vary", "Accept-Encoding");
            }
        }
    }
    with_default_content_type(reply)
}

/// api.php's answer for a route it does not have (`Ruta API desconocida`), before `finish`.
pub fn not_found(ctx: &mut Ctx) -> Reply {
    let mut reply = std::mem::take(&mut ctx.out);
    reply.header("Content-Type", "application/json; charset=utf-8");
    reply.status = 404;
    reply.body = crate::seal::php_json_unicode(&json!({"ok": false, "error": "Not found"}));
    reply
}

/// `header('Content-Type: application/json; charset=utf-8'); echo $body;` on top of the headers sent so far.
pub fn json_reply(ctx: &mut Ctx, status: u16, body: Vec<u8>) -> Reply {
    let mut reply = std::mem::take(&mut ctx.out);
    reply.header("Content-Type", "application/json; charset=utf-8");
    reply.status = status;
    reply.body = body;
    reply
}

/// `json_encode($value, $flags | JSON_PRETTY_PRINT)`: four spaces, `": "`, an empty array as `[]` (PHP arrays: a JSON
/// object here becomes a list when PHP would write one, as in `phpjson::encode`).
pub fn encode_pretty(value: &Value, flags: phpjson::Flags) -> Vec<u8> {
    let mut out = Vec::new();
    write_pretty(value, flags, 0, &mut out);
    out
}

fn indent(out: &mut Vec<u8>, depth: usize) {
    out.push(b'\n');
    out.extend(std::iter::repeat(b' ').take(depth * 4));
}

fn write_pretty(value: &Value, flags: phpjson::Flags, depth: usize, out: &mut Vec<u8>) {
    match value {
        Value::Array(items) => write_items(items.iter().map(|v| (None, v)), items.is_empty(), flags, depth, out),
        Value::Object(map) => {
            let list = map.keys().enumerate().all(|(i, k)| *k == i.to_string());
            if list {
                write_items(map.values().map(|v| (None, v)), map.is_empty(), flags, depth, out);
            } else {
                write_items(map.iter().map(|(k, v)| (Some(k.as_str()), v)), false, flags, depth, out);
            }
        }
        scalar => out.extend(phpjson::encode(scalar, flags)),
    }
}

fn write_items<'a>(items: impl Iterator<Item = (Option<&'a str>, &'a Value)>, empty: bool, flags: phpjson::Flags, depth: usize, out: &mut Vec<u8>) {
    let mut items = items.peekable();
    let object = items.peek().is_some_and(|(k, _)| k.is_some());
    if empty {
        out.extend_from_slice(b"[]");
        return;
    }
    out.push(if object { b'{' } else { b'[' });
    let mut first = true;
    for (key, item) in items {
        if !first {
            out.push(b',');
        }
        first = false;
        indent(out, depth + 1);
        if let Some(k) = key {
            out.extend(phpjson::encode(&Value::String(k.to_string()), flags));
            out.extend_from_slice(b": ");
        }
        write_pretty(item, flags, depth + 1, out);
    }
    indent(out, depth);
    out.push(if object { b'}' } else { b']' });
}

/// `$_GET` with its values as bytes (PHP keeps them unconverted). `None` where PHP's parsing is not reproduced here:
/// array syntax in a name, a name that starts with a space or holds a NUL byte, more than `max_input_vars` pairs.
pub fn query_bytes(query: &str) -> Option<std::collections::HashMap<String, Vec<u8>>> {
    let mut out = std::collections::HashMap::new();
    let pairs: Vec<&str> = query.split('&').filter(|p| !p.is_empty()).collect();
    if pairs.len() > 1000 {
        return None;
    }
    for pair in pairs {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        let key = url_decode_bytes(k);
        if key.is_empty() {
            continue;
        }
        if key.contains(&b'[') || key.contains(&0) || key[0] == b' ' {
            return None;
        }
        let key = String::from_utf8(key).ok()?.replace(['.', ' '], "_");
        out.insert(key, url_decode_bytes(v));
    }
    Some(out)
}

/// `urldecode()` on bytes: `+` is a space, `%XX` a byte.
pub fn url_decode_bytes(s: &str) -> Vec<u8> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => out.push(b' '),
            b'%' if i + 2 < bytes.len() => {
                let hex = |b: u8| (b as char).to_digit(16);
                match (hex(bytes[i + 1]), hex(bytes[i + 2])) {
                    (Some(a), Some(b)) => {
                        out.push((a * 16 + b) as u8);
                        i += 2;
                    }
                    _ => out.push(b'%'),
                }
            }
            b => out.push(b),
        }
        i += 1;
    }
    out
}

/// The value PHP sends for `header('Content-Type: ' . $v)` (`sapi_apply_default_charset`): a `text/…` type without
/// `charset=` gets `;charset=UTF-8` (`default_charset`).
pub fn php_content_type(v: &str) -> String {
    let v = v.trim_start_matches(' ');
    if v.starts_with("text/") && !v.contains("charset=") { format!("{v};charset=UTF-8") } else { v.to_string() }
}

/// `authSessionTokenFromRequest()` (auth.php): a `Bearer` token of the Authorization header (`/Bearer\s+(\S+)/i`
/// anywhere in it), else the `l8_auth_session` cookie when not empty, else `$_GET['token']` when not empty.
pub fn session_token(ctx: &Ctx, get: &std::collections::HashMap<String, Vec<u8>>) -> Vec<u8> {
    if let Some(h) = server_var(ctx, "HTTP_AUTHORIZATION") {
        let b = h.as_bytes();
        let ws = |c: u8| matches!(c, b' ' | b'\t' | b'\n' | b'\x0B' | b'\x0C' | b'\r');
        for i in 0..b.len() {
            if b.len() - i >= 6 && b[i..i + 6].eq_ignore_ascii_case(b"bearer") {
                let spaces = b[i + 6..].iter().take_while(|&&c| ws(c)).count();
                let start = i + 6 + spaces;
                let len = b[start..].iter().take_while(|&&c| !ws(c)).count();
                if spaces > 0 && len > 0 {
                    return b[start..start + len].to_vec();
                }
            }
        }
    }
    let not_empty = |v: &[u8]| !v.is_empty() && v != b"0";
    if let Some(c) = ctx.cookie("l8_auth_session").filter(|c| not_empty(c.as_bytes())) {
        return c.as_bytes().to_vec();
    }
    match get.get("token") {
        Some(t) if not_empty(t) => t.clone(),
        _ => Vec::new(),
    }
}

/// Whether `authValidateSession($token)` would look the token up (accounts, caches, Supabase: PHP's). A token that is
/// empty or shorter than 16 bytes after `trim` is refused right away, without any lookup.
pub fn session_lookup_needed(token: &[u8]) -> bool {
    super::php_text::trim(token).len() >= 16
}

/// Test support: the body as the client reads it after undoing `Content-Encoding`.
#[cfg(test)]
pub fn decoded(headers: &[(String, String)], body: &[u8]) -> Vec<u8> {
    use std::io::Read;
    let coding = headers.iter().rev().find(|(n, _)| n.eq_ignore_ascii_case("content-encoding")).map(|(_, v)| v.as_str());
    let mut out = Vec::new();
    match coding {
        Some("gzip") if !body.is_empty() => flate2::read::GzDecoder::new(body).read_to_end(&mut out).map(|_| out).expect("gzip body"),
        Some("deflate") if !body.is_empty() => flate2::read::ZlibDecoder::new(body).read_to_end(&mut out).map(|_| out).expect("zlib body"),
        _ => body.to_vec(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    fn ctx_with(headers: &[(&str, &str)]) -> Ctx {
        let tmp = std::env::temp_dir();
        let env = std::sync::Arc::new(super::super::env::Env { app_dir: tmp.clone(), secrets_dir: tmp });
        let mut map = hyper::HeaderMap::new();
        for (n, v) in headers {
            map.append(hyper::header::HeaderName::from_bytes(n.as_bytes()).unwrap(), v.parse().unwrap());
        }
        Ctx {
            method: hyper::Method::GET,
            path: "/api/x".into(),
            query: String::new(),
            cookies: super::super::parse_cookies(&map),
            headers: map,
            remote_addr: "127.0.0.1".parse().unwrap(),
            body: Vec::new(),
            out: Reply::new(),
            env,
        }
    }

    #[test]
    fn coding_like_ob_gzhandler() {
        assert_eq!(coding(&ctx_with(&[])), Coding::Identity);
        assert_eq!(coding(&ctx_with(&[("Accept-Encoding", "gzip, deflate, br")])), Coding::Gzip);
        assert_eq!(coding(&ctx_with(&[("Accept-Encoding", "br, deflate")])), Coding::Deflate);
        assert_eq!(coding(&ctx_with(&[("Accept-Encoding", "GZIP")])), Coding::Identity);
        assert_eq!(coding(&ctx_with(&[("Accept-Encoding", "x-gzip")])), Coding::Gzip);
        assert_eq!(coding(&ctx_with(&[("Accept-Encoding", "br")])), Coding::Identity);
    }

    #[test]
    fn finish_compresses_and_adds_vary() {
        let mut r = Reply::new();
        r.header("Content-Type", "application/json");
        r.body = b"{\"ok\":true}".to_vec();
        let plain = finish(&ctx_with(&[]), r.clone(), Output::Buffered);
        assert_eq!(plain.body, r.body);
        assert_eq!(plain.headers, vec![("Content-Type".into(), "application/json".into()), ("Vary".into(), "Accept-Encoding".into())]);
        let gz = finish(&ctx_with(&[("Accept-Encoding", "gzip")]), r.clone(), Output::Buffered);
        assert_eq!(gz.get_header("content-encoding"), Some("gzip"));
        let mut out = Vec::new();
        flate2::read::GzDecoder::new(&gz.body[..]).read_to_end(&mut out).unwrap();
        assert_eq!(out, r.body);
        let df = finish(&ctx_with(&[("Accept-Encoding", "deflate")]), r.clone(), Output::Buffered);
        let mut out = Vec::new();
        flate2::read::ZlibDecoder::new(&df.body[..]).read_to_end(&mut out).unwrap();
        assert_eq!(out, r.body);
        // A Content-Length the script sent turns compression off (and Vary is not added with an encoding chosen).
        let mut cl = r.clone();
        cl.header("Content-Length", "11");
        let sent = finish(&ctx_with(&[("Accept-Encoding", "gzip")]), cl.clone(), Output::Buffered);
        assert_eq!((sent.body.clone(), sent.get_header("vary")), (r.body.clone(), None));
        assert_eq!(finish(&ctx_with(&[]), cl, Output::Buffered).get_header("vary"), Some("Accept-Encoding"));
        let raw = finish(&ctx_with(&[("Accept-Encoding", "gzip")]), r.clone(), Output::Raw);
        assert_eq!(raw.headers, r.headers);
        // No Content-Type sent: the SAPI's default comes last.
        let empty = finish(&ctx_with(&[("Accept-Encoding", "gzip")]), Reply::new(), Output::Buffered);
        assert_eq!(empty.headers.last().unwrap().0, "Content-type");
    }

    #[test]
    fn pretty_like_php() {
        let v = json!({"ok": true, "a": [], "b": [1, {"x": "é/"}], "c": {"0": "z"}});
        assert_eq!(
            String::from_utf8(encode_pretty(&v, phpjson::UNICODE)).unwrap(),
            "{\n    \"ok\": true,\n    \"a\": [],\n    \"b\": [\n        1,\n        {\n            \"x\": \"é\\/\"\n        }\n    ],\n    \"c\": [\n        \"z\"\n    ]\n}"
        );
        assert_eq!(encode_pretty(&json!([]), phpjson::UNICODE), b"[]");
    }
}
