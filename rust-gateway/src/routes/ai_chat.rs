//! `/api/ai`, `/api/ai/{status,providers,oauth/start,oauth/callback,login,logout,chat,complete}` (ai-chat.php, reached
//! through api.php): the notepad's AI chat with four vendors (OpenAI, Gemini, Claude, Manus), signed in per account or
//! guest with OAuth or a pasted token, sessions in `data_storage/ai_chat/sessions/<key>.json` and OAuth states in
//! `data_storage/ai_chat/oauth_state/<state>.json` (pretty JSON, as PHP writes them), the owner's server keys behind the
//! daily spending guard.
//!
//! PHP keeps, decided before anything is counted or written: a signed-in session token (`authValidateSession` reads the
//! account store and its caches), the Supabase Storage mirror of saved sessions (login, logout and the OAuth callback when
//! Supabase is configured), query strings PHP parses differently (array syntax, bytes that are not UTF-8), session or
//! state files serde cannot read as PHP would, and request values whose PHP handling would be an error (an array where a
//! model id is expected, an array note context).

use serde_json::{json, Map, Value};

use super::{Fut, Route};
use crate::core::ai_relay::{self, Call};
use crate::core::api_php::{self, encode_pretty, ensure_dir, Output};
use crate::core::notebook_ai::{self as nb, strval_any};
use crate::core::router_steps::{gmdate_c, php_trim, server_var};
use crate::core::{auth, gates, gitdock, phpjson, security, supabase_cfg, Ctx, Reply, Step};
use crate::{step, State};

pub fn route_for(path: &str) -> Option<Route> {
    matches!(
        path,
        "/api/ai" | "/api/ai/status" | "/api/ai/providers" | "/api/ai/oauth/start" | "/api/ai/oauth/callback" | "/api/ai/login" | "/api/ai/logout" | "/api/ai/chat"
            | "/api/ai/complete"
    )
    .then_some(Route { handler: handle, max_body: 1 << 20 })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx))
}

const SYSTEM: &str = "You are a content transcription engine for a notepad. Output ONLY the requested content. No greetings, no courtesy, no preamble, no closing remarks, no apologies, no meta commentary. Do not say you are an AI. Do not wrap the whole answer in markdown fences unless the user explicitly asks for a code block. Write in the same language as the user request.";

/// `aiChatProviders()[$id]`: (id, label, vendor, api_model).
struct Meta {
    id: &'static str,
    label: &'static str,
    vendor: &'static str,
    api_model: String,
}

fn env_value(ctx: &Ctx, key: &str, default: &str) -> String {
    let v = ctx.env.value(key);
    if v.is_empty() { default.to_string() } else { v }
}

fn providers(ctx: &Ctx) -> Vec<Meta> {
    vec![
        Meta { id: "gpt-5.6", label: "GPT 5.6", vendor: "openai", api_model: env_value(ctx, "OPENAI_CHAT_MODEL", "gpt-4o") },
        Meta { id: "gemini-3.6", label: "Gemini 3.6", vendor: "google", api_model: env_value(ctx, "GEMINI_CHAT_MODEL", "gemini-2.0-flash") },
        Meta { id: "claude-fable-5", label: "Claude Fable 5", vendor: "anthropic", api_model: env_value(ctx, "ANTHROPIC_CHAT_MODEL", "claude-sonnet-4-20250514") },
        Meta { id: "manus", label: "Manus", vendor: "manus", api_model: env_value(ctx, "MANUS_AGENT_PROFILE", "manus-1.6") },
    ]
}

/// `aiChatProviders()[$v] ?? null` for a request value: `Php` where PHP throws (an array offset).
fn meta_for(ctx: &Ctx, v: Option<&Value>) -> Step<Option<Meta>> {
    match v {
        Some(Value::Array(_)) | Some(Value::Object(_)) => Step::Php,
        Some(Value::String(s)) => Step::Go(providers(ctx).into_iter().find(|m| m.id == s)),
        _ => Step::Go(None),
    }
}

fn set(ctx: &Ctx, key: &str) -> bool {
    !ctx.env.value(key).is_empty()
}

/// `aiChatProviderConfigured($vendor)`.
fn configured(ctx: &Ctx, vendor: &str) -> bool {
    match vendor {
        "openai" => set(ctx, "OPENAI_CLIENT_ID") || set(ctx, "OPENAI_API_KEY"),
        "google" => set(ctx, "GOOGLE_CLIENT_ID") || set(ctx, "GEMINI_API_KEY") || set(ctx, "GOOGLE_API_KEY"),
        "anthropic" => set(ctx, "ANTHROPIC_CLIENT_ID") || set(ctx, "ANTHROPIC_API_KEY") || set(ctx, "CLAUDE_CODE_OAUTH_TOKEN"),
        "manus" => set(ctx, "MANUS_CLIENT_ID") || set(ctx, "MANUS_API_KEY"),
        _ => false,
    }
}

/// `aiChatOauthReady($vendor)`.
fn oauth_ready(ctx: &Ctx, vendor: &str) -> bool {
    let (id, secret) = match vendor {
        "openai" => ("OPENAI_CLIENT_ID", "OPENAI_CLIENT_SECRET"),
        "google" => ("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"),
        "anthropic" => ("ANTHROPIC_CLIENT_ID", "ANTHROPIC_CLIENT_SECRET"),
        "manus" => ("MANUS_CLIENT_ID", "MANUS_CLIENT_SECRET"),
        _ => return false,
    };
    set(ctx, id) && set(ctx, secret)
}

// ---------------------------------------------------------------------------------------------------------------------
// Who the session belongs to (aiChatAccountKey)

/// `preg_replace('/[^a-zA-Z0-9_-]/', '', $v)`.
fn sanitize(v: &str) -> String {
    v.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-').collect()
}

/// The `$m[1]` of `preg_match('/Bearer\s+(\S+)/i', $hdr, $m)`.
fn bearer(hdr: &[u8]) -> Option<&[u8]> {
    let ws = |b: u8| matches!(b, b' ' | b'\t' | b'\n' | b'\x0B' | b'\x0C' | b'\r');
    let mut i = 0;
    while i + 6 <= hdr.len() {
        if hdr[i..i + 6].eq_ignore_ascii_case(b"bearer") {
            let mut j = i + 6;
            let spaces = j;
            while j < hdr.len() && ws(hdr[j]) {
                j += 1;
            }
            if j > spaces && j < hdr.len() {
                let start = j;
                while j < hdr.len() && !ws(hdr[j]) {
                    j += 1;
                }
                return Some(&hdr[start..j]);
            }
        }
        i += 1;
    }
    None
}

/// `!empty($v)` for a string.
fn non_empty(v: &[u8]) -> bool {
    !v.is_empty() && v != b"0"
}

