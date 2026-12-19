//! `cfTurnstileConfig()` and `cfTurnstileVerify($token, $remoteIp)` (cloudflare-turnstile.php): Cloudflare's test
//! tokens, the bypass switches, then the siteverify call exactly as PHP makes it: a curl POST of the urlencoded form
//! (`secret`, `response`, `remoteip` for a public address) with 4 s to connect and 6 s in all, read when the status is
//! 200 or 400 and the body a JSON array; otherwise PHP tries once more with `file_get_contents` (6 s, the body only on
//! a 2xx answer). Only `success` matters to the callers.

use std::time::Duration;

use http_body_util::{BodyExt, Full};
use hyper::body::Bytes;
use hyper::{Method, Request};
use hyper_util::client::legacy::connect::HttpConnector;
use hyper_util::client::legacy::Client;
use hyper_util::rt::TokioExecutor;

use super::env::sanitize;
use super::{phpjson, security, Ctx, Step};

pub const SITEVERIFY: &str = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/// One key as `cfTurnstileConfig()` resolves it: the secret file (first readable name), then `secretGet`, `envValue`,
/// `getenv`, each later non-empty value winning.
fn config_key(ctx: &Ctx, name: &str) -> Step<String> {
    let mut key = String::new();
    for file in [name.to_string(), name.to_ascii_lowercase()] {
        if let Ok(raw) = std::fs::read(ctx.env.secrets_dir.join(file)) {
            let v = sanitize(&String::from_utf8_lossy(&raw));
            if !v.is_empty() {
                key = v;
            }
            break;
        }
    }
    let Ok(v) = ctx.env.secret(name) else { return Step::Php };
    let v = sanitize(&v);
    if !v.is_empty() {
        key = v;
    }
    let v = sanitize(&ctx.env.value(name));
    if !v.is_empty() {
        key = v;
    }
    let v = sanitize(&std::env::var(name).unwrap_or_default());
    if !v.is_empty() {
        key = v;
    }
    Step::Go(sanitize(&key))
}

fn empty(s: &str) -> bool {
    s.is_empty() || s == "0"
}

pub struct Config {
    pub enabled: bool,
    pub secret_key: String,
}

/// `cfTurnstileConfig()`; `Php` where `loadEnvFile()` would load a file or a secret is PHP's alone.
pub fn config(ctx: &Ctx) -> Step<Config> {
    if super::supabase_cfg::env_files_present(&ctx.env) {
        return Step::Php;
    }
    let site = crate::step!(config_key(ctx, "CF_TURNSTILE_SITE_KEY"));
    let secret = crate::step!(config_key(ctx, "CF_TURNSTILE_SECRET_KEY"));
    Step::Go(Config { enabled: !empty(&site) && !empty(&secret) && !security::desktop_bridge_valid(ctx), secret_key: secret })
}

/// What a verification decides before any network call: `Some(success)`, or `None` when Cloudflare must be asked.
pub fn local_verdict(ctx: &Ctx, cfg: &Config, token: &str) -> Step<Option<bool>> {
    if security::desktop_bridge_valid(ctx) {
        return Step::Go(Some(true));
    }
    let bypass_secret = match ctx.env.secret("CF_TURNSTILE_BYPASS") {
        Ok(v) => v,
        Err(_) => return Step::Php,
    };
    if !cfg.enabled || ctx.env.value("CF_TURNSTILE_BYPASS") == "1" || bypass_secret == "1" {
        return Step::Go(Some(true));
    }
    let token = super::env::php_trim(token);
    if token.is_empty() {
        return Step::Go(Some(false));
    }
    match token {
        "1x00000000000000000000AA" | "cf_test_pass_token" => Step::Go(Some(true)),
        "2x00000000000000000000AB" | "3x00000000000000000000FF" => Step::Go(Some(false)),
        _ => Step::Go(None),
    }
}

/// PHP's `urlencode()` (`http_build_query`'s RFC 1738 encoding).
fn urlencode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' => out.push(b as char),
            b' ' => out.push('+'),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// The form PHP posts.
pub fn form(cfg: &Config, token: &str, remote_ip: &str) -> String {
    let mut f = format!("secret={}&response={}", urlencode(&cfg.secret_key), urlencode(super::env::php_trim(token)));
    if !remote_ip.is_empty() && security::filter_valid_ip(remote_ip, true) {
        f.push_str(&format!("&remoteip={}", urlencode(remote_ip)));
    }
    f
}

type HttpsClient = Client<hyper_rustls::HttpsConnector<HttpConnector>, Full<Bytes>>;

fn client() -> &'static HttpsClient {
    static CLIENT: std::sync::OnceLock<HttpsClient> = std::sync::OnceLock::new();
    CLIENT.get_or_init(|| {
        let mut http = HttpConnector::new();
        http.enforce_http(false);
        http.set_nodelay(true);
        http.set_connect_timeout(Some(Duration::from_secs(4)));
        #[allow(deprecated)]
        let provider = rustls::crypto::ring::default_provider();
        let https = hyper_rustls::HttpsConnectorBuilder::new()
            .with_provider_and_webpki_roots(provider)
            .expect("ring supports the default TLS versions")
            .https_or_http()
            .enable_http1()
            .wrap_connector(http);
        Client::builder(TokioExecutor::new()).pool_idle_timeout(Duration::from_secs(30)).build(https)
    })
}

async fn post(url: &str, form: &str) -> Option<(u16, Vec<u8>)> {
    let req = Request::builder()
        .method(Method::POST)
        .uri(url)
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(Full::new(Bytes::from(form.to_string())))
        .ok()?;
    let call = async {
        let resp = client().request(req).await.ok()?;
        let status = resp.status().as_u16();
        let body = resp.into_body().collect().await.ok()?.to_bytes().to_vec();
        Some((status, body))
    };
    tokio::time::timeout(Duration::from_secs(6), call).await.ok().flatten()
}

fn success_of(body: &[u8]) -> Option<bool> {
    let d = phpjson::decode(body).ok().flatten()?;
    phpjson::is_array(&d).then(|| !phpjson::empty(phpjson::get(&d, "success")))
}

/// Cloudflare's answer, PHP's way (curl, then the stream fallback). `url` is `SITEVERIFY` outside tests.
pub async fn ask(url: &str, form: &str) -> bool {
    if let Some((status, body)) = post(url, form).await {
        if status == 200 || status == 400 {
            if let Some(ok) = success_of(&body) {
                return ok;
            }
        }
    }
    match post(url, form).await {
        Some((status, body)) if (200..300).contains(&status) => success_of(&body).unwrap_or(false),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_like_http_build_query() {
        assert_eq!(urlencode("a b+c/~*"), "a+b%2Bc%2F%7E%2A");
        let cfg = Config { enabled: true, secret_key: "s k".into() };
        assert_eq!(form(&cfg, " tok ", "10.0.0.1"), "secret=s+k&response=tok");
        assert_eq!(form(&cfg, "tok", "8.8.8.8"), "secret=s+k&response=tok&remoteip=8.8.8.8");
    }
}
