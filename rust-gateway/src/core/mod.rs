//! The platform's shared machinery, moved from PHP so routes can be answered fully in Rust (docs/RUST_GATEWAY.md).
//!
//! Every route ported from PHP runs the same steps PHP ran before its own code: the same headers, origin checks, bans,
//! rate limits, VPN and debt gates, session and cookies. Each module mirrors one PHP file and is tested against it.
//! When something a step needs is missing here (a secret, a shared store that only PHP can reach), the step returns
//! `Step::Php` and the whole request is handed to PHP untouched, so behaviour never silently changes.

use std::collections::HashMap;
use std::net::IpAddr;
use std::path::PathBuf;
use std::sync::Arc;

use hyper::header::HeaderMap;
use hyper::Method;

pub mod env;
pub mod reply;
pub mod security;
pub mod gates;
pub mod auth;
pub mod hcs;
pub mod vpn_gate;
pub mod raas_debt;
pub mod peak;
pub mod journal;
pub mod visits;
pub mod peak_report;
pub mod habit;
pub mod raas_php;
pub mod raas;
pub mod raas_ledger;
pub mod ussd;
pub mod platform_access;
pub mod account_qr;
pub mod router_steps;
pub mod php_session;
pub mod phpjson;
pub mod secrets_data;
pub mod supabase_cfg;
pub mod vpn_verdict;
pub mod same_origin;
pub mod pqa_permit;
pub mod state_files;
pub mod inbox;
pub mod neural;
pub mod file_code;
pub mod hatch_share;
pub mod files_cli;
pub mod zlib_gzip;
pub mod gitdock;
pub mod toolbook;
pub mod twindesk;
pub mod api_php;
pub mod php_text;
pub mod filter_email;
pub mod ai_access;
pub mod constancia;
pub mod constancia_db;
pub mod constancia_lib;
pub mod constancia_public_db;
pub mod file_body;
pub mod admin_guard;
pub mod app_files;
pub mod gotrue;
pub mod turnstile;
pub mod policy_text;
pub mod pqa_crypto;
pub mod supabase_rest;
pub mod supabase_rest_vault;
pub mod file_vault;
pub mod multipart;
pub mod multipart_api;
pub mod fifo_body;
pub mod hashcod_send;
pub mod hashcod_cloud;
pub mod ussd_webhook;
pub mod http_out;
pub mod cedula;
pub mod issue_ticket;
pub mod consigna;
pub mod supabase_local;
pub mod admin_session;
pub mod admin_accounts;
pub mod admin_files;
pub mod rental_codes;
pub mod hin_factory_gate;
#[cfg(test)]
pub mod r5_harness;
#[cfg(test)]
pub mod b2_harness;

pub use reply::Reply;

/// What one shared step decided.
#[derive(Debug)]
pub enum Step<T> {
    /// Go on with this value.
    Go(T),
    /// PHP would have stopped here and answered this (like `exit` after `hcsJson`).
    Halt(Reply),
    /// This step cannot be reproduced exactly here: send the untouched request to PHP.
    Php,
}

/// Unwraps a `Step` inside a function that itself returns `Step`.
#[macro_export]
macro_rules! step {
    ($e:expr) => {
        match $e {
            $crate::core::Step::Go(v) => v,
            $crate::core::Step::Halt(r) => return $crate::core::Step::Halt(r),
            $crate::core::Step::Php => return $crate::core::Step::Php,
        }
    };
}

/// One request as PHP's `$_SERVER`, `$_GET` and `$_COOKIE` saw it.
pub struct Ctx {
    pub method: Method,
    /// Raw path, as in `parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH)`.
    pub path: String,
    /// Raw query string without `?` (empty when there is none).
    pub query: String,
    pub headers: HeaderMap,
    /// TCP peer of this process (Caddy, so normally 127.0.0.1): PHP's `REMOTE_ADDR`.
    pub remote_addr: IpAddr,
    /// `$_COOKIE`, parsed the way PHP parses the Cookie header (first value of a name wins).
    pub cookies: HashMap<String, String>,
    /// Request body, already read and bounded by the route (empty for GET).
    pub body: Vec<u8>,
    /// Headers PHP would have sent so far, in order (security headers, cookies...). The final `Reply` takes them.
    pub out: Reply,
    pub env: Arc<env::Env>,
}

impl Ctx {
    /// `$_SERVER['HTTP_X_Y']` for header `x-y`; `None` when absent (PHP's `isset` false). Non-UTF-8 values read as lossy.
    pub fn header(&self, name: &str) -> Option<String> {
        self.headers.get(name).map(|v| String::from_utf8_lossy(v.as_bytes()).into_owned())
    }
    pub fn cookie(&self, name: &str) -> Option<&str> {
        self.cookies.get(name).map(String::as_str)
    }
    /// `$_GET[name]` for a plain (non-array) parameter.
    pub fn get(&self, name: &str) -> Option<String> {
        parse_query(&self.query).remove(name)
    }
}

/// Where the PHP app lives (its `__DIR__`), for files under `data_storage/` and friends.
pub fn app_dir() -> PathBuf {
    std::env::var("HASHCOD_APP_DIR").map(PathBuf::from).unwrap_or_else(|_| PathBuf::from("/app"))
}

/// PHP's `parse_str` for flat keys: `+` is a space, percent-decoding, first occurrence kept only for names PHP keeps
/// (PHP keeps the LAST value; we mirror that), keys with `[` are skipped (array syntax is not reproduced: callers that
/// see such a key should hand the request to PHP).
pub fn parse_query(query: &str) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for pair in query.split('&').filter(|p| !p.is_empty()) {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        let k = url_decode(k);
        if k.contains('[') || k.is_empty() {
            continue;
        }
        out.insert(k.replace(['.', ' '], "_"), url_decode(v));
    }
    out
}

pub fn url_decode(s: &str) -> String {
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
    String::from_utf8_lossy(&out).into_owned()
}

/// PHP's cookie parsing: `name=value` pairs split on `;`, names url-decoded with `.`/space → `_`, values url-decoded,
/// the first value of a repeated name wins.
pub fn parse_cookies(headers: &HeaderMap) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for value in headers.get_all(hyper::header::COOKIE) {
        let raw = String::from_utf8_lossy(value.as_bytes());
        for part in raw.split(';') {
            let part = part.trim_start();
            let Some((k, v)) = part.split_once('=') else { continue };
            let k = url_decode(k.trim_end()).replace(['.', ' '], "_");
            if k.is_empty() || k.contains('[') {
                continue;
            }
            out.entry(k).or_insert_with(|| url_decode(v));
        }
    }
    out
}