/// What `aiChatAccountKey()` returns for this request: `Some(key)`, or `None` for a visitor without any id, for whom
/// every call makes a new guest id and sets its cookie.
fn account_source(ctx: &Ctx) -> Step<Option<String>> {
    let hdr = ctx.headers.get("authorization").map(|v| v.as_bytes().to_vec()).unwrap_or_default();
    let token: Vec<u8> = if let Some(t) = bearer(&hdr) {
        t.to_vec()
    } else if let Some(c) = nb::cookie(ctx, "l8_auth_session").filter(|c| non_empty(c.as_bytes())) {
        c.into_bytes()
    } else {
        let Some(q) = api_php::query_bytes(&ctx.query) else { return Step::Php };
        q.get("token").filter(|t| non_empty(t)).cloned().unwrap_or_default()
    };
    if !token.is_empty() && crate::core::php_text::trim(&token).len() >= 16 {
        return Step::Php; // authValidateSession: the account store and its caches
    }
    let mut guest = server_var(ctx, "HTTP_X_L8_TOKENS_GUEST").filter(|v| non_empty(v.as_bytes())).map(|v| sanitize(&v)).unwrap_or_default();
    if guest.is_empty() {
        if let Some(c) = nb::cookie(ctx, "l8_tokens_guest").filter(|c| non_empty(c.as_bytes())) {
            guest = sanitize(&c);
        }
    }
    Step::Go((guest.len() >= 8).then_some(guest))
}

fn random_hex(n: usize) -> String {
    let mut b = vec![0u8; n];
    getrandom::getrandom(&mut b).expect("the OS random source is available");
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// One call of `aiChatAccountKey()`.
fn account_key(ctx: &mut Ctx, source: &Option<String>) -> String {
    if let Some(k) = source {
        return k.clone();
    }
    let id = format!("guest_{}", random_hex(8));
    let now = auth::now();
    if let Some(h) = auth::setcookie_header("l8_tokens_guest", &id, now + 86400 * 400, "/", true, true, "Strict", now) {
        ctx.out.add_header("Set-Cookie", h);
    }
    id
}

// ---------------------------------------------------------------------------------------------------------------------
// Sessions and OAuth states

fn storage_dir(ctx: &Ctx) -> std::path::PathBuf {
    let dir = ctx.env.app_dir.join("data_storage/ai_chat");
    for d in [dir.clone(), dir.join("sessions"), dir.join("oauth_state")] {
        if !d.is_dir() {
            ensure_dir(&d);
        }
    }
    dir
}

fn session_path(ctx: &Ctx, key: &str) -> std::path::PathBuf {
    storage_dir(ctx).join("sessions").join(format!("{}.json", sanitize(key)))
}

fn date_c(t: i64) -> String {
    gmdate_c(t).unwrap_or_default()
}

fn default_session() -> Map<String, Value> {
    let mut m = Map::new();
    m.insert("version".into(), json!(1));
    m.insert("providers".into(), json!([]));
    m.insert("updated_at".into(), json!(date_c(auth::now())));
    m
}

/// A PHP array read from JSON as an ordered map (a list's keys become "0", "1", …).
fn as_map(v: &Value) -> Map<String, Value> {
    match v {
        Value::Object(m) => m.clone(),
        Value::Array(a) => a.iter().enumerate().map(|(i, v)| (i.to_string(), v.clone())).collect(),
        _ => Map::new(),
    }
}

/// `aiChatLoadSession()` from a path (`None` path: a new guest's, which does not exist). `Php` where the file's JSON may
/// decode differently, or is a list at the top (PHP would mix its integer keys with the ones it adds).
fn load_session_at(path: Option<&std::path::Path>) -> Step<Map<String, Value>> {
    let Some(path) = path else { return Step::Go(default_session()) };
    let Ok(raw) = std::fs::read(path) else { return Step::Go(default_session()) };
    let data = match phpjson::decode(&raw) {
        Ok(Some(v)) if v.is_object() => v,
        Ok(Some(Value::Array(_))) => return Step::Php,
        Ok(_) => return Step::Go(default_session()),
        Err(_) => return Step::Php,
    };
    let mut m = as_map(&data);
    if !m.get("providers").is_some_and(phpjson::is_array) {
        m.insert("providers".into(), json!([]));
    }
    Step::Go(m)
}

/// `aiChatSaveSession($session, $accountKey)` (the Supabase mirror is PHP's: those requests never reach here).
fn save_session(ctx: &mut Ctx, mut session: Map<String, Value>, key: &str) {
    session.insert("version".into(), json!(1));
    session.insert("updated_at".into(), json!(date_c(auth::now())));
    let path = session_path(ctx, key);
    let _ = std::fs::write(path, encode_pretty(&Value::Object(session), phpjson::UNICODE));
}

fn state_path(ctx: &Ctx, state: &str) -> std::path::PathBuf {
    storage_dir(ctx).join("oauth_state").join(format!("{}.json", sanitize(state)))
}

/// `aiChatGetProviderAuth($session, $id)`.
fn provider_auth(ctx: &Ctx, session: &Map<String, Value>, meta: &Meta) -> Map<String, Value> {
    let empty = json!([]);
    let providers = session.get("providers").unwrap_or(&empty);
    let mut row = match phpjson::get(providers, meta.id) {
        Some(v) if phpjson::is_array(v) => as_map(v),
        _ => Map::new(),
    };
    if phpjson::empty(row.get("access_token")) && phpjson::empty(row.get("api_key")) {
        match meta.vendor {
            "openai" if set(ctx, "OPENAI_API_KEY") => {
                row.insert("api_key".into(), json!(ctx.env.value("OPENAI_API_KEY")));
                row.insert("auth_method".into(), json!("env_api_key"));
            }
            "google" => {
                let mut key = ctx.env.value("GEMINI_API_KEY");
                if key.is_empty() {
                    key = ctx.env.value("GOOGLE_API_KEY");
                }
                if !key.is_empty() {
                    row.insert("api_key".into(), json!(key));
                    row.insert("auth_method".into(), json!("env_api_key"));
                }
            }
            "anthropic" => {
                if set(ctx, "CLAUDE_CODE_OAUTH_TOKEN") {
                    row.insert("access_token".into(), json!(ctx.env.value("CLAUDE_CODE_OAUTH_TOKEN")));
                    row.insert("auth_method".into(), json!("env_oauth"));
                } else if set(ctx, "ANTHROPIC_API_KEY") {
                    row.insert("api_key".into(), json!(ctx.env.value("ANTHROPIC_API_KEY")));
                    row.insert("auth_method".into(), json!("env_api_key"));
                }
            }
            "manus" if set(ctx, "MANUS_API_KEY") => {
                row.insert("api_key".into(), json!(ctx.env.value("MANUS_API_KEY")));
                row.insert("auth_method".into(), json!("env_api_key"));
            }
            _ => {}
        }
    }
    row
}

fn authed(row: &Map<String, Value>) -> bool {
    !phpjson::empty(row.get("access_token")) || !phpjson::empty(row.get("api_key"))
}

/// `aiChatRedirectUri()`.
fn redirect_uri(ctx: &Ctx) -> String {
    let custom = php_trim(&ctx.env.value("AI_CHAT_OAUTH_REDIRECT_URI")).to_string();
    if !custom.is_empty() {
        return custom;
    }
    let https = server_var(ctx, "HTTP_X_FORWARDED_PROTO").as_deref() == Some("https");
    let host = server_var(ctx, "HTTP_X_FORWARDED_HOST").or_else(|| server_var(ctx, "HTTP_HOST")).unwrap_or_else(|| "localhost".into());
    format!("{}://{host}", if https { "https" } else { "http" }).trim_end_matches('/').to_string() + "/api/ai/oauth/callback"
}

/// PHP's `urlencode()`.
fn urlencode(v: &str) -> String {
    let mut out = String::new();
    for b in v.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.') {
            out.push(b as char);
        } else if b == b' ' {
            out.push('+');
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// `http_build_query($pairs)` for string values.
fn build_query(pairs: &[(&str, String)]) -> String {
    pairs.iter().map(|(k, v)| format!("{}={}", urlencode(k), urlencode(v))).collect::<Vec<_>>().join("&")
}

// ---------------------------------------------------------------------------------------------------------------------
// aiChatHttpJson

/// What `aiChatHttpJson` returns.
#[derive(Debug, Clone)]
struct HttpRes {
    ok: bool,
    status: u16,
    error: Option<String>,
    /// The decoded body: a JSON value, `Null` for none, or a non-JSON body (`Raw`, a PHP string).
    body: Body,
}

#[derive(Debug, Clone, PartialEq)]
enum Body {
    Null,
    Json(Value),
    Raw,
}

impl Body {
    fn array(&self) -> Option<&Value> {
        match self {
            Body::Json(v) if phpjson::is_array(v) => Some(v),
            _ => None,
        }
    }
}

enum Payload {
    Text(String),
    Json(Value),
}

async fn http_json(url: &str, headers: &[(&str, String)], body: Option<Payload>, timeout: u64) -> HttpRes {
    let mut hdrs: Vec<(String, String)> = vec![("Accept".into(), "application/json".into())];
    hdrs.extend(headers.iter().map(|(n, v)| (n.to_string(), v.clone())));
    let payload = body.map(|b| match b {
        Payload::Text(t) => t.into_bytes(),
        Payload::Json(v) => phpjson::encode(&v, phpjson::DEFAULT),
    });
    if payload.is_some() && !hdrs.iter().any(|(n, _)| n.eq_ignore_ascii_case("content-type")) {
        hdrs.push(("Content-Type".into(), "application/json".into()));
    }
    let call = Call { method: "POST", url: ai_relay::url(url), headers: hdrs, body: payload, connect_secs: 0, total_secs: timeout, cap: None };
    match ai_relay::send(call).await {
        Err(e) => HttpRes { ok: false, status: 0, error: Some(e.message()), body: Body::Null },
        Ok(f) => {
            let body = if f.body.is_empty() {
                Body::Null
            } else {
                match phpjson::decode(&f.body) {
                    Ok(Some(v)) => Body::Json(v),
                    Ok(None) if serde_json::from_slice::<Value>(&f.body).is_ok_and(|v| v.is_null()) => Body::Null,
                    _ => Body::Raw,
                }
            };
            let ok = (200..300).contains(&f.status);
            HttpRes { ok, status: f.status, error: (!ok).then(|| format!("HTTP {}", f.status)), body }
        }
    }
}

fn path<'a>(v: Option<&'a Value>, keys: &[&str]) -> Option<&'a Value> {
    let mut cur = v?;
    for k in keys {
        cur = phpjson::get(cur, k)?;
    }
    Some(cur)
}

