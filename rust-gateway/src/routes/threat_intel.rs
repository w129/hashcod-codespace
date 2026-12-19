//! threat-intel.php's REST routes (`threatIntelHandleApi`, reached from api.php): the telemetry
//! (`/api/security/threat-telemetry`, `/api/threat/telemetry`), its summary (`/api/security/threat-intel`,
//! `/api/threat/status`) and the manual reputation check (`/api/security/reputation-check`, `/api/threat/check-ip`).
//! The telemetry reads `data_storage/security/telemetry/` (`threat_stats.json`, the last 50 of `threat_events.json`,
//! `honeypot_bans.json`; the directory is made when missing) and says which reputation providers have keys. Pretty
//! JSON through `ob_gzhandler`, after `core::api_php::preamble`. The honeypot paths (`/api/honeypot/*`) never get here:
//! `securityBootstrap` traps them first, and that stays in PHP (`core::security::bootstrap`).
//!
//! The reputation check answers in Rust for a private, loopback, reserved or invalid address (always allowed, nothing
//! stored) and for a public one whose reputation file under `data_storage/security/threat_cache/` is still valid (and
//! the client did not ask to bypass the cache), which PHP's APCu copy then mirrors. PHP answers the rest: an expired
//! or missing record (the providers are asked over the network, or the record is refreshed in APCu and on disk),
//! values PHP would cast with warnings, stats or event files PHP would merge or reverse in its own way.

use serde_json::{json, Map, Value};

use super::{Fut, Route};
use crate::core::api_php::{self, Output};
use crate::core::{gates, phpjson, router_steps, security, Ctx, Reply, Step};
use crate::{step, State};

const TELEMETRY: [&str; 2] = ["/api/security/threat-telemetry", "/api/threat/telemetry"];
const STATUS: [&str; 2] = ["/api/security/threat-intel", "/api/threat/status"];
const CHECK: [&str; 2] = ["/api/security/reputation-check", "/api/threat/check-ip"];

fn ours(path: &str) -> bool {
    TELEMETRY.contains(&path) || STATUS.contains(&path) || CHECK.contains(&path)
}

pub fn route_for(path: &str) -> Option<Route> {
    ours(path).then_some(Route { handler: handle, max_body: 1 << 20 })
}

/// router.php's steps are run by the handler itself (`routes::self_prelude`).
pub fn self_prelude(path: &str) -> bool {
    ours(path)
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx))
}

fn now_c() -> String {
    router_steps::gmdate_c(crate::core::auth::now()).unwrap_or_default()
}

fn telemetry_dir(ctx: &Ctx) -> std::path::PathBuf {
    ctx.env.app_dir.join("data_storage/security/telemetry")
}

/// `json_decode((string)@file_get_contents($path), true)` of a readable file; `Ok(None)` when unreadable or not JSON.
fn read_json(path: &std::path::Path) -> Result<Option<Value>, ()> {
    match std::fs::read(path) {
        Ok(raw) => phpjson::decode(&raw).map_err(|_| ()),
        Err(_) => Ok(None),
    }
}

/// A PHP array key that is an integer (`array_merge` renumbers those).
fn int_key(k: &str) -> bool {
    k == "0" || (!k.is_empty() && !k.starts_with('0') && !k.starts_with("-0") && k.trim_start_matches('-').bytes().all(|b| b.is_ascii_digit()) && k != "-" && k.len() < 19)
}

