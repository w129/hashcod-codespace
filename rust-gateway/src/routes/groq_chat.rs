//! `/api/groq-chat` (groq-chat.php → openrouter-chat.php): the sign-in screen's AI chat, answered by OpenRouter with the
//! owner's key, behind a same-origin check, a sliding rate limit and the owner's daily spending guard
//! (ai-spend-guard.php, core/ai_relay.rs). router.php dispatches it after its web bootstrap; this handler runs those
//! router steps itself (`ai_relay::router_web_steps`) once it knows PHP is not needed.
//!
//! PHP keeps: `HEAD` (the built-in server drops the body), a key store only PHP reads (`secretGet`), header values that
//! are not UTF-8, and a body whose decoding serde cannot reproduce. All decided before anything is counted.

use serde_json::{json, Map, Value};

use super::{Fut, Route};
use crate::core::ai_relay::{self, Call};
use crate::core::notebook_ai::strval_any;
use crate::core::router_steps::{php_trim, secret_get};
use crate::core::same_origin::server_var;
use crate::core::{auth, gates, gitdock, phpjson, security, Ctx, Reply, Step};
use crate::{step, State};

const MAX_JSON: usize = 32768;
const DEFAULT_MODEL: &str = "openai/gpt-oss-120b";
const SYSTEM: &str = "You are Hashcod AI, the concise assistant integrated into Hashcod Codespace. Answer in the same language as the user. Help with programming, software engineering, technical concepts, and platform questions. Be clear and practical. Never claim to have executed an action unless the conversation explicitly confirms it.";

pub fn route_for(path: &str) -> Option<Route> {
    (path == "/api/groq-chat").then_some(Route { handler: handle, max_body: MAX_JSON + 1 })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx))
}

/// `openrouterChatJson($status, $payload)` on top of the headers sent so far.
fn json_reply(ctx: &mut Ctx, status: u16, payload: &Value) -> Step<Reply> {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store, private");
    r.header("Pragma", "no-cache");
    r.body = phpjson::encode(payload, phpjson::UNICODE_SLASHES);
    Step::Go(crate::core::router_steps::with_default_content_type(r))
}

fn var(ctx: &Ctx, name: &str) -> Step<Option<String>> {
    match server_var(ctx, name) {
        Ok(v) => Step::Go(v),
        Err(()) => Step::Php,
    }
}

fn first_of_list(v: &str) -> String {
    match v.split_once(',') {
        Some((a, _)) => php_trim(a).to_string(),
        None => v.to_string(),
    }
}

/// `openrouterChatSameOrigin()`.
fn same_origin(ctx: &Ctx) -> Step<bool> {
    let site = php_trim(&step!(var(ctx, "HTTP_SEC_FETCH_SITE")).unwrap_or_default()).to_ascii_lowercase();
    if site == "cross-site" || site == "same-site" {
        return Step::Go(false);
    }
    if site == "same-origin" || site == "none" {
        return Step::Go(true);
    }
    let origin_raw = step!(var(ctx, "HTTP_ORIGIN")).unwrap_or_default();
    let origin = php_trim(&origin_raw).trim_end_matches('/');
    if origin.is_empty() {
        let xrw = step!(var(ctx, "HTTP_X_REQUESTED_WITH")).unwrap_or_default();
        return Step::Go(php_trim(&xrw).eq_ignore_ascii_case("XMLHttpRequest"));
    }
    let Some((o_scheme, o_host, o_port)) = auth::parse_url_parts(origin.as_bytes()) else { return Step::Go(false) };
    let o_host = match o_host {
        Some(h) if !h.is_empty() && h != b"0" => String::from_utf8_lossy(&h).to_ascii_lowercase(),
        _ => return Step::Go(false),
    };
    let o_scheme = String::from_utf8_lossy(&o_scheme.unwrap_or_default()).to_ascii_lowercase();
    let proto = first_of_list(php_trim(&step!(var(ctx, "HTTP_X_FORWARDED_PROTO")).unwrap_or_default()));
    let mut scheme = proto.to_ascii_lowercase();
    if scheme != "http" && scheme != "https" {
        scheme = if auth::is_https(ctx) { "https".into() } else { "http".into() };
    }
    let candidates = [step!(var(ctx, "HTTP_X_FORWARDED_HOST")).unwrap_or_default(), step!(var(ctx, "HTTP_HOST")).unwrap_or_default(), "127.0.0.1".to_string()];
    for raw in candidates {
        let raw = php_trim(&raw);
        if raw.is_empty() {
            continue;
        }
        let raw = first_of_list(raw);
        let Some((_, Some(host), port)) = auth::parse_url_parts(format!("//{raw}").as_bytes()) else { continue };
        if host.is_empty() || host == b"0" {
            continue;
        }
        if String::from_utf8_lossy(&host).to_ascii_lowercase() != o_host {
            continue;
        }
        let origin_port = o_port.map(i64::from).or(match o_scheme.as_str() {
            "https" => Some(443),
            "http" => Some(80),
            _ => None,
        });
        let candidate_port = port.map(i64::from).unwrap_or(if scheme == "https" { 443 } else { 80 });
        if origin_port != Some(candidate_port) {
            continue;
        }
        if !o_scheme.is_empty() && o_scheme != scheme {
            continue;
        }
        return Step::Go(true);
    }
    Step::Go(false)
}