/// `is_array($res['body']) ? ($res['body']['error']['message'] ?? $res['error']) : $res['error']`, as a string.
fn error_text(res: &HttpRes) -> String {
    match res.body.array() {
        Some(b) => match path(Some(b), &["error", "message"]) {
            Some(m) => strval_any(Some(m)),
            None => res.error.clone().unwrap_or_default(),
        },
        None => res.error.clone().unwrap_or_default(),
    }
}

fn fail(error: String, status: Option<u16>) -> Map<String, Value> {
    let mut m = Map::new();
    m.insert("ok".into(), json!(false));
    m.insert("error".into(), json!(error));
    if let Some(s) = status {
        m.insert("status".into(), json!(s));
    }
    m
}

fn ok_content(content: String) -> Map<String, Value> {
    let mut m = Map::new();
    m.insert("ok".into(), json!(true));
    m.insert("content".into(), json!(content));
    m
}

fn cred(row: &Map<String, Value>, key: &str) -> Option<String> {
    (!phpjson::empty(row.get(key))).then(|| strval_any(row.get(key)))
}

async fn complete_openai(meta: &Meta, auth: &Map<String, Value>, user: &str) -> Map<String, Value> {
    let mut headers = vec![("Content-Type", "application/json".to_string())];
    if let Some(t) = cred(auth, "access_token").or_else(|| cred(auth, "api_key")) {
        headers.push(("Authorization", format!("Bearer {t}")));
    }
    let payload = json!({"model": meta.api_model, "temperature": 0.2, "messages": [{"role": "system", "content": SYSTEM}, {"role": "user", "content": user}]});
    let res = http_json("https://api.openai.com/v1/chat/completions", &headers, Some(Payload::Json(payload)), 90).await;
    if !res.ok {
        return fail(format!("OpenAI: {}", error_text(&res)), Some(res.status));
    }
    let body = match &res.body {
        Body::Json(v) => Some(v),
        _ => None,
    };
    let content = path(body, &["choices", "0", "message", "content"]);
    ok_content(content.map(|c| strval_any(Some(c))).unwrap_or_default())
}

async fn complete_gemini(meta: &Meta, auth: &Map<String, Value>, user: &str) -> Map<String, Value> {
    let mut url = format!("https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent", auth::raw_url_encode(&meta.api_model));
    let mut headers = vec![("Content-Type", "application/json".to_string())];
    if let Some(t) = cred(auth, "access_token") {
        headers.push(("Authorization", format!("Bearer {t}")));
    } else {
        match auth.get("api_key") {
            None | Some(Value::Null) => return fail("Gemini sin credenciales".into(), None),
            Some(Value::String(s)) if s.is_empty() => return fail("Gemini sin credenciales".into(), None),
            Some(k) => url.push_str(&format!("?key={}", auth::raw_url_encode(&strval_any(Some(k))))),
        }
    }
    let payload = json!({
        "system_instruction": {"parts": [{"text": SYSTEM}]},
        "contents": [{"role": "user", "parts": [{"text": user}]}],
        "generationConfig": {"temperature": 0.2},
    });
    let res = http_json(&url, &headers, Some(Payload::Json(payload)), 90).await;
    if !res.ok {
        return fail(format!("Gemini: {}", error_text(&res)), Some(res.status));
    }
    let body = match &res.body {
        Body::Json(v) => Some(v),
        _ => None,
    };
    let mut text = String::new();
    if let Some(parts) = path(body, &["candidates", "0", "content", "parts"]).filter(|p| phpjson::is_array(p)) {
        for p in phpjson::values(parts) {
            if let Some(t) = phpjson::get(p, "text").filter(|_| phpjson::is_array(p)) {
                text.push_str(&strval_any(Some(t)));
            }
        }
    }
    ok_content(text)
}

async fn complete_claude(meta: &Meta, auth: &Map<String, Value>, user: &str) -> Map<String, Value> {
    let mut headers = vec![("Content-Type", "application/json".to_string()), ("anthropic-version", "2023-06-01".to_string())];
    if let Some(k) = cred(auth, "api_key") {
        headers.push(("x-api-key", k));
    } else if let Some(t) = cred(auth, "access_token") {
        headers.push(("Authorization", format!("Bearer {t}")));
        headers.push(("anthropic-beta", "oauth-2024-06-01".to_string()));
    } else {
        return fail("Claude sin credenciales".into(), None);
    }
    let payload = json!({"model": meta.api_model, "max_tokens": 4096, "temperature": 0.2, "system": SYSTEM, "messages": [{"role": "user", "content": user}]});
    let res = http_json("https://api.anthropic.com/v1/messages", &headers, Some(Payload::Json(payload)), 90).await;
    if !res.ok {
        return fail(format!("Claude: {}", error_text(&res)), Some(res.status));
    }
    let body = match &res.body {
        Body::Json(v) => Some(v),
        _ => None,
    };
    let mut text = String::new();
    if let Some(content) = path(body, &["content"]).filter(|c| phpjson::is_array(c)) {
        for block in phpjson::values(content) {
            if phpjson::get(block, "type") == Some(&json!("text")) {
                text.push_str(&strval_any(phpjson::get(block, "text")));
            }
        }
    }
    ok_content(text)
}

