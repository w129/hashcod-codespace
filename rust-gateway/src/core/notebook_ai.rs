//! notebook-ai.php's shared part, used by the Cuaderno de IA, the agent space (pi-agent.php), Anatomy (anatomy-ai.php)
//! and Diagramas (diagram-design.php): the user's own provider key, kept AES-256-GCM encrypted (`secretsEncrypt`) inside
//! the HMAC-sealed `hashcod_notebook_ai_v1` cookie bound to the host and the platform period, and one non-streaming
//! completion with that key (`nbaiComplete`), with PHP's curl options (8 s to connect, HTTPS only, no redirects, at
//! most 4 MiB read).

use serde_json::{json, Value};

use super::ai_relay::{self, Call};
use super::env::php_trim_bytes;
use super::{auth, gates, phpjson, secrets_data, Ctx, Step};
use crate::step;

pub const COOKIE: &str = "hashcod_notebook_ai_v1";
pub const TTL: i64 = 1800;
pub const MAX_BODY: usize = 1_048_576;

/// `nbaiProviders()`: provider => (url, style).
pub fn provider(name: &str) -> Option<(&'static str, &'static str)> {
    match name {
        "anthropic" => Some(("https://api.anthropic.com/v1/messages", "anthropic")),
        "openai" => Some(("https://api.openai.com/v1/chat/completions", "openai")),
        "openrouter" => Some(("https://openrouter.ai/api/v1/chat/completions", "openrouter")),
        _ => None,
    }
}

/// What `nbaiReadCookie()` returns.
#[derive(Debug, Clone, PartialEq)]
pub struct Config {
    pub provider: String,
    pub model: String,
    pub api_key: String,
    pub expires_at: i64,
}

/// `mldsaHost()` where it is sealed or compared: `Php` for a Host that is not UTF-8.
pub fn host(ctx: &Ctx) -> Step<String> {
    let raw = ctx.headers.get("host").map(|v| v.as_bytes()).unwrap_or(b"");
    match String::from_utf8(php_trim_bytes(raw).to_ascii_lowercase()) {
        Ok(h) => Step::Go(h),
        Err(_) => Step::Php,
    }
}

/// `(string)(platformPeriodData()['token'] ?? '')`.
pub fn period_token(ctx: &Ctx) -> Step<String> {
    let data = step!(auth::period_data(ctx));
    let token = data.as_ref().and_then(|d| d.get("token"));
    match super::router_steps::php_string(token) {
        Some(s) => Step::Go(s),
        None => Step::Php,
    }
}

/// `nbaiPeriodHash()`.
pub fn period_hash(ctx: &Ctx) -> Step<String> {
    let t = step!(period_token(ctx));
    Step::Go(gates::sha256_hex(t.as_bytes()))
}

/// `$_COOKIE[$name]` as PHP's built-in server reads it.
pub fn cookie(ctx: &Ctx, name: &str) -> Option<String> {
    super::same_origin::php_cookie(ctx, name)
}

/// `(string)$v` where `$v` comes from a sealed cookie; `Php` for what is not reproduced (floats).
fn strv(v: Option<&Value>) -> Step<String> {
    match super::router_steps::php_string(v) {
        Some(s) => Step::Go(s),
        None => Step::Php,
    }
}

/// `nbaiReadCookie()`.
pub fn read_cookie(ctx: &Ctx) -> Step<Option<Config>> {
    let raw = cookie(ctx, COOKIE).unwrap_or_default();
    if raw.is_empty() || raw.len() > 8192 {
        return Step::Go(None);
    }
    let Some(proof) = step!(auth::open_signed(&ctx.env, &raw)) else { return Step::Go(None) };
    if !proof.is_object() && !proof.is_array() {
        return Step::Go(None);
    }
    let kind = step!(strv(phpjson::get(&proof, "kind")));
    if kind != COOKIE {
        return Step::Go(None);
    }
    let expires = match phpjson::get(&proof, "expiresAt") {
        Some(Value::String(_)) => return Step::Php, // (int)"..." numeric-string rules
        v => super::router_steps::php_intval(v.unwrap_or(&Value::Null)),
    };
    if expires <= auth::now() {
        return Step::Go(None);
    }
    let host = step!(host(ctx));
    if host != step!(strv(phpjson::get(&proof, "host"))) {
        return Step::Go(None);
    }
    let period = step!(period_hash(ctx));
    if period != step!(strv(phpjson::get(&proof, "period"))) {
        return Step::Go(None);
    }
    let provider_name = step!(strv(phpjson::get(&proof, "provider")));
    let sealed_key = step!(strv(phpjson::get(&proof, "key")));
    let data_key = step!(secrets_data::data_key(&ctx.env));
    let key = match secrets_data::decrypt(&data_key, sealed_key.as_bytes()) {
        Ok(k) => k,
        Err(()) => return Step::Php,
    };
    if provider(&provider_name).is_none() || key.is_empty() {
        return Step::Go(None);
    }
    let Ok(api_key) = String::from_utf8(key) else { return Step::Php };
    let model = step!(strv(phpjson::get(&proof, "model")));
    Step::Go(Some(Config { provider: provider_name, model, api_key, expires_at: expires }))
}

