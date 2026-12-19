//! `/api/hashcod-file-text` (hashcod-file-text.php): «hashcod ver "archivo"» of Hashcod Command. The browser posts the
//! bytes of a file it already opened with its access code; `hashcod-docmd` (OpencriptG's offline converter) turns them
//! into Markdown. Nothing is stored.
//!
//! router.php reaches it as a bootstrap controller: its gates and platform period guard (Pro, peak hours), then
//! `REQUEST_URI` rewritten to `/api/admin-device/status` and the controller: `securityBootstrap('api')`, POST only, a
//! signed-in account, the same origin, 30 conversions a minute per account, the name (`X-Hashcod-File-Name`), at most
//! 20 MB, then the converter, run as PHP runs it: same program (`HASHCOD_DOCMD_BIN`, else `/usr/local/bin/hashcod-docmd`),
//! same arguments (the file's base name), the bytes on stdin, `PATH=/usr/bin:/bin` as its only environment, the
//! system temporary directory as its working directory, 30 seconds before it is killed, its output cut past 48 MB.
//!
//! Handed to PHP before anything is counted: the shared Redis state configured (the rate limit lives there) and a
//! signed-in session PHP must confirm with the account service (`auth::auth_session`). Bodies over 20 MB, or without a
//! declared length, go to PHP unread (the pipeline's limit), which refuses them as before.

use std::io::{Read, Write};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Map, Value};

use super::{Fut, Route};
use crate::core::gates::{php_intval, php_str};
use crate::core::phpjson;
use crate::core::router_steps::{php_empty, php_index};
use crate::core::{auth, gates, security, Ctx, Reply, Step};
use crate::{step, State};

const PATH: &str = "/api/hashcod-file-text";
/// `HFT_MAX_BYTES`, `HFT_MAX_MARKDOWN`, `HFT_TIMEOUT`.
const MAX_BYTES: usize = 20 * 1024 * 1024;
const MAX_MARKDOWN: usize = 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(30);
const MAX_OUTPUT: usize = 48 * 1024 * 1024;

pub fn route_for(path: &str) -> Option<Route> {
    (path == PATH).then_some(Route { handler: handle, max_body: MAX_BYTES })
}

pub fn self_prelude(path: &str) -> bool {
    path == PATH
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx, true))
}

/// `hftJson($payload, $status)` on top of the headers sent so far.
fn reply(ctx: &mut Ctx, payload: Value, status: u16) -> Step<Reply> {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store, private");
    r.header("X-Content-Type-Options", "nosniff");
    r.body = phpjson::encode(&payload, phpjson::UNICODE_SLASHES);
    Step::Halt(r)
}

fn fail(ctx: &mut Ctx, error: &str, status: u16) -> Step<Reply> {
    reply(ctx, json!({"ok": false, "error": error}), status)
}

/// `mb_substr($s, 0, $n)`.
fn mb_substr(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

/// `(string)($a[$k] ?? '')`.
fn sval(v: Option<&Value>) -> String {
    v.map(php_str).unwrap_or_default()
}

/// `hftReview($r)`.
fn review(r: Option<&Value>) -> Value {
    let Some(r) = r.filter(|r| r.is_object() || r.is_array()) else { return Value::Null };
    let Some(Value::String(sha)) = php_index(r, "sha256") else { return Value::Null };
    if sha.len() != 64 || !sha.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c)) {
        return Value::Null;
    }
    let list = |v: Option<&Value>| -> Value {
        let items: Vec<Value> = match v {
            Some(v @ (Value::Object(_) | Value::Array(_))) => phpjson::values(v).into_iter().filter_map(|x| x.as_str().map(|s| json!(mb_substr(s, 300)))).take(20).collect(),
            _ => Vec::new(),
        };
        Value::Array(items)
    };
    let mut out = Map::new();
    out.insert("sha256".into(), json!(sha));
    out.insert("kind".into(), json!(mb_substr(&sval(php_index(r, "kind").filter(|v| !v.is_null())), 60)));
    out.insert("script".into(), json!(!php_empty(php_index(r, "script"))));
    out.insert("notes".into(), list(php_index(r, "notes")));
    out.insert("signs".into(), list(php_index(r, "signs")));
    out.insert("notable".into(), json!(!php_empty(php_index(r, "notable"))));
    Value::Object(out)
}