async fn complete_manus(meta: &Meta, auth: &Map<String, Value>, user: &str) -> Map<String, Value> {
    let mut headers = vec![("Content-Type", "application/json".to_string())];
    if let Some(t) = cred(auth, "access_token") {
        headers.push(("Authorization", format!("Bearer {t}")));
    } else if let Some(k) = cred(auth, "api_key") {
        headers.push(("x-manus-api-key", k));
    } else {
        return fail("Manus sin credenciales".into(), None);
    }
    let prompt = format!("{SYSTEM}\n\n{user}");
    let payload = json!({
        "agent_profile": meta.api_model,
        "interactive_mode": false,
        "hide_in_task_list": true,
        "title": "l8 notepad",
        "structured_output_schema": {
            "type": "object",
            "additionalProperties": false,
            "required": ["content"],
            "properties": {"content": {"type": "string", "description": "Only the requested notepad content, no greetings"}},
        },
        "message": {"content": [{"type": "text", "text": prompt}]},
    });
    let create = http_json("https://api.manus.ai/v2/task.create", &headers, Some(Payload::Json(payload)), 120).await;
    let create_body = create.body.array().cloned();
    let task_id = create_body.as_ref().and_then(|b| phpjson::get(b, "task_id")).cloned();
    if !create.ok || phpjson::empty(task_id.as_ref()) {
        return fail(format!("Manus create: {}", error_text(&create)), Some(create.status));
    }
    let task_id = strval_any(task_id.as_ref());
    let mut content = String::new();
    'poll: for _ in 0..24 {
        tokio::time::sleep(std::time::Duration::from_millis(900)).await;
        let detail = http_json("https://api.manus.ai/v2/task.detail", &headers, Some(Payload::Json(json!({"task_id": task_id}))), 60).await;
        let body = detail.body.array().cloned().unwrap_or_else(|| json!([]));
        if let Some(c) = path(Some(&body), &["structured_output", "content"]).filter(|c| !phpjson::empty(Some(c))) {
            content = strval_any(Some(c));
            break;
        }
        if let Some(c) = path(Some(&body), &["output", "content"]).filter(|c| !phpjson::empty(Some(c))) {
            content = match c {
                Value::String(s) => s.clone(),
                other => String::from_utf8_lossy(&phpjson::encode(other, phpjson::DEFAULT)).into_owned(),
            };
            break;
        }
        let status = strval_any(phpjson::get(&body, "status").or_else(|| phpjson::get(&body, "task_status"))).to_ascii_lowercase();
        if ["failed", "error", "cancelled"].contains(&status.as_str()) {
            return fail(format!("Manus task {status}"), None);
        }
        let msgs = http_json("https://api.manus.ai/v2/task.listMessages", &headers, Some(Payload::Json(json!({"task_id": task_id}))), 60).await;
        if let (true, Some(mb)) = (msgs.ok, msgs.body.array()) {
            let list = phpjson::get(mb, "messages").or_else(|| phpjson::get(mb, "data")).unwrap_or(mb);
            if phpjson::is_array(list) {
                let n = phpjson::count(list);
                for j in (0..n).rev() {
                    let Some(m) = phpjson::get(list, &j.to_string()).filter(|m| phpjson::is_array(m)) else { continue };
                    let role = strval_any(phpjson::get(m, "role").or_else(|| phpjson::get(m, "author"))).to_ascii_lowercase();
                    if role == "user" || role == "human" {
                        continue;
                    }
                    let c = phpjson::get(m, "content");
                    if !phpjson::empty(c) {
                        if let Some(Value::String(s)) = c {
                            content = s.clone();
                            break 'poll;
                        }
                        if let Some(parts) = c.filter(|c| phpjson::is_array(c)) {
                            for part in phpjson::values(parts) {
                                if phpjson::is_array(part) && phpjson::get(part, "type") == Some(&json!("text")) {
                                    content.push_str(&strval_any(phpjson::get(part, "text")));
                                } else if let Value::String(s) = part {
                                    content.push_str(s);
                                }
                            }
                            if !php_trim(&content).is_empty() {
                                break 'poll;
                            }
                        }
                    }
                }
            }
        }
        if ["completed", "done", "success", "finished"].contains(&status.as_str()) && !php_trim(&content).is_empty() {
            break;
        }
    }
    if php_trim(&content).is_empty() {
        let mut m = fail("Manus no devolvió contenido a tiempo. Revisa la tarea en Manus.".into(), None);
        m.insert("task_id".into(), json!(task_id));
        m.insert("task_url".into(), create_body.as_ref().and_then(|b| phpjson::get(b, "task_url")).cloned().unwrap_or(Value::Null));
        return m;
    }
    let mut m = ok_content(content);
    m.insert("task_id".into(), json!(task_id));
    m
}

// ---------------------------------------------------------------------------------------------------------------------
// aiChatStripCourtesy

fn is_word(b: Option<&u8>) -> bool {
    b.is_some_and(|b| b.is_ascii_alphanumeric() || *b == b'_')
}

fn pcre_space(b: u8) -> bool {
    matches!(b, b' ' | b'\t' | b'\n' | b'\x0B' | b'\x0C' | b'\r')
}

/// The end positions where `alt` (a literal with `[,!]?`, `\s+` and `(a|b)` already expanded) can match at the start.
fn literal_ends(s: &[u8], lit: &[u8]) -> Option<usize> {
    (s.len() >= lit.len() && s[..lit.len()].eq_ignore_ascii_case(lit)).then_some(lit.len())
}

/// `preg_match('/^(alternatives)\b/i', $line)` for the greeting and closing patterns (no `u` flag: bytes, ASCII case).
fn starts_with_any(s: &[u8], alts: &[&str], spaced: &[(&str, &[&str])]) -> bool {
    let boundary = |end: usize| is_word(if end == 0 { None } else { s.get(end - 1) }) != is_word(s.get(end));
    for a in alts {
        // `x[,!]?` is written as "x[,!]?"
        if let Some(base) = a.strip_suffix("[,!]?") {
            if let Some(e) = literal_ends(s, base.as_bytes()) {
                if boundary(e) || (s.get(e).is_some_and(|c| *c == b',' || *c == b'!') && boundary(e + 1)) {
                    return true;
                }
            }
        } else if let Some(e) = literal_ends(s, a.as_bytes()) {
            if boundary(e) {
                return true;
            }
        }
    }
    // `head\s+(tails)`
    for (head, tails) in spaced {
        if let Some(mut e) = literal_ends(s, head.as_bytes()) {
            let start = e;
            while e < s.len() && pcre_space(s[e]) {
                e += 1;
            }
            if e == start {
                continue;
            }
            for t in *tails {
                if let Some(te) = literal_ends(&s[e..], t.as_bytes()) {
                    if boundary(e + te) {
                        return true;
                    }
                }
            }
        }
    }
    false
}