/// `openrouterChatPublicUrl()`.
fn public_url(ctx: &Ctx) -> Step<String> {
    let proto = match step!(var(ctx, "HTTP_X_FORWARDED_PROTO")) {
        Some(p) => first_of_list(php_trim(&p)),
        None => "https".into(),
    };
    let proto = if proto == "http" || proto == "https" { proto } else { "https".into() };
    let host = match step!(var(ctx, "HTTP_X_FORWARDED_HOST")) {
        Some(h) => h,
        None => step!(var(ctx, "HTTP_HOST")).unwrap_or_else(|| "hashcodcodespace.dev".into()),
    };
    Step::Go(format!("{proto}://{}", first_of_list(php_trim(&host))))
}

/// `openrouterChatClip($value, $limit)`.
fn clip(v: &str, limit: usize) -> String {
    gitdock::mb_substr(php_trim(v), limit)
}

/// `openrouterChatSecret($name, $default)`.
fn chat_secret(ctx: &Ctx, name: &str, default: &str) -> Step<String> {
    let mut v = php_trim(&step!(secret_get(ctx, name, ""))).to_string();
    if v.is_empty() {
        if let Ok(e) = std::env::var(name) {
            v = php_trim(&e).to_string();
        }
    }
    Step::Go(if v.is_empty() { default.to_string() } else { v })
}

/// The body as `securityReadJsonBody(32768)` reads it: the data, or its error message.
fn read_body(ctx: &Ctx) -> Step<Result<Value, &'static str>> {
    let declared = ctx.headers.get("content-length").and_then(|v| v.to_str().ok()).map(crate::core::router_steps::php_intval_str).unwrap_or(0);
    if declared > MAX_JSON as i64 || ctx.body.len() > MAX_JSON {
        return Step::Go(Err("Payload demasiado grande"));
    }
    if crate::core::php_text::trim(&ctx.body).is_empty() {
        return Step::Go(Ok(json!([])));
    }
    match phpjson::decode(&ctx.body) {
        Ok(Some(v)) if phpjson::is_array(&v) => Step::Go(Ok(v)),
        Ok(_) => Step::Go(Err("JSON inválido")),
        Err(_) => Step::Php,
    }
}

/// The conversation sent to OpenRouter, and whether it has a user turn.
fn messages(input: &Value) -> (Vec<Value>, bool) {
    let mut out = vec![json!({"role": "system", "content": SYSTEM})];
    let mut total = 0usize;
    let mut has_user = false;
    if let Some(incoming) = phpjson::get(input, "messages").filter(|m| phpjson::is_array(m)) {
        let rows = phpjson::values(incoming);
        let start = rows.len().saturating_sub(14);
        for row in &rows[start..] {
            if !phpjson::is_array(row) {
                continue;
            }
            let role = php_trim(&strval_any(phpjson::get(row, "role"))).to_ascii_lowercase();
            if role != "user" && role != "assistant" {
                continue;
            }
            let content = clip(&strval_any(phpjson::get(row, "content")), 6000);
            if content.is_empty() {
                continue;
            }
            if total >= 18000 {
                break;
            }
            let content = clip(&content, 18000 - total);
            total += gitdock::mb_len(&content);
            if role == "user" {
                has_user = true;
            }
            out.push(json!({"role": role, "content": content}));
        }
    }
    if !has_user {
        let single = phpjson::get(input, "message").or_else(|| phpjson::get(input, "prompt"));
        let single = clip(&strval_any(single), 6000);
        if !single.is_empty() {
            out.push(json!({"role": "user", "content": single}));
            has_user = true;
        }
    }
    (out, has_user)
}

