//! `/api/hashcod-text-editor` (GET load, POST save), moved from `hashcod-text-editor.php`: the liquid-glass text editor's
//! persistence, keyed by the editor's client id.
//!
//! router.php runs `platformPeriodGuard(true)` and `pqaRequirePermitForMutation` before it; the controller runs no
//! `securityBootstrap`. Only the local-file branch is answered here: with Supabase configured (PostgREST load and upsert)
//! or the shared store in use (`l8usEnabled`), PHP answers. Without Supabase, PHP's cloud load and save fail at once
//! (`supabaseRequest` returns before any network call), so the answer is `cloud_available: false` and `saved: local`.

use chrono::DateTime;
use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use super::{Fut, Route};
use crate::core::phpjson::{self, NeedsPhp};
use crate::core::{auth, gates, pqa_permit, same_origin, security, state_files, supabase_cfg, Ctx, Reply, Step};
use crate::{step, State};

const PATH: &str = "/api/hashcod-text-editor";
const MAX_BYTES: usize = 65536;
const EDITOR: &str = "tagspaces-editorText+nuthouse01-text-tools";

pub fn route_for(path: &str) -> Option<Route> {
    (path == PATH).then_some(Route { handler: handle, max_body: 1 << 20 })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        step!(gates::platform_period_guard(state, ctx, true, true).await);
        step!(pqa_permit::require_for_mutation(ctx, PATH));
        serve(ctx, auth::now())
    })
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn json_reply(ctx: &mut Ctx, status: u16, payload: &Value) -> Reply {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
    r.header("Pragma", "no-cache");
    r.body = phpjson::encode(payload, phpjson::UNICODE_SLASHES);
    r
}

/// `hteNormalizeText`: CRLF and CR → LF, control characters other than tab and LF removed, a leading BOM dropped.
fn normalize_text(content: &str) -> String {
    let s = content.replace("\r\n", "\n").replace('\r', "\n");
    let s: String = s.chars().filter(|&c| !matches!(c as u32, 0x00..=0x08 | 0x0B | 0x0C | 0x0E..=0x1F | 0x7F)).collect();
    s.strip_prefix('\u{feff}').map(str::to_string).unwrap_or(s)
}

/// `hteClientId`.
fn client_id(raw: &str) -> String {
    let id = phpjson::trim(raw);
    let ok = |s: &str| (16..=96).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
    if phpjson::dollar_match(id, ok) { id.to_string() } else { String::new() }
}

/// `hteOwnerKey`: auth.php is not loaded on this path, so the pepper is `envValue('L8_AUTH_PEPPER', <default>)`.
fn owner_key(ctx: &Ctx, client: &str) -> String {
    let pepper = ctx.env.value("L8_AUTH_PEPPER");
    let pepper = if pepper.is_empty() { "hashcod-text-editor-owner".to_string() } else { pepper };
    let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(pepper.as_bytes()).expect("any key length");
    mac.update(client.as_bytes());
    format!("visitor_{}", &hex(&mac.finalize().into_bytes())[..40])
}

fn local_path(ctx: &Ctx, owner: &str) -> std::path::PathBuf {
    let dir = ctx.env.app_dir.join("data_storage/text_editor");
    state_files::mkdir_0700(&dir);
    state_files::chmod(&dir, 0o700);
    dir.join(format!("{}.json", &hex(&Sha256::digest(owner.as_bytes()))[..48]))
}

/// `hteLocalLoad`: `None` for `['ok' => false]`; otherwise content and updated_at (`None` = null).
fn local_load(ctx: &Ctx, owner: &str) -> Result<Option<(String, Option<String>)>, NeedsPhp> {
    let path = local_path(ctx, owner);
    if !path.is_file() {
        return Ok(Some((String::new(), None)));
    }
    let Ok(raw) = std::fs::read(&path) else { return Ok(Some((String::new(), None))) };
    match phpjson::decode(&raw)? {
        Some(v) if phpjson::is_array(&v) => {
            Ok(Some((phpjson::strval(phpjson::get(&v, "content"))?, Some(phpjson::strval(phpjson::get(&v, "updated_at"))?))))
        }
        _ => Ok(None),
    }
}

/// `gmdate('c')`.
fn gmdate_c(t: i64) -> String {
    DateTime::from_timestamp(t, 0).map(|d| d.format("%Y-%m-%dT%H:%M:%S+00:00").to_string()).unwrap_or_default()
}

fn xhr(ctx: &Ctx) -> Step<bool> {
    match same_origin::server_var(ctx, "HTTP_X_REQUESTED_WITH") {
        Ok(v) => Step::Go(v.unwrap_or_default().eq_ignore_ascii_case("XMLHttpRequest")),
        Err(()) => Step::Php,
    }
}