fn greeting(line: &str) -> bool {
    starts_with_any(
        line.as_bytes(),
        &[
            "hola", "hello", "hi", "hey", "buenas", "sure[,!]?", "of course", "claro[,!]?", "por supuesto", "aquí tienes", "here is", "here you go", "i'm happy",
            "i'm glad", "i am happy", "i am glad", "como ia", "como asistente", "as an ai",
        ],
        &[("good", &["morning", "afternoon", "evening"])],
    )
}

fn closer(line: &str) -> bool {
    starts_with_any(
        line.as_bytes(),
        &["espero que te sirva", "espero que te ayude", "espero te sirva", "espero te ayude", "let me know", "si necesitas", "¿te", "¿necesitas", "happy to help", "cualquier cosa"],
        &[],
    )
}

/// `preg_match('/^```[a-zA-Z0-9_-]*\n([\s\S]*?)\n```$/', $text, $m)` → `$m[1]`.
fn fenced(text: &str) -> Option<&str> {
    let rest = text.strip_prefix("```")?;
    let lang = rest.bytes().take_while(|b| b.is_ascii_alphanumeric() || *b == b'_' || *b == b'-').count();
    let rest = rest[lang..].strip_prefix('\n')?;
    // `$` matches at the end or before a final newline; the lazy group takes the first closing fence that ends there.
    for end in [rest.len(), rest.len().saturating_sub(1)] {
        if end == rest.len().saturating_sub(1) && !rest.ends_with('\n') {
            continue;
        }
        let body = &rest[..end];
        if let Some(inner) = body.strip_suffix("\n```") {
            return Some(inner);
        }
        if body == "```" {
            continue;
        }
    }
    None
}

/// `aiChatStripCourtesy($text)`.
fn strip_courtesy(text: &str) -> String {
    let mut text = php_trim(text).to_string();
    if let Some(inner) = fenced(&text) {
        text = php_trim(inner).to_string();
    }
    let mut lines: Vec<&str> = Vec::new();
    let mut rest = text.as_str();
    loop {
        match rest.find(['\r', '\n']) {
            Some(i) => {
                lines.push(&rest[..i]);
                let skip = if rest[i..].starts_with("\r\n") { 2 } else { 1 };
                rest = &rest[i + skip..];
            }
            None => {
                lines.push(rest);
                break;
            }
        }
    }
    while lines.first().is_some_and(|l| php_trim(l).is_empty()) {
        lines.remove(0);
    }
    if lines.first().is_some_and(|l| greeting(php_trim(l))) {
        lines.remove(0);
        while lines.first().is_some_and(|l| php_trim(l).is_empty()) {
            lines.remove(0);
        }
    }
    while lines.last().is_some_and(|l| closer(php_trim(l))) {
        lines.pop();
        while lines.last().is_some_and(|l| php_trim(l).is_empty()) {
            lines.pop();
        }
    }
    php_trim(&lines.join("\n")).to_string()
}

// ---------------------------------------------------------------------------------------------------------------------
// The OAuth result page

fn html_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#039;"),
            c => out.push(c),
        }
    }
    out
}

fn result_page(ctx: &mut Ctx, ok: bool, message: &str) -> Reply {
    let safe = html_escape(message);
    let title = if ok { "Sesión IA conectada" } else { "Error OAuth IA" };
    let color = if ok { "#137333" } else { "#c5221f" };
    let nonce = html_escape(&security::csp_nonce(ctx));
    let body = format!(
        "<!DOCTYPE html><html lang=\"es\"><head><meta charset=\"utf-8\"><title>{title}</title>\
<style nonce=\"{nonce}\">body{{font-family:IBM Plex Mono,ui-monospace,monospace;background:#f6f6f6;color:#111;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0}}\
.box{{background:#fff;border:1px solid #ccc;padding:24px;max-width:480px;line-height:1.45}}h1{{font-size:16px;margin:0 0 10px;color:{color}}}p{{font-size:13px;margin:0}}</style></head><body>\
<div class=\"box\"><h1>{title}</h1><p>{safe}</p></div>\
<script nonce=\"{nonce}\">try{{if(window.opener){{window.opener.postMessage({{type:\"l8-ai-oauth\",ok:{ok}}},\"*\");}}setTimeout(function(){{window.close();}},1200);}}catch(e){{}}</script>\
</body></html>",
        ok = if ok { "true" } else { "false" },
    );
    let mut r = std::mem::take(&mut ctx.out);
    r.header("Content-Type", "text/html; charset=utf-8");
    r.body = body.into_bytes();
    r
}

// ---------------------------------------------------------------------------------------------------------------------
// Routes

/// `json_decode(file_get_contents('php://input'), true) ?: []`, as a PHP array (a truthy scalar reads as one without keys).
fn raw_body(ctx: &Ctx) -> Step<Value> {
    match phpjson::decode(&ctx.body) {
        Ok(Some(v)) if phpjson::is_array(&v) => Step::Go(v),
        Ok(_) => Step::Go(json!([])),
        Err(_) => Step::Php,
    }
}

fn first<'a>(v: &'a Value, keys: &[&str]) -> Option<&'a Value> {
    keys.iter().find_map(|k| phpjson::get(v, k))
}

/// A query parameter as bytes PHP would read; `Php` for what is not reproduced.
fn query_str(ctx: &Ctx, name: &str) -> Step<String> {
    let Some(q) = api_php::query_bytes(&ctx.query) else { return Step::Php };
    match q.get(name) {
        None => Step::Go(String::new()),
        Some(b) => match String::from_utf8(b.clone()) {
            Ok(s) => Step::Go(s),
            Err(_) => Step::Php,
        },
    }
}