/// `is_file($bin) && is_executable($bin)`.
fn executable(bin: &str) -> bool {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(bin).is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
}

/// `hftConvert($bin, $name, $data)`: the converter's standard output (`None` where `proc_open` fails).
fn convert(bin: &str, name: &[u8], data: Vec<u8>) -> Option<Vec<u8>> {
    use std::os::unix::ffi::OsStrExt;
    let mut child = Command::new(bin)
        .arg(std::ffi::OsStr::from_bytes(name))
        .env_clear()
        .env("PATH", "/usr/bin:/bin")
        .current_dir(std::env::temp_dir())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .ok()?;
    let mut stdin = child.stdin.take()?;
    let mut stdout = child.stdout.take()?;
    let mut stderr = child.stderr.take()?;
    std::thread::spawn(move || {
        let _ = stdin.write_all(&data); // a converter that stops reading early just gets the rest dropped
    });
    std::thread::spawn(move || {
        let mut sink = [0u8; 65536];
        while matches!(stderr.read(&mut sink), Ok(n) if n > 0) {} // discarded: the content is never logged
    });
    let out = Arc::new(Mutex::new(Vec::new()));
    let done = Arc::new(Mutex::new(false));
    {
        let (out, done) = (out.clone(), done.clone());
        std::thread::spawn(move || {
            let mut buf = [0u8; 65536];
            loop {
                match stdout.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        let mut o = out.lock().unwrap();
                        o.extend_from_slice(&buf[..n]);
                        if o.len() > MAX_OUTPUT {
                            break;
                        }
                    }
                }
            }
            *done.lock().unwrap() = true;
        });
    }
    let deadline = Instant::now() + TIMEOUT;
    loop {
        if *done.lock().unwrap() || out.lock().unwrap().len() > MAX_OUTPUT || Instant::now() > deadline {
            break;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    if !matches!(child.try_wait(), Ok(Some(_))) {
        let _ = child.kill();
    }
    let _ = child.wait();
    let result = out.lock().unwrap().clone();
    Some(result)
}

/// `mb_strcut($s, 0, $n, 'UTF-8')` for valid UTF-8: the longest prefix of at most `n` bytes that ends on a character.
fn mb_strcut(s: &str, n: usize) -> String {
    let mut end = n.min(s.len());
    while end > 0 && !s.is_char_boundary(end) {
        end -= 1;
    }
    s[..end].to_string()
}

pub(super) async fn serve(state: &State, ctx: &mut Ctx, prelude: bool) -> Step<Reply> {
    // ---- What would end in PHP, decided before anything is counted.
    if security::shared_state_configured() {
        return Step::Php;
    }
    let session = step!(auth::auth_session(ctx));

    // ---- router.php, then the controller.
    if prelude {
        step!(gates::router_prelude(state, ctx).await);
    }
    ctx.path = "/api/admin-device/status".to_string();
    step!(security::bootstrap(ctx, "api"));
    if ctx.method.as_str() != "POST" {
        return fail(ctx, "Método no permitido.", 405);
    }
    let Some(session) = session else {
        return reply(ctx, json!({"ok": false, "code": "signin_required", "error": "Inicia sesión para ver tus archivos."}), 401);
    };
    let xrw = crate::core::router_steps::server_var(ctx, "HTTP_X_REQUESTED_WITH").unwrap_or_default();
    if !auth::origin_allowed(ctx) || !xrw.eq_ignore_ascii_case("XMLHttpRequest") {
        return fail(ctx, "Same-origin request required.", 403);
    }
    let rate = step!(security::rate_allow_sliding(ctx, "file-text", 30, 60, Some(&session.uid)));
    if !rate.allowed {
        return fail(ctx, "Demasiadas consultas seguidas. Espera un momento.", 429);
    }

    let raw_name = ctx.headers.get("x-hashcod-file-name").map(|v| v.as_bytes().to_vec()).unwrap_or_default();
    let decoded = crate::core::app_files::rawurldecode(&raw_name);
    let replaced: Vec<u8> = decoded.iter().map(|&b| if b == b'\\' { b'/' } else { b }).collect();
    let name = crate::core::php_text::basename(&replaced).to_vec();
    if name.is_empty() || name.len() > 255 || name.iter().any(|&b| b < 0x20 || b == 0x7f) || std::str::from_utf8(&name).is_err() {
        return fail(ctx, "Nombre de archivo no válido.", 400);
    }
    let declared = ctx.header("content-length").map(|v| crate::core::router_steps::php_intval_str(&v)).unwrap_or(0);
    if declared > MAX_BYTES as i64 || ctx.body.len() > MAX_BYTES {
        return fail(ctx, "El archivo supera 20 MB: descárgalo para abrirlo.", 413);
    }
    if ctx.body.is_empty() {
        return fail(ctx, "El archivo está vacío.", 422);
    }
    let bin = std::env::var("HASHCOD_DOCMD_BIN").ok().filter(|v| !v.is_empty() && v != "0").unwrap_or_else(|| "/usr/local/bin/hashcod-docmd".into());
    if !executable(&bin) {
        return fail(ctx, "El conversor no está disponible ahora. Intenta de nuevo más tarde.", 503);
    }
    let data = std::mem::take(&mut ctx.body);
    let out = tokio::task::spawn_blocking(move || convert(&bin, &name, data)).await.ok().flatten();
    let res = match out.map(|o| phpjson::decode(&o)) {
        Some(Ok(Some(v @ (Value::Object(_) | Value::Array(_))))) => v,
        _ => return fail(ctx, "No se pudo convertir el archivo a tiempo.", 504),
    };
    if php_empty(php_index(&res, "ok")) {
        let err = match php_index(&res, "error") {
            Some(Value::String(e)) if !e.is_empty() => mb_substr(e, 300),
            _ => "No se pudo leer el archivo.".to_string(),
        };
        let mut chars = err.chars();
        let first: String = chars.next().map(|c| c.to_uppercase().collect()).unwrap_or_default();
        let message = format!("{first}{}{}", chars.as_str(), if err.ends_with('.') { "" } else { "." });
        return reply(ctx, json!({"ok": false, "error": message, "review": review(php_index(&res, "review"))}), 422);
    }
    let md = match php_index(&res, "markdown") {
        Some(Value::String(s)) => s.clone(),
        _ => String::new(),
    };
    let truncated = md.len() > MAX_MARKDOWN;
    let md = if truncated { mb_strcut(&md, MAX_MARKDOWN) } else { md };
    let warnings: Vec<Value> = match php_index(&res, "warnings") {
        Some(v @ (Value::Object(_) | Value::Array(_))) => phpjson::values(v).into_iter().filter_map(|w| w.as_str().map(|s| json!(mb_substr(s, 200)))).take(5).collect(),
        _ => Vec::new(),
    };
    let count = |k: &str| php_index(&res, k).filter(|v| !v.is_null()).map(php_intval).unwrap_or(0).max(0);
    let mut payload = Map::new();
    payload.insert("ok".into(), json!(true));
    payload.insert("markdown".into(), json!(md));
    payload.insert("format".into(), json!(mb_substr(&sval(php_index(&res, "format").filter(|v| !v.is_null())), 60)));
    payload.insert("title".into(), json!(mb_substr(&sval(php_index(&res, "title").filter(|v| !v.is_null())), 200)));
    payload.insert("pages".into(), json!(count("pages")));
    payload.insert("words".into(), json!(count("words")));
    payload.insert("warnings".into(), Value::Array(warnings));
    payload.insert("truncated".into(), json!(truncated));
    payload.insert("review".into(), review(php_index(&res, "review")));
    reply(ctx, Value::Object(payload), 200)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn helpers() {
        assert_eq!(mb_strcut("añb", 2), "a");
        assert_eq!(mb_strcut("añb", 3), "añ");
        assert_eq!(review(Some(&json!({"sha256": "x"}))), Value::Null);
        let r = review(Some(&json!({"sha256": "a".repeat(64), "kind": "pdf", "script": 1, "notes": ["n", 3, "m"], "signs": {"a": "s"}})));
        assert_eq!(r, json!({"sha256": "a".repeat(64), "kind": "pdf", "script": true, "notes": ["n", "m"], "signs": ["s"], "notable": false}));
    }
}