/// The controller itself (what PHP runs once router.php's guards let the request through).
pub(crate) fn serve(ctx: &mut Ctx, now: i64) -> Step<Reply> {
    // Supabase or the shared store: PHP answers (decided before anything is counted or touched).
    if !step!(supabase_cfg::local_files_only(&ctx.env)) {
        return Step::Php;
    }
    let method = ctx.method.as_str().to_ascii_uppercase();
    if method != "GET" && method != "POST" {
        ctx.out.header("Allow", "GET, POST");
        return Step::Go(json_reply(ctx, 405, &json!({"ok": false, "error": "Método no permitido."})));
    }
    let https = auth::is_https(ctx);
    if !step!(same_origin::same_origin(ctx, &["", "same-origin", "same-site"], https)) {
        return Step::Go(json_reply(ctx, 403, &json!({"ok": false, "error": "Origen no autorizado."})));
    }
    let mut body = json!([]);
    if method == "POST" {
        if !step!(xhr(ctx)) {
            return Step::Go(json_reply(ctx, 403, &json!({"ok": false, "error": "Solicitud no autorizada."})));
        }
        let rate = step!(security::rate_allow_sliding(ctx, "hashcod_text_editor", 90, 60, None));
        if !rate.allowed {
            return Step::Go(json_reply(ctx, 429, &json!({"ok": false, "error": "Demasiados guardados seguidos.", "retry_after": rate.retry_after})));
        }
        // hteReadJson: up to HTE_MAX_BYTES + 4097 bytes are read.
        let raw = &ctx.body[..ctx.body.len().min(MAX_BYTES + 4097)];
        let blank = raw.iter().all(|b| matches!(b, b' ' | b'\t' | b'\n' | b'\r' | b'\0' | b'\x0B'));
        if !blank {
            if raw.len() > MAX_BYTES + 4096 {
                return Step::Go(json_reply(ctx, 413, &json!({"ok": false, "error": "El texto supera el límite permitido."})));
            }
            body = match phpjson::decode(raw) {
                Ok(Some(v)) if phpjson::is_array(&v) => v,
                Ok(_) => return Step::Go(json_reply(ctx, 400, &json!({"ok": false, "error": "JSON inválido."}))),
                Err(NeedsPhp) => return Step::Php,
            };
        }
    }
    let raw_id = match phpjson::get(&body, "client_id") {
        Some(v) => match phpjson::strval(Some(v)) {
            Ok(s) => s,
            Err(NeedsPhp) => return Step::Php,
        },
        None => {
            if ctx.query.split('&').any(|p| crate::core::url_decode(p.split('=').next().unwrap_or("")).trim_start().starts_with("client_id[")) {
                return Step::Php; // $_GET['client_id'] would be an array
            }
            ctx.get("client_id").unwrap_or_default()
        }
    };
    let client = client_id(&raw_id);
    if client.is_empty() {
        return Step::Go(json_reply(ctx, 400, &json!({"ok": false, "error": "Identificador de editor inválido."})));
    }
    let owner = owner_key(ctx, &client);

    if method == "GET" {
        let local = match local_load(ctx, &owner) {
            Ok(l) => l,
            Err(NeedsPhp) => return Step::Php,
        };
        // hteNewest(cloud = ['ok' => false], local) is local, whatever it holds.
        let payload = match local {
            Some((content, updated_at)) => json!({
                "ok": true, "content": content, "updated_at": updated_at, "source": "local", "cloud_available": false,
            }),
            None => json!({"ok": true, "content": "", "updated_at": null, "source": "empty", "cloud_available": false}),
        };
        return Step::Go(json_reply(ctx, 200, &payload));
    }

    let content = match phpjson::strval(phpjson::get(&body, "content")) {
        Ok(s) => normalize_text(&s),
        Err(NeedsPhp) => return Step::Php,
    };
    if content.len() > MAX_BYTES {
        return Step::Go(json_reply(ctx, 413, &json!({"ok": false, "error": "El texto supera 64 KB."})));
    }
    let updated_at = gmdate_c(now);
    let payload = phpjson::encode(&json!({"content": content, "updated_at": updated_at, "editor": EDITOR, "version": 2}), phpjson::UNICODE_SLASHES);
    let path = local_path(ctx, &owner);
    if !state_files::write_atomic_flock(&path, &payload) {
        return Step::Go(json_reply(ctx, 503, &json!({"ok": false, "error": "No se pudo guardar el texto."})));
    }
    Step::Go(json_reply(ctx, 200, &json!({"ok": true, "updated_at": updated_at, "saved": "local", "cloud_available": false})))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_and_ids() {
        assert_eq!(normalize_text("\u{feff}a\r\nb\rc\u{0}\u{7}\td\u{7f}"), "a\nb\nc\td");
        assert_eq!(normalize_text("x\u{feff}"), "x\u{feff}");
        assert_eq!(client_id("  abcdefghijklmnop "), "abcdefghijklmnop");
        assert_eq!(client_id("abcdefghijklmnop\n"), "abcdefghijklmnop");
        assert_eq!(client_id("short"), "");
        assert_eq!(client_id("abcdefghijklmnop!"), "");
        assert_eq!(gmdate_c(1797642058), "2026-12-19T01:00:58+00:00");
    }
}