enum Plan {
    Status { source: Option<String>, session: Map<String, Value> },
    Start { source: Option<String>, provider: Option<Meta> },
    Callback(Callback),
    Login { source: Option<String>, outcome: Result<(Meta, String, bool, Map<String, Value>), &'static str> },
    Logout { source: Option<String>, provider: Option<String>, session: Map<String, Value> },
    Chat(Result<ChatPlan, Value>),
    NotFound,
}

struct ChatPlan {
    meta: Meta,
    auth: Map<String, Value>,
    user: String,
    spend: Option<(String, bool)>,
}

struct Callback {
    source: Option<String>,
    /// `$state !== ''`: PHP then calls aiChatLoadStateFile (and with it aiChatStorageDir).
    state_given: bool,
    state_file: Option<std::path::PathBuf>,
    outcome: CallbackOutcome,
}

enum CallbackOutcome {
    Page(bool, String),
    Exchange { vendor: String, provider: String, account: Option<String>, code: String, redirect: String, session: Map<String, Value> },
}

/// What a session load returns for a request that consumes no new guest id here (planning only).
fn plan_session(ctx: &Ctx, source: &Option<String>) -> Step<Map<String, Value>> {
    match source {
        Some(k) => load_session_at(Some(&ctx.env.app_dir.join("data_storage/ai_chat/sessions").join(format!("{}.json", sanitize(k))))),
        None => Step::Go(default_session()),
    }
}

fn plan_callback(ctx: &Ctx, source: &Option<String>) -> Step<Callback> {
    let state = step!(query_str(ctx, "state"));
    let code = step!(query_str(ctx, "code"));
    let err = step!(query_str(ctx, "error"));
    let mut saved: Option<Value> = None;
    let mut state_file = None;
    if !state.is_empty() {
        let p = ctx.env.app_dir.join("data_storage/ai_chat/oauth_state").join(format!("{}.json", sanitize(&state)));
        if let Ok(raw) = std::fs::read(&p) {
            state_file = Some(p);
            saved = match phpjson::decode(&raw) {
                Ok(Some(v)) if phpjson::is_array(&v) => Some(v),
                Ok(_) => None,
                Err(_) => return Step::Php,
            };
        }
    }
    let page = |ok: bool, m: String| Step::Go(Callback { source: source.clone(), state_given: !state.is_empty(), state_file: state_file.clone(), outcome: CallbackOutcome::Page(ok, m) });
    if !err.is_empty() {
        return page(false, format!("OAuth cancelado: {err}"));
    }
    let Some(saved) = saved.filter(|_| !code.is_empty()) else { return page(false, "Estado OAuth inválido o expirado. Vuelve a iniciar sesión.".into()) };
    let created = match phpjson::get(&saved, "created_at") {
        Some(Value::String(_)) => return Step::Php,
        v => crate::core::router_steps::php_intval(v.unwrap_or(&Value::Null)),
    };
    if auth::now() - created > 600 {
        return page(false, "El intento OAuth expiró. Inténtalo de nuevo.".into());
    }
    let s = |k: &str| match phpjson::get(&saved, k) {
        None => Step::Go(None),
        Some(Value::String(v)) => Step::Go(Some(v.clone())),
        Some(_) => Step::Php,
    };
    let vendor = step!(s("vendor")).unwrap_or_default();
    let Some(provider) = step!(s("provider")) else { return Step::Php };
    let account = step!(s("account_key")).filter(|a| !a.is_empty() && a != "0");
    let redirect = step!(s("redirect_uri")).unwrap_or_else(|| redirect_uri(ctx));
    let session = match &account {
        Some(a) => step!(plan_session(ctx, &Some(a.clone()))),
        None => step!(plan_session(ctx, source)),
    };
    Step::Go(Callback {
        source: source.clone(),
        state_given: true,
        state_file,
        outcome: CallbackOutcome::Exchange { vendor, provider, account, code, redirect, session },
    })
}

fn plan(ctx: &Ctx) -> Step<Plan> {
    let method = ctx.method.as_str();
    let path = ctx.path.as_str();
    if matches!(path, "/api/ai/oauth/callback" | "/api/ai/login" | "/api/ai/logout") && step!(supabase_cfg::configured(&ctx.env)) {
        return Step::Php; // aiChatSaveSession mirrors to Supabase Storage
    }
    let source = step!(account_source(ctx));
    Step::Go(match (path, method) {
        ("/api/ai/oauth/callback", "GET") => Plan::Callback(step!(plan_callback(ctx, &source))),
        ("/api/ai" | "/api/ai/status" | "/api/ai/providers", "GET") => Plan::Status { session: step!(plan_session(ctx, &source)), source },
        ("/api/ai/oauth/start", "GET" | "POST") => {
            let mut provider = Value::String(step!(query_str(ctx, "provider")));
            if method == "POST" {
                let raw = step!(raw_body(ctx));
                if let Some(p) = phpjson::get(&raw, "provider") {
                    provider = p.clone();
                }
            }
            Plan::Start { provider: step!(meta_for(ctx, Some(&provider))), source }
        }
        ("/api/ai/login", "POST") => {
            let raw = step!(raw_body(ctx));
            let meta = step!(meta_for(ctx, Some(phpjson::get(&raw, "provider").unwrap_or(&json!("")))));
            let token = first(&raw, &["token", "access_token", "api_key"]);
            let api_key = !phpjson::empty(phpjson::get(&raw, "api_key")) || phpjson::get(&raw, "kind") == Some(&json!("api_key"));
            let outcome = match meta {
                None => Err("Modelo desconocido"),
                Some(meta) => {
                    let token = php_trim(&strval_any(token)).to_string();
                    if token.len() < 8 {
                        Err("Token inválido")
                    } else {
                        let session = step!(plan_session(ctx, &source));
                        let empty = json!([]);
                        match phpjson::get(session.get("providers").unwrap_or(&empty), meta.id) {
                            None => {}
                            Some(Value::Array(a)) if a.is_empty() => {}
                            Some(Value::Object(m)) if !m.keys().any(|k| k.parse::<i64>().is_ok()) => {}
                            Some(_) => return Step::Php, // array_merge of a non-array, or integer keys PHP renumbers
                        }
                        Ok((meta, token, api_key, session))
                    }
                }
            };
            Plan::Login { source, outcome }
        }
        ("/api/ai/logout", "POST") => {
            let raw = step!(raw_body(ctx));
            let provider = match phpjson::get(&raw, "provider") {
                None => None,
                Some(Value::String(s)) => (!s.is_empty() && s != "0").then(|| s.clone()),
                Some(Value::Number(n)) if n.as_i64().is_some() => (n.as_i64() != Some(0)).then(|| n.to_string()),
                Some(Value::Bool(false)) => None,
                Some(_) => return Step::Php,
            };
            Plan::Logout { session: step!(plan_session(ctx, &source)), source, provider }
        }
        ("/api/ai/chat" | "/api/ai/complete", "POST") => {
            let raw = step!(raw_body(ctx));
            let meta = step!(meta_for(ctx, Some(first(&raw, &["provider", "model"]).unwrap_or(&json!("")))));
            let prompt = php_trim(&strval_any(first(&raw, &["prompt", "message", "text"]))).to_string();
            let context = first(&raw, &["context", "selection"]);
            if matches!(context, Some(Value::Array(_)) | Some(Value::Object(_))) {
                return Step::Php; // trim(array) is a TypeError in PHP
            }
            let plan = match meta {
                None => Err(json!({"ok": false, "error": "Modelo desconocido"})),
                Some(_) if prompt.is_empty() => Err(json!({"ok": false, "error": "Escribe una petición"})),
                Some(_) if gitdock::mb_len(&prompt) > 12000 => Err(json!({"ok": false, "error": "La petición es demasiado larga"})),
                Some(meta) => {
                    let session = step!(plan_session(ctx, &source));
                    if !authed(&provider_auth(ctx, &session, &meta)) {
                        Err(json!({"ok": false, "error": format!("Inicia sesión OAuth con {} antes de generar.", meta.label), "code": "not_authenticated", "provider": meta.id}))
                    } else {
                        let auth = provider_auth(ctx, &session, &meta);
                        let spend = if strval_any(auth.get("auth_method")).starts_with("env_") {
                            if security::shared_state_configured() {
                                return Step::Php;
                            }
                            Some((step!(ai_relay::spend_identity(ctx)), step!(gates::pro_active(ctx))))
                        } else {
                            None
                        };
                        let note = strval_any(context);
                        let user = if php_trim(&note).is_empty() {
                            prompt
                        } else {
                            format!("Contexto de la nota (selección/alrededor):\n{}\n\nPetición:\n{prompt}", gitdock::mb_substr(php_trim(&note), 4000))
                        };
                        Ok(ChatPlan { meta, auth, user, spend })
                    }
                }
            };
            Plan::Chat(plan)
        }
        _ => Plan::NotFound,
    })
}

fn json_out(ctx: &mut Ctx, status: u16, payload: &Value) -> Reply {
    let mut r = std::mem::take(&mut ctx.out);
    r.header("Content-Type", "application/json; charset=utf-8");
    r.status = status;
    r.body = encode_pretty(payload, phpjson::UNICODE);
    r
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if api_php::needs_php(ctx) || ctx.method == hyper::Method::HEAD {
        return Step::Php;
    }
    let plan = step!(plan(ctx));
    step!(api_php::preamble(state, ctx).await);
    let reply = match plan {
        Plan::Callback(cb) => run_callback(ctx, cb).await,
        Plan::Status { source, session } => {
            let _ = account_key(ctx, &source);
            storage_dir(ctx);
            let mut rows = Vec::new();
            for meta in providers(ctx) {
                let row = provider_auth(ctx, &session, &meta);
                rows.push(json!({
                    "id": meta.id, "label": meta.label, "vendor": meta.vendor, "connected": authed(&row),
                    "auth_method": row.get("auth_method").cloned().unwrap_or(Value::Null),
                    "oauth_ready": oauth_ready(ctx, meta.vendor), "configured": configured(ctx, meta.vendor),
                    "expires_at": row.get("expires_at").cloned().unwrap_or(Value::Null),
                }));
            }
            let key = account_key(ctx, &source);
            let payload = json!({"ok": true, "account_key": key, "redirect_uri": redirect_uri(ctx), "providers": rows, "system": "content-only"});
            json_out(ctx, 200, &payload)
        }
        Plan::Start { source, provider } => match provider {
            None => json_out(ctx, 400, &json!({"ok": false, "error": "Modelo desconocido"})),
            Some(meta) if !oauth_ready(ctx, meta.vendor) => json_out(
                ctx,
                400,
                &json!({
                    "ok": false,
                    "error": format!("OAuth no configurado para {}. Define CLIENT_ID/CLIENT_SECRET en el servidor, o inicia sesión pegando el token.", meta.label),
                    "code": "oauth_not_configured", "allow_token_login": true,
                }),
            ),
            Some(meta) => {
                let state = random_hex(16);
                let redirect = redirect_uri(ctx);
                let key = account_key(ctx, &source);
                let saved = json!({"provider": meta.id, "vendor": meta.vendor, "account_key": key, "created_at": auth::now(), "redirect_uri": redirect});
                let _ = std::fs::write(state_path(ctx, &state), encode_pretty(&saved, phpjson::UNICODE));
                let e = |k: &str, d: &str| env_value(ctx, k, d);
                let url = match meta.vendor {
                    "openai" => format!(
                        "https://auth.openai.com/oauth/authorize?{}",
                        build_query(&[("response_type", "code".into()), ("client_id", e("OPENAI_CLIENT_ID", "")), ("redirect_uri", redirect.clone()),
                            ("scope", e("OPENAI_OAUTH_SCOPE", "openid profile email api.responses.write")), ("state", state.clone())])
                    ),
                    "google" => format!(
                        "https://accounts.google.com/o/oauth2/v2/auth?{}",
                        build_query(&[("response_type", "code".into()), ("client_id", e("GOOGLE_CLIENT_ID", "")), ("redirect_uri", redirect.clone()),
                            ("scope", e("GOOGLE_OAUTH_SCOPE", "https://www.googleapis.com/auth/generative-language.retriever https://www.googleapis.com/auth/cloud-platform")),
                            ("access_type", "offline".into()), ("prompt", "consent".into()), ("state", state.clone())])
                    ),
                    "anthropic" => format!(
                        "{}?{}",
                        e("ANTHROPIC_OAUTH_AUTHORIZE_URL", "https://console.anthropic.com/oauth/authorize").trim_end_matches('?'),
                        build_query(&[("response_type", "code".into()), ("client_id", e("ANTHROPIC_CLIENT_ID", "")), ("redirect_uri", redirect.clone()),
                            ("scope", e("ANTHROPIC_OAUTH_SCOPE", "org:create_api_key user:profile user:inference")), ("state", state.clone())])
                    ),
                    _ => format!(
                        "https://manus.im/openapi/oauth?{}",
                        build_query(&[("client_id", e("MANUS_CLIENT_ID", "")), ("redirect_uri", redirect.clone()), ("state", state.clone())])
                    ),
                };
                json_out(ctx, 200, &json!({"ok": true, "authorize_url": url, "state": state, "provider": meta.id}))
            }
        },
        Plan::Login { source, outcome } => match outcome {
            Err(e) => json_out(ctx, 400, &json!({"ok": false, "error": e})),
            Ok((meta, token, api_key, mut session)) => {
                let _ = account_key(ctx, &source);
                storage_dir(ctx);
                let mut row = Map::new();
                row.insert("auth_method".into(), json!(if api_key { "token_api_key" } else { "token_oauth" }));
                row.insert("updated_at".into(), json!(date_c(auth::now())));
                if api_key {
                    row.insert("api_key".into(), json!(token));
                    row.insert("access_token".into(), json!(""));
                } else {
                    row.insert("access_token".into(), json!(token));
                    row.insert("api_key".into(), json!(""));
                }
                let mut providers_map = as_map(session.get("providers").unwrap_or(&json!([])));
                let mut merged = providers_map.get(meta.id).map(as_map).unwrap_or_default();
                for (k, v) in row {
                    merged.insert(k, v);
                }
                providers_map.insert(meta.id.to_string(), Value::Object(merged));
                session.insert("providers".into(), Value::Object(providers_map));
                let key = account_key(ctx, &source);
                save_session(ctx, session, &key);
                json_out(ctx, 200, &json!({"ok": true, "provider": meta.id, "label": meta.label, "connected": true}))
            }
        },
        Plan::Logout { source, provider, mut session } => {
            let _ = account_key(ctx, &source);
            storage_dir(ctx);
            match provider {
                Some(p) => {
                    let mut providers_map = as_map(session.get("providers").unwrap_or(&json!([])));
                    providers_map.shift_remove(&p);
                    session.insert("providers".into(), Value::Object(providers_map));
                }
                None => {
                    session.insert("providers".into(), json!([]));
                }
            }
            let key = account_key(ctx, &source);
            save_session(ctx, session, &key);
            json_out(ctx, 200, &json!({"ok": true}))
        }
        Plan::Chat(plan) => run_chat(ctx, plan).await,
        Plan::NotFound => json_out(ctx, 404, &json!({"ok": false, "error": "Unknown AI endpoint"})),
    };
    Step::Go(api_php::finish(ctx, reply, Output::Buffered))
}

async fn run_chat(ctx: &mut Ctx, plan: Result<ChatPlan, Value>) -> Reply {
    let source = match account_source(ctx) {
        Step::Go(s) => s,
        _ => None,
    };
    let plan = match plan {
        Err(e) => {
            // PHP loads the session (aiChatAccountKey) only once the model and the prompt passed.
            if e.get("code").is_some() {
                let _ = account_key(ctx, &source);
                storage_dir(ctx);
            }
            let status = if e.get("code") == Some(&json!("not_authenticated")) { 401 } else { 400 };
            return json_out(ctx, status, &e);
        }
        Ok(p) => p,
    };
    let _ = account_key(ctx, &source);
    storage_dir(ctx);
    if let Some((identity, pro)) = &plan.spend {
        if let Some(q) = ai_relay::spend_guard_at("aichat", identity, *pro, auth::now()) {
            let payload = json!({"ok": false, "error": q.error, "code": q.code(), "retry_after": q.retry_after, "provider": plan.meta.id});
            return json_out(ctx, 400, &payload);
        }
    }
    let mut res = match plan.meta.vendor {
        "openai" => complete_openai(&plan.meta, &plan.auth, &plan.user).await,
        "google" => complete_gemini(&plan.meta, &plan.auth, &plan.user).await,
        "anthropic" => complete_claude(&plan.meta, &plan.auth, &plan.user).await,
        _ => complete_manus(&plan.meta, &plan.auth, &plan.user).await,
    };
    let ok = res.get("ok") == Some(&json!(true));
    if ok {
        let content = strip_courtesy(&strval_any(res.get("content")));
        res.insert("content".into(), json!(content));
        res.insert("provider".into(), json!(plan.meta.id));
        res.insert("label".into(), json!(plan.meta.label));
        return json_out(ctx, 200, &Value::Object(res));
    }
    json_out(ctx, 400, &Value::Object(res))
}

async fn exchange(ctx: &Ctx, vendor: &str, code: &str, redirect: &str) -> HttpRes {
    let e = |k: &str| ctx.env.value(k);
    let form = |pairs: &[(&str, String)]| Some(Payload::Text(build_query(pairs)));
    let form_ct = [("Content-Type", "application/x-www-form-urlencoded".to_string())];
    let json_ct = [("Content-Type", "application/json".to_string())];
    match vendor {
        "openai" => {
            http_json("https://auth.openai.com/oauth/token", &form_ct, form(&[("grant_type", "authorization_code".into()), ("code", code.into()), ("redirect_uri", redirect.into()),
                ("client_id", e("OPENAI_CLIENT_ID")), ("client_secret", e("OPENAI_CLIENT_SECRET"))]), 90).await
        }
        "google" => {
            http_json("https://oauth2.googleapis.com/token", &form_ct, form(&[("grant_type", "authorization_code".into()), ("code", code.into()), ("redirect_uri", redirect.into()),
                ("client_id", e("GOOGLE_CLIENT_ID")), ("client_secret", e("GOOGLE_CLIENT_SECRET"))]), 90).await
        }
        "anthropic" => {
            let url = env_value(ctx, "ANTHROPIC_OAUTH_TOKEN_URL", "https://console.anthropic.com/v1/oauth/token");
            let body = json!({"grant_type": "authorization_code", "code": code, "redirect_uri": redirect, "client_id": e("ANTHROPIC_CLIENT_ID"), "client_secret": e("ANTHROPIC_CLIENT_SECRET")});
            http_json(&url, &json_ct, Some(Payload::Json(body)), 90).await
        }
        "manus" => {
            let body = json!({"grant_type": "authorization_code", "code": code, "redirect_uri": redirect, "client_id": e("MANUS_CLIENT_ID"), "client_secret": e("MANUS_CLIENT_SECRET")});
            http_json("https://api.manus.ai/oauth/token", &json_ct, Some(Payload::Json(body)), 90).await
        }
        _ => HttpRes { ok: false, status: 0, error: Some("vendor desconocido".into()), body: Body::Null },
    }
}

async fn run_callback(ctx: &mut Ctx, cb: Callback) -> Reply {
    if cb.state_given {
        storage_dir(ctx);
    }
    if let Some(p) = &cb.state_file {
        let _ = std::fs::remove_file(p);
    }
    match cb.outcome {
        CallbackOutcome::Page(ok, m) => result_page(ctx, ok, &m),
        CallbackOutcome::Exchange { vendor, provider, account, code, redirect, session } => {
            let ex = exchange(ctx, &vendor, &code, &redirect).await;
            let Some(body) = ex.body.array().filter(|_| ex.ok).cloned() else {
                let msg = match ex.body.array() {
                    Some(b) => match phpjson::get(b, "error_description").or_else(|| phpjson::get(b, "error")) {
                        Some(v) => strval_any(Some(v)),
                        None => ex.error.clone().unwrap_or_default(),
                    },
                    None => ex.error.clone().unwrap_or_else(|| "fallo token".into()),
                };
                return result_page(ctx, false, &format!("No se pudo completar OAuth: {msg}"));
            };
            let source = account.clone().or(cb.source.clone());
            let key = account_key(ctx, &source);
            let mut session = if cb.source.is_none() && account.is_none() {
                let _ = key;
                default_session()
            } else {
                session
            };
            let now = auth::now();
            let expires_in = phpjson::get(&body, "expires_in");
            let mut row = Map::new();
            row.insert("access_token".into(), json!(strval_any(phpjson::get(&body, "access_token"))));
            row.insert("refresh_token".into(), json!(strval_any(phpjson::get(&body, "refresh_token"))));
            row.insert("token_type".into(), json!(phpjson::get(&body, "token_type").map(|v| strval_any(Some(v))).unwrap_or_else(|| "Bearer".into())));
            row.insert("scope".into(), json!(strval_any(phpjson::get(&body, "scope"))));
            row.insert(
                "expires_at".into(),
                if phpjson::empty(expires_in) { Value::Null } else { json!(date_c(now + crate::core::router_steps::php_intval(expires_in.unwrap_or(&Value::Null)))) },
            );
            row.insert("auth_method".into(), json!("oauth"));
            row.insert("updated_at".into(), json!(date_c(now)));
            if row["access_token"] == json!("") && !phpjson::empty(phpjson::get(&body, "api_key")) {
                row.insert("api_key".into(), json!(strval_any(phpjson::get(&body, "api_key"))));
                row.insert("auth_method".into(), json!("oauth_api_key"));
            }
            let mut providers_map = as_map(session.get("providers").unwrap_or(&json!([])));
            providers_map.insert(provider.clone(), Value::Object(row));
            session.insert("providers".into(), Value::Object(providers_map));
            let save_key = account_key(ctx, &source);
            save_session(ctx, session, &save_key);
            let label = providers(ctx).into_iter().find(|m| m.id == provider).map(|m| m.label.to_string()).unwrap_or(provider);
            result_page(ctx, true, &format!("{label} conectado. Ya puedes cerrar esta ventana."))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn courtesy_is_stripped_like_php() {
        assert_eq!(strip_courtesy("¡Hola!\nx"), "¡Hola!\nx");
        assert_eq!(strip_courtesy("Hola, claro\n\nTexto\n\nEspero que te sirva."), "Texto");
        assert_eq!(strip_courtesy("Sure, here it is:\nA\nLet me know if…"), "A");
        assert_eq!(strip_courtesy("Sure! B"), "");
        assert_eq!(strip_courtesy("Surely not"), "Surely not");
        assert_eq!(strip_courtesy("Good   morning team\nbody"), "body");
        assert_eq!(strip_courtesy("```md\n# T\nbody\n```"), "# T\nbody");
        assert_eq!(strip_courtesy("hi\r\nline\r¿Te sirve?"), "line");
        assert_eq!(strip_courtesy("Hiking\nok"), "Hiking\nok");
        assert_eq!(strip_courtesy("aquí tienes:\nZ"), "Z");
    }

    #[test]
    fn bearer_and_queries() {
        assert_eq!(bearer(b"Token x, bearer\tabc def"), Some(&b"abc"[..]));
        assert_eq!(bearer(b"Bearer"), None);
        assert_eq!(bearer(b"Bearer   "), None);
        assert_eq!(build_query(&[("scope", "a b/c~".into())]), "scope=a+b%2Fc%7E");
        assert_eq!(sanitize("gu.est_1-é"), "guest_1-");
    }
}
