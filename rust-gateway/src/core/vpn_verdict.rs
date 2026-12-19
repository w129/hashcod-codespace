//! The VPN gate's settings and its cached verdicts (vpn-gate-lib.php): `vpnGateEnv`, `vpnGateEnabled`,
//! `vpnGateIpExempt`, and the cache half of `vpnGateVerdict` (the shared cache `l8CacheGet`, then the per-IP file
//! `data_storage/security/vpn-gate/<sha256[..40]>.json`). A verdict that is not cached means a provider lookup (network)
//! and its cache write: `Php`.
//!
//! Note: the gate itself (`vpnGateBlocks`/`vpnGateRespond`, run by router.php before most routes) is ported separately
//! into core/gates.rs; it can read verdicts with `cached_verdict` below.

use std::path::PathBuf;

use serde_json::Value;
use sha2::{Digest, Sha256};

use super::env::php_trim;
use super::phpjson;
use super::{Ctx, Step};

fn sha256_hex(data: &str) -> String {
    Sha256::digest(data.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

fn now() -> i64 {
    super::auth::now()
}

/// `vpnGateEnv($name)`: the process environment (trimmed) when it is truthy, else `secretGet` (whose failure PHP reads as
/// unset; here `Php`, since PHP may also write a vault key file on the way).
pub fn setting(ctx: &Ctx, name: &str) -> Step<String> {
    if let Ok(g) = std::env::var(name) {
        if !g.is_empty() && g != "0" {
            let t = php_trim(&g);
            if !t.is_empty() {
                return Step::Go(t.to_string());
            }
        }
    }
    match ctx.env.secret(name) {
        Ok(v) => Step::Go(php_trim(&v).to_string()),
        Err(_) => Step::Php,
    }
}

/// `vpnGateEnabled()`.
pub fn enabled(ctx: &Ctx) -> Step<bool> {
    let v = crate::step!(setting(ctx, "HASHCOD_VPN_GATE")).to_ascii_lowercase();
    Step::Go(!["off", "0", "false", "no"].contains(&v.as_str()))
}

/// `vpnGateIpExempt($ip)`: loopback, private and reserved addresses, and those in `HASHCOD_VPN_GATE_ALLOW`.
pub fn ip_exempt(ctx: &Ctx, ip: &str) -> Step<bool> {
    if !super::security::filter_valid_ip(ip, true) {
        return Step::Go(true);
    }
    let allow = crate::step!(setting(ctx, "HASHCOD_VPN_GATE_ALLOW"));
    let listed = allow.split(|c: char| matches!(c, ' ' | '\t' | '\n' | '\r' | '\x0B' | '\x0C' | ',' | ';')).filter(|s| !s.is_empty()).any(|s| s == ip);
    Step::Go(listed)
}

/// A cached verdict: blocked, and the stored kind (`$cached['kind'] ?? null`).
#[derive(Debug, Clone, PartialEq)]
pub struct Verdict {
    pub blocked: bool,
    pub kind: Value,
}

impl Verdict {
    /// `vpnGateShouldBlock($verdict)`: VPNs pass; proxies and Tor are blocked.
    pub fn should_block(&self) -> bool {
        self.blocked && matches!(self.kind.as_str(), Some("proxy" | "tor"))
    }
}

/// `vpnGateLabel($kind)`.
pub fn label(kind: Option<&str>) -> &'static str {
    match kind {
        Some("tor") => "Tor",
        Some("proxy") => "un proxy",
        _ => "una VPN",
    }
}

fn cache_shard_dir(ctx: &Ctx) -> PathBuf {
    match std::env::var("HASHCOD_CACHE_DIR") {
        Ok(v) if !v.is_empty() => PathBuf::from(v),
        _ => ctx.env.app_dir.join("data_storage/cache/shards"),
    }
}

/// The verdict file of an IP.
pub fn verdict_path(ctx: &Ctx, ip: &str) -> PathBuf {
    ctx.env.app_dir.join("data_storage/security/vpn-gate").join(format!("{}.json", &sha256_hex(ip)[..40]))
}

/// The cache half of `vpnGateVerdict($ip)` (no side effect): `Go` with a fresh cached verdict, `Php` otherwise.
///
/// `l8CacheGet`: Redis (shared state) is PHP's; a file of the sharded cache for this key may hold a value PHP reads (or
/// an expired one it deletes): `Php`. With APCu, PHP writes its cache entry and the file together with the same expiry,
/// so a fresh file gives the answer APCu would.
pub fn cached_verdict(ctx: &Ctx, ip: &str) -> Step<Verdict> {
    if super::security::shared_state_configured() {
        return Step::Php;
    }
    let key_hash = sha256_hex(&format!("l8:vpn_gate_v1_{}", sha256_hex(ip)));
    let shard = cache_shard_dir(ctx).join(&key_hash[0..2]).join(&key_hash[2..4]).join(format!("c_{}.json", &key_hash[4..32]));
    if shard.exists() {
        return Step::Php;
    }
    let Ok(raw) = std::fs::read(verdict_path(ctx, ip)) else { return Step::Php };
    let Ok(Some(data)) = phpjson::decode(&raw) else { return Step::Php };
    if !phpjson::is_array(&data) {
        return Step::Php;
    }
    let Ok(until) = phpjson::intval(phpjson::get(&data, "until")) else { return Step::Php };
    if until <= now() {
        return Step::Php;
    }
    Step::Go(Verdict { blocked: !phpjson::empty(phpjson::get(&data, "blocked")), kind: phpjson::get(&data, "kind").cloned().unwrap_or(Value::Null) })
}