struct Plan {
    allowed: bool,
    identity: String,
    pro: bool,
    body: Result<Value, &'static str>,
    key: String,
    model: String,
    referer: String,
}

fn plan(ctx: &Ctx) -> Step<Plan> {
    let allowed = step!(same_origin(ctx));
    if security::shared_state_configured() {
        return Step::Php;
    }
    let identity = step!(ai_relay::spend_identity(ctx));
    let pro = step!(gates::pro_active(ctx));
    let body = step!(read_body(ctx));
    let key = step!(chat_secret(ctx, "OPENROUTER_API_KEY", ""));
    let model = step!(chat_secret(ctx, "OPENROUTER_CHAT_MODEL", DEFAULT_MODEL));
    let referer = step!(public_url(ctx));
    Step::Go(Plan { allowed, identity, pro, body, key, model, referer })
}

/// `openrouterChatRequest($key, $model, $messages)`: status (0: no answer) and the decoded array.
async fn request(key: &str, model: &str, referer: &str, messages: Vec<Value>) -> (u16, Option<Value>) {
    let payload = json!({"model": model, "messages": messages, "temperature": 0.35, "max_tokens": 1200, "stream": false});
    let headers = vec![
        ("Accept".to_string(), "application/json".to_string()),
        ("Content-Type".into(), "application/json".into()),
        ("Authorization".into(), format!("Bearer {key}")),
        ("HTTP-Referer".into(), referer.to_string()),
        ("X-OpenRouter-Title".into(), "Hashcod Codespace".into()),
        ("User-Agent".into(), "Hashcod-Codespace/1.0".into()),
    ];
    let call = Call {
        method: "POST",
        url: ai_relay::url("https://openrouter.ai/api/v1/chat/completions"),
        headers,
        body: Some(phpjson::encode(&payload, phpjson::UNICODE_SLASHES)),
        connect_secs: 10,
        total_secs: 60,
        cap: None,
    };
    match ai_relay::send(call).await {
        Ok(f) => (f.status, phpjson::decode(&f.body).ok().flatten().filter(phpjson::is_array)),
        Err(_) => (0, None),
    }
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if ctx.method == hyper::Method::HEAD {
        return Step::Php;
    }
    let post = ctx.method == hyper::Method::POST;
    let plan = if post { Some(step!(plan(ctx))) } else { None };
    step!(ai_relay::router_web_steps(state, ctx).await);
    let Some(plan) = plan else {
        ctx.out.header("Allow", "POST");
        return json_reply(ctx, 405, &json!({"ok": false, "error": "Método no permitido"}));
    };
    if !plan.allowed {
        return json_reply(ctx, 403, &json!({"ok": false, "error": "Origen no autorizado"}));
    }
    let rate = step!(security::rate_allow_sliding(ctx, "openrouter_auth_chat", 20, 60, None));
    if !rate.allowed {
        let retry = rate.retry_after.max(1);
        ctx.out.header("Retry-After", retry.to_string());
        return json_reply(ctx, 429, &json!({"ok": false, "error": "Demasiados mensajes. Espera unos segundos antes de continuar.", "retry_after": retry}));
    }
    if let Some(q) = ai_relay::spend_guard_at("openrouter", &plan.identity, plan.pro, auth::now()) {
        ctx.out.header("Retry-After", q.retry_after.to_string());
        return json_reply(ctx, 429, &json!({"ok": false, "error": q.error, "code": q.code(), "retry_after": q.retry_after}));
    }
    let input = match plan.body {
        Ok(v) => v,
        Err(e) => return json_reply(ctx, 400, &json!({"ok": false, "error": e})),
    };
    if plan.key.is_empty() {
        return json_reply(ctx, 503, &json!({"ok": false, "error": "El chat de OpenRouter todavía no está configurado en el servidor."}));
    }
    let (messages, has_user) = messages(&input);
    if !has_user {
        return json_reply(ctx, 400, &json!({"ok": false, "error": "Escribe un mensaje para la IA."}));
    }
    let (status, data) = request(&plan.key, &plan.model, &plan.referer, messages).await;
    let ok = (200..300).contains(&status) && data.is_some();
    let data = data.unwrap_or_else(|| json!([]));
    if !ok {
        let provider_error = phpjson::get(&data, "error").filter(|e| phpjson::is_array(e)).cloned().unwrap_or_else(|| json!([]));
        let code = strval_any(phpjson::get(&provider_error, "code"));
        let message = php_trim(&strval_any(phpjson::get(&provider_error, "message"))).to_string();
        let (text, http) = match status {
            0 => ("No se pudo conectar con OpenRouter. Inténtalo de nuevo.", 502),
            401 => ("La API key de OpenRouter configurada en Render no es válida o fue revocada.", 502),
            402 => ("La cuenta de OpenRouter no tiene crédito suficiente para este modelo.", 502),
            403 => ("OpenRouter rechazó el acceso a este modelo o a esta clave.", 502),
            404 => ("El modelo configurado en OpenRouter no está disponible.", 502),
            429 => ("OpenRouter alcanzó temporalmente su límite de solicitudes. Inténtalo en unos segundos.", 429),
            400 => ("OpenRouter rechazó la solicitud. Revisa el modelo configurado.", 502),
            _ => ("OpenRouter no pudo responder en este momento.", 502),
        };
        let mut resp = Map::new();
        resp.insert("ok".into(), json!(false));
        resp.insert("error".into(), json!(text));
        resp.insert("provider_status".into(), json!(status));
        resp.insert("model".into(), json!(plan.model));
        if !code.is_empty() {
            resp.insert("provider_code".into(), json!(code));
        }
        if !message.is_empty() {
            resp.insert("provider_message".into(), json!(clip(&message, 280)));
        }
        return json_reply(ctx, http, &Value::Object(resp));
    }
    let content = phpjson::get(&data, "choices").and_then(|c| phpjson::get(c, "0")).and_then(|c| phpjson::get(c, "message")).and_then(|m| phpjson::get(m, "content"));
    let content = php_trim(&strval_any(content)).to_string();
    if content.is_empty() {
        return json_reply(ctx, 502, &json!({"ok": false, "error": "OpenRouter devolvió una respuesta vacía."}));
    }
    let model = match phpjson::get(&data, "model") {
        Some(m) => strval_any(Some(m)),
        None => plan.model.clone(),
    };
    json_reply(ctx, 200, &json!({"ok": true, "content": content, "model": model, "provider": "OpenRouter"}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn conversation_is_bounded_like_php() {
        let rows: Vec<Value> = (0..20).map(|i| json!({"role": if i % 2 == 0 { "User " } else { "assistant" }, "content": format!(" m{i} ")})).collect();
        let (m, has_user) = messages(&json!({"messages": rows}));
        assert!(has_user);
        assert_eq!(m.len(), 15);
        assert_eq!(m[1], json!({"role": "user", "content": "m6"}));
        let (m, has_user) = messages(&json!({"messages": [{"role": "assistant", "content": "x"}], "prompt": " hola "}));
        assert!(has_user);
        assert_eq!(m.last().unwrap(), &json!({"role": "user", "content": "hola"}));
        let (_, has_user) = messages(&json!({"message": "   "}));
        assert!(!has_user);
        let long = "é".repeat(7000);
        let (m, _) = messages(&json!({"messages": [{"role": "user", "content": long.clone()}, {"role": "user", "content": long.clone()}, {"role": "user", "content": long.clone()}, {"role": "user", "content": long}]}));
        let total: usize = m[1..].iter().map(|r| r["content"].as_str().unwrap().chars().count()).sum();
        assert_eq!((m.len(), total), (4, 18000));
    }
}