/// `nbaiSetCookie($config)`: the new expiry.
pub fn set_cookie(ctx: &mut Ctx, config: &Config) -> Step<i64> {
    let expires = auth::now() + TTL;
    let secret = step!(auth::access_secret(&ctx.env));
    let data_key = step!(secrets_data::data_key(&ctx.env));
    let host = step!(host(ctx));
    let period = step!(period_hash(ctx));
    let sealed = secret.seal(&json!({
        "kind": COOKIE, "host": host, "period": period, "expiresAt": expires,
        "provider": config.provider, "model": config.model, "key": secrets_data::encrypt(&data_key, config.api_key.as_bytes()),
    }));
    auth::set_cookie(ctx, COOKIE, &sealed, expires);
    Step::Go(expires)
}

/// What `nbaiSetCookie` needs, checked before anything is counted: `Php` where it could not be written here.
pub fn can_set_cookie(ctx: &Ctx) -> Step<()> {
    step!(auth::access_secret(&ctx.env));
    step!(secrets_data::data_key(&ctx.env));
    step!(host(ctx));
    step!(period_hash(ctx));
    Step::Go(())
}

/// `nbaiClearCookie()`.
pub fn clear_cookie(ctx: &mut Ctx) {
    auth::set_cookie(ctx, COOKIE, "", auth::now() - 3600);
}

/// `nbaiValidModel($model)`: `~^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,99}$~` (`$` also before a final newline).
pub fn valid_model(v: Option<&Value>) -> bool {
    let Some(Value::String(s)) = v else { return false };
    let s = s.strip_suffix('\n').unwrap_or(s);
    let b = s.as_bytes();
    !b.is_empty() && b.len() <= 100 && b[0].is_ascii_alphanumeric() && b[1..].iter().all(|c| c.is_ascii_alphanumeric() || b"._:/@-".contains(c))
}

/// `nbaiValidKey($key)`: `~^[A-Za-z0-9._-]{20,400}$~`.
pub fn valid_key(v: Option<&Value>) -> bool {
    let Some(Value::String(s)) = v else { return false };
    let s = s.strip_suffix('\n').unwrap_or(s);
    let b = s.as_bytes();
    (20..=400).contains(&b.len()) && b.iter().all(|c| c.is_ascii_alphanumeric() || b"._-".contains(c))
}

/// `nbaiBody()` / `piBody`: the decoded body (`None` where PHP gets null or a scalar); `Php` where the decoding may
/// differ from PHP's.
pub fn body(ctx: &Ctx, max: usize) -> Step<Option<Value>> {
    if ctx.body.len() > max {
        return Step::Go(None);
    }
    match phpjson::decode(&ctx.body) {
        Ok(v) => Step::Go(v),
        Err(_) => Step::Php,
    }
}

/// `curl_exec` for a provider call with PHP's options; the status (0: failed) and what was read.
pub async fn provider_call(url: &str, headers: Vec<(String, String)>, payload: Vec<u8>, timeout: u64) -> (u16, Vec<u8>) {
    let call = Call {
        method: "POST",
        url: ai_relay::url(url),
        headers,
        body: Some(payload),
        connect_secs: 8,
        total_secs: timeout,
        cap: Some(4_194_304),
    };
    match ai_relay::send(call).await {
        Ok(f) => (f.status, f.body),
        Err(_) => (0, Vec::new()),
    }
}

/// The provider's status as nbaiComplete / piComplete classify it before reading the body: `Some(code)` for an error.
pub fn status_error(status: u16) -> Option<&'static str> {
    match status {
        0 => Some("provider_unreachable"),
        401 | 403 => Some("key_rejected"),
        404 => Some("model_not_found"),
        429 => Some("provider_rate_limited"),
        _ => None,
    }
}

/// `json_decode($raw, true)` of a provider answer, as `is_array` sees it. (A body serde cannot read as PHP would is
/// treated as not an array: never seen from these providers.)
pub fn decode_answer(raw: &[u8]) -> Option<Value> {
    match phpjson::decode(raw) {
        Ok(Some(v)) if phpjson::is_array(&v) => Some(v),
        _ => None,
    }
}