/// `threatIntelGetTelemetry()` read-only (the caller makes the directory). `Err` where PHP would compute differently.
fn telemetry(ctx: &Ctx) -> Result<Value, ()> {
    let dir = telemetry_dir(ctx);
    let mut stats = Map::new();
    for (k, v) in [("total_checks", json!(0)), ("allowed", json!(0)), ("challenged", json!(0)), ("blocked", json!(0)), ("honeypot_hits", json!(0)), ("cache_hits", json!(0)), ("cache_misses", json!(0))] {
        stats.insert(k.into(), v);
    }
    stats.insert("cache_hit_ratio".into(), phpjson::num(1.0));
    stats.insert("uptime_percent".into(), phpjson::num(100.0));
    stats.insert("updated_at".into(), json!(now_c()));
    let decoded = read_json(&dir.join("threat_stats.json"))?;
    let merged = match decoded {
        Some(Value::Object(m)) => Some(m),
        Some(Value::Array(a)) if a.is_empty() => Some(Map::new()),
        Some(Value::Array(_)) => return Err(()),
        _ => None,
    };
    if let Some(m) = merged {
        for (k, v) in m {
            if int_key(&k) {
                return Err(());
            }
            stats.insert(k, v);
        }
        let int = |k: &str| stats.get(k).and_then(Value::as_i64);
        let (Some(hits), Some(misses)) = (int("cache_hits"), int("cache_misses")) else { return Err(()) };
        let total = hits.checked_add(misses).ok_or(())?;
        let ratio = if total > 0 { phpjson::round(hits as f64 / total as f64, 3) } else { 1.0 };
        stats.insert("cache_hit_ratio".into(), phpjson::num(ratio));
    }
    let events = match read_json(&dir.join("threat_events.json"))? {
        None => Vec::new(),
        Some(v) if phpjson::empty(Some(&v)) => Vec::new(),
        Some(Value::Array(a)) => a.into_iter().rev().take(50).collect(),
        Some(_) => return Err(()),
    };
    let bans: Vec<Value> = match read_json(&dir.join("honeypot_bans.json"))? {
        None => Vec::new(),
        Some(v) if phpjson::empty(Some(&v)) => Vec::new(),
        Some(v @ (Value::Array(_) | Value::Object(_))) => phpjson::values(&v).into_iter().cloned().collect(),
        Some(_) => return Err(()),
    };
    let configured = |name: &str| -> Result<bool, ()> {
        let env = std::env::var(name).unwrap_or_default();
        if !(env.is_empty() || env == "0") {
            return Ok(true);
        }
        let s = ctx.env.secret(name).map_err(|_| ())?;
        Ok(!(s.is_empty() || s == "0"))
    };
    let abuse = configured("ABUSEIPDB_API_KEY")?;
    let ipqs = configured("IPQS_API_KEY")?;
    let status = |on: bool| if on { "ACTIVE" } else { "STANDBY" };
    Ok(json!({
        "ok": true,
        "service": "Hashcod Threat Intelligence & Bot Defense Subsystem",
        "version": "2026.1",
        "status": "ONLINE",
        "stats": Value::Object(stats),
        "recent_events": events,
        "honeypot_active_bans": bans,
        "providers": {
            "abuseipdb": {"name": "AbuseIPDB v2", "configured": abuse, "status": status(abuse)},
            "ipqualityscore": {"name": "IPQualityScore (IPQS)", "configured": ipqs, "status": status(ipqs)},
            "stopforumspam": {"name": "StopForumSpam API", "configured": true, "status": "ACTIVE"},
            "local_heuristics": {"name": "Adaptive Heuristic Matcher", "configured": true, "status": "ACTIVE"},
        },
        "defense_thresholds": {"allow_max": 39, "challenge_range": "40 - 84", "block_min": 85},
        "timestamp": now_c(),
    }))
}

/// `threatIntelIsPrivateIp($ip)`.
fn is_private_ip(ip: &str) -> bool {
    let ip = crate::core::env::php_trim(ip);
    if ip.is_empty() || ip == "127.0.0.1" || ip == "::1" || ip == "localhost" || !security::filter_valid_ip(ip, true) {
        return true;
    }
    let Ok(v4) = ip.parse::<std::net::Ipv4Addr>() else { return false };
    let n = u32::from(v4);
    [([100, 64, 0, 0], 10), ([169, 254, 0, 0], 16), ([192, 0, 2, 0], 24), ([198, 51, 100, 0], 24), ([203, 0, 113, 0], 24), ([240, 0, 0, 0], 4)]
        .iter()
        .any(|(net, bits)| {
            let mask = !((1u64 << (32 - bits)) - 1) as u32;
            n & mask == u32::from(std::net::Ipv4Addr::from(*net)) & mask
        })
}