/// `nbaiComplete($config, $system, $messages, $maxTokens, $timeout)`: the text or an error code.
pub async fn complete(config: &Config, system: &str, messages: Vec<Value>, max_tokens: i64, timeout: u64) -> Result<String, &'static str> {
    let (url, style) = provider(&config.provider).unwrap_or(("", ""));
    let mut headers = vec![("Content-Type".to_string(), "application/json".to_string())];
    let payload = if style == "anthropic" {
        headers.push(("x-api-key".into(), config.api_key.clone()));
        headers.push(("anthropic-version".into(), "2023-06-01".into()));
        json!({"model": config.model, "max_tokens": max_tokens, "system": system, "messages": messages})
    } else {
        headers.push(("Authorization".into(), format!("Bearer {}", config.api_key)));
        let key = if style == "openai" { "max_completion_tokens" } else { "max_tokens" };
        let mut all = vec![json!({"role": "system", "content": system})];
        all.extend(messages);
        let mut p = serde_json::Map::new();
        p.insert("model".into(), json!(config.model));
        p.insert(key.into(), json!(max_tokens));
        p.insert("messages".into(), Value::Array(all));
        Value::Object(p)
    };
    let (status, raw) = provider_call(url, headers, phpjson::encode(&payload, phpjson::UNICODE), timeout).await;
    if let Some(e) = status_error(status) {
        return Err(e);
    }
    let data = decode_answer(&raw);
    let Some(data) = data.filter(|_| status == 200) else {
        return Err(if status == 400 { "provider_bad_request" } else { "provider_error" });
    };
    let text = if style == "anthropic" {
        phpjson::get(&data, "content").and_then(|c| phpjson::get(c, "0")).and_then(|b| phpjson::get(b, "text"))
    } else {
        phpjson::get(&data, "choices").and_then(|c| phpjson::get(c, "0")).and_then(|b| phpjson::get(b, "message")).and_then(|m| phpjson::get(m, "content"))
    };
    match text {
        Some(Value::String(s)) if !s.is_empty() => Ok(s.clone()),
        _ => Err("provider_bad_response"),
    }
}

/// `(string)$v` for any decoded value (floats as PHP 8 prints them, arrays as "Array").
pub fn strval_any(v: Option<&Value>) -> String {
    match v {
        Some(Value::Number(n)) if n.as_i64().is_none() => super::gitdock::float_str(n.as_f64().unwrap_or(0.0)),
        other => super::router_steps::php_string(other).unwrap_or_default(),
    }
}

/// PHP's `$` at the end of a pattern without `D`: the subject without one final newline.
pub fn dollar(s: &str) -> &str {
    s.strip_suffix('\n').unwrap_or(s)
}

/// `nbaiErrorMessage($code)`.
pub fn error_message(code: &str) -> &'static str {
    match code {
        "provider_unreachable" => "No se pudo contactar con el proveedor de IA.",
        "key_rejected" => "El proveedor rechazó la clave de API. Revísala.",
        "model_not_found" => "El modelo indicado no existe para ese proveedor.",
        "provider_rate_limited" => "El proveedor limitó las solicitudes o la cuota. Inténtalo más tarde.",
        "provider_bad_request" => "El proveedor no aceptó la solicitud (¿modelo no compatible o texto demasiado largo?).",
        "provider_bad_response" => "El proveedor devolvió una respuesta vacía o no válida.",
        _ => "El proveedor de IA falló. Inténtalo de nuevo.",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_and_key_patterns() {
        let s = |v: &str| Some(Value::String(v.into()));
        assert!(valid_model(s("claude-sonnet-4.5").as_ref()));
        assert!(valid_model(s("openai/gpt-4o:free").as_ref()));
        assert!(valid_model(s("a\n").as_ref()));
        assert!(!valid_model(s("-a").as_ref()));
        assert!(!valid_model(s("").as_ref()));
        assert!(!valid_model(s(&"a".repeat(101)).as_ref()));
        assert!(!valid_model(Some(&json!(5))));
        assert!(valid_key(s(&"k".repeat(20)).as_ref()));
        assert!(!valid_key(s(&"k".repeat(19)).as_ref()));
        assert!(!valid_key(s("sk-ant key with spaces ......").as_ref()));
    }

    #[test]
    fn statuses() {
        assert_eq!(status_error(403), Some("key_rejected"));
        assert_eq!(status_error(500), None);
        assert_eq!(error_message("other"), "El proveedor de IA falló. Inténtalo de nuevo.");
    }
}