/// `threatIntelCheckIp($ip, $bypass)` where it needs neither the network nor a write: `None` hands it to PHP.
fn check_ip(ctx: &Ctx, ip: &str, bypass: bool) -> Result<Option<Value>, ()> {
    let ip = crate::core::env::php_trim(ip);
    if is_private_ip(ip) {
        return Ok(Some(json!({
            "status": "ALLOW", "score": 0, "source": "local_whitelist", "cached": false, "ip": ip,
            "details": {"type": "private_or_loopback", "description": "Local or private RFC1918/RFC4193 range"},
        })));
    }
    if bypass {
        return Ok(None);
    }
    let hash = crate::core::supabase_local::sha256_hex(format!("threat_ip_{ip}").as_bytes());
    let path = ctx.env.app_dir.join("data_storage/security/threat_cache").join(&hash[0..2]).join(&hash[2..4]).join(format!("ip_{}.json", &hash[4..32]));
    let Ok(raw) = std::fs::read(&path) else { return Ok(None) };
    if raw.is_empty() {
        return Ok(None);
    }
    let mut map = match phpjson::decode(&raw).map_err(|_| ())? {
        Some(Value::Object(m)) => m,
        _ => return Ok(None),
    };
    let Some(exp) = map.get("expires_at").filter(|v| !v.is_null()) else { return Ok(None) };
    let exp = match exp {
        Value::Array(_) | Value::Object(_) => return Err(()),
        v => phpjson::intval(Some(v)).map_err(|_| ())?,
    };
    if exp <= crate::core::auth::now() {
        return Ok(None); // PHP deletes the expired record and asks again
    }
    map.insert("cached".into(), json!(true));
    Ok(Some(Value::Object(map)))
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if ctx.method == hyper::Method::HEAD {
        return Step::Php; // PHP's built-in server answers HEAD itself (headers, no body)
    }
    step!(gates::router_prelude_gates_only(state, ctx).await);
    if api_php::needs_php(ctx) {
        return Step::Php;
    }
    let path = ctx.path.clone();
    let is_check = CHECK.contains(&path.as_str());
    let post = ctx.method == hyper::Method::POST;
    let mut plan: Option<Value> = None;
    let mut client_ip_needed = false;
    let mut check_body: Option<(String, bool)> = None;
    if is_check {
        if post {
            if ctx.header("content-type").unwrap_or_default().to_ascii_lowercase().starts_with("multipart/form-data") {
                return Step::Php;
            }
            let body = match phpjson::decode(&ctx.body) { Ok(v) => v, Err(_) => return Step::Php };
            let body = body.filter(|v| !phpjson::empty(Some(v))).unwrap_or_else(|| json!([]));
            let ip = match phpjson::get(&body, "ip") {
                None => String::new(),
                Some(Value::Array(_) | Value::Object(_)) => return Step::Php,
                Some(v) => match phpjson::strval(Some(v)) { Ok(s) => s, Err(_) => return Step::Php },
            };
            let ip = crate::core::env::php_trim(&ip).to_string();
            let bypass = !phpjson::empty(phpjson::get(&body, "force_refresh")) || !phpjson::empty(phpjson::get(&body, "bypass_cache"));
            client_ip_needed = ip.is_empty();
            check_body = Some((ip, bypass));
        }
    } else if telemetry(ctx).is_err() {
        return Step::Php;
    }
    if let Some((ip, bypass)) = &check_body {
        let ip = if client_ip_needed { step!(security::client_ip(ctx)) } else { ip.clone() };
        match check_ip(ctx, &ip, *bypass) {
            Ok(Some(rep)) => plan = Some(rep),
            _ => return Step::Php,
        }
    }

    step!(api_php::preamble(state, ctx).await);
    ctx.out.header("Content-Type", "application/json; charset=utf-8");
    let (status, body) = if is_check {
        match plan {
            None => (405, phpjson::encode(&json!({"ok": false, "error": "Method Not Allowed"}), phpjson::DEFAULT)),
            Some(rep) => (200, api_php::encode_pretty(&json!({"ok": true, "reputation": rep, "evaluated_at": now_c()}), phpjson::UNICODE)),
        }
    } else {
        crate::core::state_files::mkdir_0700(&telemetry_dir(ctx));
        let t = match telemetry(ctx) { Ok(t) => t, Err(()) => return Step::Php };
        if TELEMETRY.contains(&path.as_str()) {
            (200, api_php::encode_pretty(&t, phpjson::UNICODE))
        } else {
            let s = &t["stats"];
            let payload = json!({
                "ok": true,
                "service": "Threat Intelligence & Bot Defense Subsystem",
                "version": "2026.1",
                "defense_engine": "Multi-Tier Reputation + Honeypot Decoy",
                "providers": t["providers"],
                "stats_summary": {
                    "total_evaluations": s.get("total_checks").cloned().unwrap_or(Value::Null),
                    "threats_blocked": s.get("blocked").cloned().unwrap_or(Value::Null),
                    "honeypot_interceptions": s.get("honeypot_hits").cloned().unwrap_or(Value::Null),
                    "cache_hit_ratio": s.get("cache_hit_ratio").cloned().unwrap_or(Value::Null),
                },
                "timestamp": now_c(),
            });
            (200, api_php::encode_pretty(&payload, phpjson::UNICODE))
        }
    };
    let mut reply = std::mem::take(&mut ctx.out);
    reply.status = status;
    reply.body = body;
    Step::Go(api_php::finish(ctx, reply, Output::Buffered))
}
