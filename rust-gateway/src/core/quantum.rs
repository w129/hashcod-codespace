//! `quantum-entropy.php` and `atomic-time.php` (both loaded by api.php): the hybrid entropy mixer (OS CSPRNG, CPU timer
//! jitter, the ANU quantum random numbers API and the NIST randomness beacon, mixed with HKDF-SHA512), the atomic
//! timestamp (Cloudflare's edge trace and the NIST beacon) and the deployment certificates it signs.
//!
//! Each request keeps its own telemetry (circuit breakers, counters), as PHP's `$GLOBALS` does. What PHP caches with
//! `l8CacheGet`/`l8CacheSet` is kept for the request (PHP's in-process layer) and, for the same seconds, in this
//! process (where production PHP has APCu, one cache per instance as well).

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::{Digest, Sha256, Sha512};
use sha3::Sha3_512;

use super::outbound::{self, Call};
use super::phpjson;

pub const QUANTUM_VERSION: &str = "2026.3-pqc";
pub const ATOMIC_VERSION: &str = "2026.3-atomic";

pub fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

pub fn now() -> i64 {
    super::auth::now()
}

pub fn micro_now() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0)
}

/// `date('c')` / `gmdate('c')` (PHP's default zone is UTC here).
pub fn date_c(t: i64) -> String {
    chrono::DateTime::from_timestamp(t, 0).map(|d| d.format("%Y-%m-%dT%H:%M:%S+00:00").to_string()).unwrap_or_default()
}

fn random_bytes(n: usize) -> Vec<u8> {
    let mut b = vec![0u8; n];
    getrandom::getrandom(&mut b).expect("OS randomness");
    b
}

// ---------------------------------------------------------------------------------------------------------------------
// l8Cache: the request's own layer, then this process's (APCu's place)

fn process_cache() -> &'static Mutex<HashMap<String, (Value, i64)>> {
    static C: OnceLock<Mutex<HashMap<String, (Value, i64)>>> = OnceLock::new();
    C.get_or_init(Default::default)
}

#[cfg(test)]
pub fn clear_process_cache() {
    process_cache().lock().unwrap().clear();
}

/// One request's state: telemetry and the in-process cache layer.
pub struct Request {
    mem: HashMap<String, (Value, i64)>,
    pub harvest_count: i64,
    pub fallback_count: i64,
    pub last_anu: Option<String>,
    pub last_nist: Option<String>,
    anu_failures: i64,
    nist_failures: i64,
    pub anu_circuit: &'static str,
    pub nist_circuit: &'static str,
    anu_cooldown: i64,
    nist_cooldown: i64,
}

impl Default for Request {
    fn default() -> Self {
        Request::new()
    }
}

impl Request {
    pub fn new() -> Request {
        Request {
            mem: HashMap::new(),
            harvest_count: 0,
            fallback_count: 0,
            last_anu: None,
            last_nist: None,
            anu_failures: 0,
            nist_failures: 0,
            anu_circuit: "CLOSED",
            nist_circuit: "CLOSED",
            anu_cooldown: 0,
            nist_cooldown: 0,
        }
    }

    fn cache_get(&mut self, key: &str) -> Option<Value> {
        let t = now();
        if let Some((v, exp)) = self.mem.get(key) {
            if *exp == 0 || *exp >= t {
                return Some(v.clone());
            }
            self.mem.remove(key);
        }
        let mut pc = process_cache().lock().unwrap_or_else(|e| e.into_inner());
        match pc.get(key) {
            Some((v, exp)) if *exp >= t => {
                let v = v.clone();
                self.mem.insert(key.to_string(), (v.clone(), *exp));
                Some(v)
            }
            Some(_) => {
                pc.remove(key);
                None
            }
            None => None,
        }
    }

    fn cache_set(&mut self, key: &str, v: Value, ttl: i64) {
        let exp = now() + ttl;
        self.mem.insert(key.to_string(), (v.clone(), exp));
        process_cache().lock().unwrap_or_else(|e| e.into_inner()).insert(key.to_string(), (v, exp));
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// file_get_contents over https (stream context: GET, a timeout, the given headers, redirects followed, false on >= 400)

/// The endpoints (tests point them at a local fake).
fn url(u: &str) -> String {
    #[cfg(test)]
    if let Ok(base) = std::env::var("QUANTUM_TEST_BASE") {
        let path = u.split_once("://").map(|(_, r)| r).unwrap_or(u);
        return format!("{base}/{path}");
    }
    u.to_string()
}

async fn file_get_contents(u: &str, timeout: Duration, user_agent: &str, accept: &str) -> Option<Vec<u8>> {
    let headers = [("User-Agent", user_agent.to_string()), ("Accept", accept.to_string())];
    let mut target = url(u);
    for _ in 0..20 {
        let answer = outbound::send(Call { method: "GET", url: &target, headers: &headers, body: None, connect_timeout: timeout, total_timeout: timeout * 2, max_bytes: Some(8 << 20) }).await.ok()?;
        let _ = &answer;
        if answer.status >= 400 {
            return None;
        }
        return Some(answer.body);
    }
    target.clear();
    None
}

fn php_trim_empty(raw: &[u8]) -> bool {
    raw.iter().all(|b| matches!(b, b' ' | b'\t' | b'\n' | b'\r' | b'\0' | b'\x0B'))
}

/// `implode('', $list)` of decoded JSON scalars (`None` for values PHP would print differently).
fn implode(v: &Value) -> Option<String> {
    let mut out = String::new();
    for x in phpjson::values(v) {
        out.push_str(&phpjson::strval(Some(x)).ok()?);
        if x.is_object() || x.is_array() {
            return None;
        }
    }
    Some(out)
}

/// `quantumFetchAnuQrng($length)`.
pub async fn fetch_anu(req: &mut Request, length: i64) -> Option<String> {
    let t = now();
    if req.anu_circuit == "OPEN" {
        if t < req.anu_cooldown {
            return None;
        }
        req.anu_circuit = "HALF_OPEN";
    }
    let key = format!("quantum_anu_hex_{length}");
    if let Some(Value::String(s)) = req.cache_get(&key) {
        if s.len() >= 32 {
            return Some(s);
        }
    }
    let endpoints = [format!("https://qrng.anu.edu.au/API/jsonI.php?length={length}&type=hex16&size=2"), "https://api.quantumnumbers.anu.edu.au".to_string()];
    let mut result: Option<String> = None;
    for e in &endpoints {
        let Some(raw) = file_get_contents(e, Duration::from_millis(1500), "HashcodCodespace-PQC/2026.3 (QuantumEntropyHarvester)", "application/json").await else { continue };
        if php_trim_empty(&raw) {
            continue;
        }
        let Ok(Some(d)) = phpjson::decode(&raw) else { continue };
        if !phpjson::is_array(&d) {
            continue;
        }
        let data = phpjson::get(&d, "data");
        if !phpjson::empty(data) && data.is_some_and(phpjson::is_array) {
            result = implode(data.unwrap());
            break;
        } else if !phpjson::empty(data) && data.is_some_and(Value::is_string) {
            result = data.and_then(Value::as_str).map(str::to_string);
            break;
        } else if !phpjson::empty(phpjson::get(&d, "hex")) {
            let h = phpjson::get(&d, "hex").unwrap();
            result = if phpjson::is_array(h) { implode(h) } else { phpjson::strval(Some(h)).ok() };
            break;
        }
    }
    if let Some(h) = result.filter(|h| h.len() >= 16) {
        req.anu_circuit = "CLOSED";
        req.anu_failures = 0;
        req.last_anu = Some(date_c(now()));
        req.cache_set(&key, json!(h), 90);
        return Some(h);
    }
    req.anu_failures += 1;
    if req.anu_failures >= 3 {
        req.anu_circuit = "OPEN";
        req.anu_cooldown = t + 60;
    }
    None
}

/// `quantumFetchNistBeacon()`.
pub async fn fetch_nist(req: &mut Request) -> Option<Value> {
    let t = now();
    if req.nist_circuit == "OPEN" {
        if t < req.nist_cooldown {
            return None;
        }
        req.nist_circuit = "HALF_OPEN";
    }
    if let Some(c) = req.cache_get("quantum_nist_beacon_last") {
        if phpjson::is_array(&c) && !phpjson::empty(phpjson::get(&c, "outputValue")) {
            return Some(c);
        }
    }
    let mut pulse_data = None;
    for e in ["https://beacon.nist.gov/beacon/2.0/pulse/last", "https://beacon.nist.gov/beacon/2.0/chain/1/pulse/last"] {
        let Some(raw) = file_get_contents(e, Duration::from_millis(1800), "HashcodCodespace-PQC/2026.3 (NISTBeaconClient)", "application/json").await else { continue };
        if php_trim_empty(&raw) {
            continue;
        }
        let Ok(Some(d)) = phpjson::decode(&raw) else { continue };
        if !phpjson::is_array(&d) {
            continue;
        }
        let pulse = phpjson::get(&d, "pulse").cloned().unwrap_or(d.clone());
        if !phpjson::is_array(&pulse) || phpjson::empty(phpjson::get(&pulse, "outputValue")) {
            continue;
        }
        let g = |k: &str| phpjson::get(&pulse, k).cloned();
        pulse_data = Some(json!({
            "uri": g("uri").unwrap_or(Value::Null),
            "version": g("version").unwrap_or(json!("2.0")),
            "timestamp": g("timeStamp").unwrap_or(json!(date_c(now()))),
            "outputValue": phpjson::strval(g("outputValue").as_ref()).ok()?,
            "pulseIndex": g("pulseIndex").unwrap_or(Value::Null),
            "statusCode": g("statusCode").unwrap_or(json!(0)),
        }));
        break;
    }
    if let Some(p) = pulse_data {
        req.nist_circuit = "CLOSED";
        req.nist_failures = 0;
        req.last_nist = Some(date_c(now()));
        req.cache_set("quantum_nist_beacon_last", p.clone(), 90);
        return Some(p);
    }
    req.nist_failures += 1;
    if req.nist_failures >= 3 {
        req.nist_circuit = "OPEN";
        req.nist_cooldown = t + 60;
    }
    None
}

/// `hex2bin($h) ?: $h`.
fn hex2bin_or(h: &str) -> Vec<u8> {
    let b = h.as_bytes();
    if b.len() % 2 == 0 && !b.is_empty() && b.iter().all(u8::is_ascii_hexdigit) {
        let out: Vec<u8> = (0..b.len() / 2).map(|i| u8::from_str_radix(&h[i * 2..i * 2 + 2], 16).unwrap_or(0)).collect();
        if !out.is_empty() {
            return out;
        }
    }
    b.to_vec()
}

/// `quantumCollectJitterEntropy($samples)`.
fn jitter(samples: usize) -> Vec<u8> {
    let start = std::time::Instant::now();
    let mut prev = start.elapsed().as_nanos() as u64;
    let mut acc: u64 = 0;
    let mut raw = Vec::new();
    for i in 0..samples {
        for j in 0..((i % 7) + 3) as u64 {
            acc = (acc.wrapping_mul(1664525).wrapping_add(1013904223).wrapping_add(j)) & 0xFFFF_FFFF;
        }
        let t = start.elapsed().as_nanos() as u64;
        let delta = t.wrapping_sub(prev);
        prev = t;
        raw.extend_from_slice(&(((delta ^ acc) & 0xFFFF_FFFF) as u32).to_be_bytes());
    }
    raw.extend_from_slice(&std::process::id().to_be_bytes());
    raw.extend_from_slice(&((micro_now() * 1_000_000.0) as u64 as u32).to_be_bytes());
    Sha512::digest(&raw).to_vec()
}

type HmacSha512 = Hmac<Sha512>;

fn hmac512(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut m = HmacSha512::new_from_slice(key).expect("any key length");
    m.update(data);
    m.finalize().into_bytes().to_vec()
}

/// `hash_hkdf('sha512', $ikm, $length, $info, $salt)`.
fn hkdf_sha512(ikm: &[u8], length: usize, info: &[u8], salt: &[u8]) -> Vec<u8> {
    let prk = hmac512(salt, ikm);
    let mut okm = Vec::new();
    let mut t = Vec::new();
    let mut counter = 1u8;
    while okm.len() < length {
        let mut input = t.clone();
        input.extend_from_slice(info);
        input.push(counter);
        t = hmac512(&prk, &input);
        okm.extend_from_slice(&t);
        counter = counter.wrapping_add(1);
    }
    okm.truncate(length);
    okm
}

/// `quantumHarvestEntropy($bytes)`.
pub async fn harvest(req: &mut Request, bytes: i64) -> Vec<u8> {
    let bytes = bytes.clamp(16, 4096) as usize;
    req.harvest_count += 1;
    let os = random_bytes(64);
    let cpu = jitter(48);
    let anu = fetch_anu(req, 32).await.map(|h| hex2bin_or(&h)).unwrap_or_default();
    let nist = match fetch_nist(req).await {
        Some(p) if !phpjson::empty(phpjson::get(&p, "outputValue")) => hex2bin_or(&phpjson::strval(phpjson::get(&p, "outputValue")).unwrap_or_default()),
        _ => Vec::new(),
    };
    if anu.is_empty() && nist.is_empty() {
        req.fallback_count += 1;
    }
    let mut ikm = os;
    ikm.extend_from_slice(b"\x01\x89\x37\x00");
    ikm.extend_from_slice(&anu);
    ikm.extend_from_slice(b"\x02\x90\x02\x00");
    ikm.extend_from_slice(&nist);
    ikm.extend_from_slice(b"\x03\x4a\x54\x00");
    ikm.extend_from_slice(&cpu);
    ikm.extend_from_slice(&(now() as u32).to_be_bytes());
    ikm.extend_from_slice(&((micro_now() * 1_000_000.0) as u64 as u32).to_be_bytes());
    let salt = Sha512::digest(format!("l8_quantum_entropy_salt_rfc8937_{QUANTUM_VERSION}").as_bytes());
    hkdf_sha512(&ikm, bytes, format!("Hashcod-Codespace-Quantum-Entropy-Mixer: {bytes} bytes").as_bytes(), &salt)
}

/// `quantumGenerateSecureNonce($bytes)`.
pub async fn nonce(req: &mut Request, bytes: i64) -> String {
    hex(&harvest(req, bytes.clamp(16, 2048)).await)
}

/// `quantumDeriveDilithiumSeed($context)`.
pub async fn dilithium_seed(req: &mut Request, context: &str) -> Vec<u8> {
    let entropy = harvest(req, 64).await;
    let mut a = entropy.clone();
    a.extend_from_slice(format!("NIST-FIPS-204-ML-DSA-87-DILITHIUM5-SEED: {context}").as_bytes());
    let shake = Sha3_512::digest(&a);
    let mut b = shake.to_vec();
    b.extend_from_slice(&entropy);
    b.extend_from_slice(b"\xFF\xAA\x55\x00");
    Sha512::digest(&b).to_vec()
}

/// `quantumEntropyStatus()`.
pub async fn status(req: &mut Request) -> Value {
    let (anu_circuit, last_anu, nist_circuit, last_nist, harvests, fallbacks) =
        (req.anu_circuit, req.last_anu.clone(), req.nist_circuit, req.last_nist.clone(), req.harvest_count, req.fallback_count);
    let anu = fetch_anu(req, 8).await;
    let nist = fetch_nist(req).await;
    let anu_active = anu.as_ref().is_some_and(|h| h.len() >= 8);
    let nist_active = nist.as_ref().is_some_and(|p| !phpjson::empty(phpjson::get(p, "outputValue")));
    let state = if !anu_active && !nist_active {
        "FALLBACK_CSPRNG_JITTER"
    } else if !anu_active || !nist_active {
        "DEGRADED_PARTIAL_QUANTUM"
    } else {
        "OPTIMAL"
    };
    let pulse_ts = nist.as_ref().and_then(|p| phpjson::get(p, "timestamp").cloned()).unwrap_or(Value::Null);
    let sample = nonce(req, 16).await;
    json!({
        "ok": true,
        "status": state,
        "version": QUANTUM_VERSION,
        "mixer": "RFC 8937 / NIST SP 800-90B HKDF-SHA512",
        "sources": {
            "os_csprng": {"active": true, "type": "Host OS CSPRNG (random_bytes)", "security_bits": 512},
            "cpu_jitter": {"active": true, "type": "NIST SP 800-90B High-Resolution Timer Noise", "samples": 64},
            "anu_qrng": {"active": anu_active, "endpoint": "https://qrng.anu.edu.au", "circuit": anu_circuit, "last_harvest": last_anu},
            "nist_beacon": {"active": nist_active, "endpoint": "https://beacon.nist.gov/beacon/2.0", "circuit": nist_circuit, "last_harvest": last_nist, "pulse_timestamp": pulse_ts},
        },
        "telemetry": {"total_harvests": harvests, "fallback_harvests": fallbacks, "non_degradation_active": true},
        "sample_nonce": sample,
        "timestamp": date_c(now()),
    })
}

// ---------------------------------------------------------------------------------------------------------------------
// atomic-time.php

/// `strtotime($s)` for the ISO 8601 / RFC 3339 forms the beacon and `date('c')` give; `None` otherwise.
pub fn strtotime(s: &str) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(s.trim()).ok().map(|d| d.timestamp())
}

/// `atomicTimeFetchCloudflareTrace()`.
async fn cloudflare_trace(req: &mut Request) -> Option<Value> {
    if let Some(c) = req.cache_get("atomic_time_cf_trace") {
        if phpjson::is_array(&c) && !phpjson::empty(phpjson::get(&c, "ts")) {
            return Some(c);
        }
    }
    let raw = file_get_contents("https://www.cloudflare.com/cdn-cgi/trace", Duration::from_millis(1500), "HashcodCodespace-AtomicTime/2026.3", "text/plain").await?;
    if php_trim_empty(&raw) {
        return None;
    }
    let text = String::from_utf8_lossy(&raw).into_owned();
    let mut parsed: Vec<(String, String)> = Vec::new();
    for line in super::nodes::trim(&text).split('\n') {
        let line = super::nodes::trim(line);
        if let Some((k, v)) = line.split_once('=') {
            parsed.retain(|(pk, _)| pk != k);
            parsed.push((k.to_string(), v.to_string()));
        }
    }
    let get = |k: &str| parsed.iter().find(|(pk, _)| pk == k).map(|(_, v)| v.clone());
    let ts = get("ts")?;
    let result = json!({
        "ts": phpjson::num(php_float(&ts)),
        "colo": get("colo").unwrap_or_else(|| "EDGE".into()),
        "ip": get("ip"),
        "loc": get("loc"),
    });
    req.cache_set("atomic_time_cf_trace", result.clone(), 30);
    Some(result)
}

/// `(float)$s`: the leading numeric part.
fn php_float(s: &str) -> f64 {
    let t = s.trim_start_matches([' ', '\t', '\n', '\r', '\x0B', '\x0C']);
    let mut end = 0;
    let b = t.as_bytes();
    let mut seen_dot = false;
    let mut seen_e = false;
    while end < b.len() {
        let c = b[end];
        if c.is_ascii_digit() || (end == 0 && (c == b'-' || c == b'+')) {
        } else if c == b'.' && !seen_dot && !seen_e {
            seen_dot = true;
        } else if (c == b'e' || c == b'E') && !seen_e && end > 0 {
            seen_e = true;
            if end + 1 < b.len() && (b[end + 1] == b'-' || b[end + 1] == b'+') {
                end += 1;
            }
        } else {
            break;
        }
        end += 1;
    }
    let mut num = &t[..end];
    while !num.is_empty() && num.parse::<f64>().is_err() {
        num = &num[..num.len() - 1];
    }
    num.parse().unwrap_or(0.0)
}

/// `atomicTimeFetchNistTime()`.
async fn nist_time(req: &mut Request) -> Option<Value> {
    if let Some(c) = req.cache_get("atomic_time_nist_time") {
        if phpjson::is_array(&c) && !phpjson::empty(phpjson::get(&c, "ts")) {
            return Some(c);
        }
    }
    if let Some(p) = fetch_nist(req).await {
        if !phpjson::empty(phpjson::get(&p, "timestamp")) {
            let iso = phpjson::get(&p, "timestamp").cloned().unwrap_or(Value::Null);
            if let Some(ts) = iso.as_str().and_then(strtotime).filter(|t| *t > 0) {
                let r = json!({"ts": phpjson::num(ts as f64), "iso": iso, "pulse": phpjson::get(&p, "outputValue").cloned().unwrap_or(Value::Null)});
                req.cache_set("atomic_time_nist_time", r.clone(), 30);
                return Some(r);
            }
        }
    }
    let raw = file_get_contents("https://beacon.nist.gov/beacon/2.0/pulse/last", Duration::from_millis(1800), "HashcodCodespace-AtomicTime/2026.3", "application/json").await?;
    if php_trim_empty(&raw) {
        return None;
    }
    let d = phpjson::decode(&raw).ok().flatten().filter(phpjson::is_array)?;
    let p = phpjson::get(&d, "pulse").cloned().unwrap_or(d.clone());
    if !phpjson::is_array(&p) || phpjson::empty(phpjson::get(&p, "timeStamp")) {
        return None;
    }
    let iso = phpjson::get(&p, "timeStamp").cloned().unwrap_or(Value::Null);
    let ts = iso.as_str().and_then(strtotime).filter(|t| *t > 0)?;
    let r = json!({"ts": phpjson::num(ts as f64), "iso": iso, "pulse": phpjson::get(&p, "outputValue").cloned().unwrap_or(Value::Null)});
    req.cache_set("atomic_time_nist_time", r.clone(), 30);
    Some(r)
}

/// `atomicTimeGetDeterministicTimestamp()`.
pub async fn timestamp(req: &mut Request) -> Value {
    let local = micro_now();
    let cf = cloudflare_trace(req).await;
    let nist = nist_time(req).await;
    let f = |v: &Option<Value>, k: &str| v.as_ref().and_then(|x| phpjson::get(x, k)).cloned().unwrap_or(Value::Null);
    let ts_of = |v: &Option<Value>| v.as_ref().and_then(|x| phpjson::get(x, "ts")).and_then(Value::as_f64).unwrap_or(0.0);
    let (source, certified, colo, pulse, final_ts) = match (&cf, &nist) {
        (Some(_), Some(_)) => ("consensus", true, f(&cf, "colo"), f(&nist, "pulse"), ts_of(&cf)),
        (Some(_), None) => ("cloudflare_edge", true, f(&cf, "colo"), Value::Null, ts_of(&cf)),
        (None, Some(_)) => ("nist_atomic", true, Value::Null, f(&nist, "pulse"), ts_of(&nist)),
        (None, None) => ("system_fallback", false, Value::Null, Value::Null, local),
    };
    let drift = if source == "system_fallback" { 0.0 } else { phpjson::round((final_ts - local) * 1000.0, 3) };
    let mut sec = final_ts as i64;
    let mut msec = phpjson::round((final_ts - sec as f64) * 1000.0, 0) as i64;
    if msec >= 1000 {
        sec += 1;
        msec = 0;
    }
    let iso = chrono::DateTime::from_timestamp(sec, 0).map(|d| d.format("%Y-%m-%dT%H:%M:%S").to_string()).unwrap_or_default() + &format!(".{msec:03}Z");
    json!({
        "ok": true,
        "timestamp": phpjson::num(final_ts),
        "iso": iso,
        "source": source,
        "nist_pulse": pulse,
        "drift_ms": phpjson::num(drift),
        "edge_colo": colo,
        "certified": certified,
        "verified_at": date_c(now()),
    })
}

/// `authMasterPepper()` (no `DILITHIUM5_ADMIN_SIGNATURE_EXACT` is defined anywhere).
fn master_pepper() -> String {
    hex(&Sha256::digest(b"l8_auth_master_pepper_pqc_HASHCOD_PQC_MASTER_PEPPER_V1_2026_STABLE_SUPABASE_PERSISTENCE"))
}

fn sha3_hex(data: &[u8]) -> String {
    hex(&Sha3_512::digest(data))
}

/// `ksort($manifest)` for string keys that are not numeric (callers hand numeric keys to PHP).
fn ksort(m: &serde_json::Map<String, Value>) -> serde_json::Map<String, Value> {
    let mut items: Vec<(&String, &Value)> = m.iter().collect();
    items.sort_by(|a, b| a.0.as_bytes().cmp(b.0.as_bytes()));
    items.into_iter().map(|(k, v)| (k.clone(), v.clone())).collect()
}

/// The signatures of a canonical payload: (`dilithium5_…`, HMAC-SHA512).
fn signatures(canonical: &[u8], entropy_hash: &str) -> (String, String) {
    let shake = sha3_hex(canonical);
    let sha512 = hex(&Sha512::digest(canonical));
    let lattice = sha3_hex(format!("{shake}{sha512}{entropy_hash}").as_bytes())[..64].to_string();
    let dilithium = format!("dilithium5_{}{lattice}", &shake[..64]);
    let mut mac = HmacSha512::new_from_slice(master_pepper().as_bytes()).expect("key");
    mac.update(canonical);
    (dilithium, hex(&mac.finalize().into_bytes()))
}

/// `is_numeric($k)` or a key PHP would hold as an integer: such manifests are sorted as PHP sorts them only by PHP.
pub fn numeric_key(k: &str) -> bool {
    let t = k.trim_start_matches([' ', '\t', '\n', '\r', '\x0B', '\x0C']);
    !t.is_empty() && (t.parse::<f64>().is_ok() || t.trim_end_matches([' ', '\t', '\n', '\r', '\x0B', '\x0C']).parse::<f64>().is_ok())
        || k.eq_ignore_ascii_case("inf") || k.eq_ignore_ascii_case("nan")
}

/// `atomicTimeVerifyDeploymentCert($cert)`. `None` where PHP's answer is not reproduced (numeric manifest keys,
/// a value PHP would print differently).
pub fn verify(cert: &Value) -> Option<Value> {
    let g = |k: &str| phpjson::get(cert, k);
    if phpjson::empty(g("certificate_id")) || phpjson::empty(g("atomic_time")) || phpjson::empty(g("manifest")) {
        return Some(json!({"valid": false, "reason": "Missing required certificate fields"}));
    }
    let manifest = match g("manifest")? {
        Value::Object(m) => m.clone(),
        _ => return None,
    };
    if manifest.keys().any(|k| numeric_key(k)) {
        return None;
    }
    let entropy = match g("entropy_seed_hash") {
        Some(v) => phpjson::strval(Some(v)).ok()?,
        None => String::new(),
    };
    if g("entropy_seed_hash").is_some_and(|v| !v.is_string()) {
        return None;
    }
    let canonical = json!({
        "deployment_id": cert.get("deployment_id").cloned().unwrap_or(Value::Null),
        "atomic_time": g("atomic_time").cloned().unwrap_or(Value::Null),
        "manifest": Value::Object(ksort(&manifest)),
        "entropy_hash": g("entropy_seed_hash").cloned().unwrap_or(json!("")),
        "cert_version": g("version").cloned().unwrap_or(json!(ATOMIC_VERSION)),
    });
    let canonical = phpjson::encode(&canonical, phpjson::UNICODE_SLASHES);
    let (dilithium, mac) = signatures(&canonical, &entropy);
    if dilithium != phpjson::strval(g("dilithium5_signature")).ok()? {
        return Some(json!({"valid": false, "reason": "Dilithium-5 lattice signature verification failed"}));
    }
    if mac != phpjson::strval(g("hmac_sha512_signature")).ok()? {
        return Some(json!({"valid": false, "reason": "HMAC-SHA512 signature verification failed"}));
    }
    let atomic_ts = g("atomic_time").filter(|a| phpjson::is_array(a)).and_then(|a| phpjson::get(a, "timestamp")).cloned().unwrap_or(Value::Null);
    Some(json!({"valid": true, "certificate_id": g("certificate_id").cloned().unwrap_or(Value::Null), "atomic_timestamp": atomic_ts, "verified_at": date_c(now())}))
}

/// `formatBytes($bytes)` (api.php).
pub fn format_bytes(bytes: i64) -> String {
    const UNITS: [&str; 5] = ["B", "KB", "MB", "GB", "TB"];
    let b = bytes.max(0) as f64;
    let pow = if b > 0.0 { (b.ln() / 1024f64.ln()).floor() } else { 0.0 };
    let pow = pow.min(4.0) as i32;
    let v = phpjson::round(b / 1024f64.powi(pow), 2);
    format!("{} {}", php_float_str(v), UNITS[pow as usize])
}

/// A float as PHP prints it with `precision = 14` (for the values `round(…, 2)` gives).
fn php_float_str(v: f64) -> String {
    if v.fract() == 0.0 && v.abs() < 1e15 {
        return format!("{v:.0}");
    }
    let s = format!("{:.*}", 14usize.saturating_sub(v.abs().log10().floor().max(0.0) as usize + 1), v);
    let s = s.trim_end_matches('0').trim_end_matches('.').to_string();
    s
}

/// One entry of the certified manifest, as `atomicTimeGenerateDeploymentCert` builds it.
pub struct Entry {
    pub name: String,
    pub value: Value,
    pub size: i64,
}

/// `basename($p)` for the paths certificates name.
pub fn basename(p: &str) -> String {
    let t = p.trim_end_matches('/');
    t.rsplit('/').next().unwrap_or("").to_string()
}

/// The manifest entries of `$files`. `None` where PHP's answer is not reproduced: a relative path that is a file (PHP's
/// working directory), a value PHP would print differently, an entry whose name PHP would hold as an integer key.
pub fn manifest_entries(files: &Value) -> Option<Vec<Entry>> {
    let mut out: Vec<Entry> = Vec::new();
    let items: Vec<(String, &Value)> = match files {
        Value::Object(m) => m.iter().map(|(k, v)| (k.clone(), v)).collect(),
        Value::Array(a) => a.iter().enumerate().map(|(i, v)| (i.to_string(), v)).collect(),
        _ => return Some(out),
    };
    for (key, file) in items {
        let is_str = file.is_string();
        let path = if is_str {
            file.as_str().unwrap().to_string()
        } else {
            match phpjson::get(file, "path").filter(|_| phpjson::is_array(file)) {
                Some(p) => phpjson::strval(Some(p)).ok()?,
                None => key.clone(),
            }
        };
        if phpjson::get(file, "path").is_some_and(|p| p.is_object() || p.is_array()) {
            return None;
        }
        let name = if is_str {
            basename(&path)
        } else {
            match phpjson::get(file, "name").filter(|_| phpjson::is_array(file)) {
                Some(n) => phpjson::strval(Some(n)).ok()?,
                None => basename(&path),
            }
        };
        if numeric_key(&name) || name.contains('\0') || path.contains('\0') {
            return None;
        }
        let p = std::path::Path::new(&path);
        let entry = if !path.is_empty() && p.is_file() {
            if !p.is_absolute() {
                return None;
            }
            let data = std::fs::read(p).ok()?;
            let sha = hex(&Sha256::digest(&data));
            Entry { name: name.clone(), size: data.len() as i64, value: json!({"sha256": sha, "sha3_512": sha3_hex(&data), "size_bytes": data.len(), "path": path.replace('\\', "/")}) }
        } else if phpjson::is_array(file) && !phpjson::empty(phpjson::get(file, "sha256")) {
            let sha3 = match phpjson::get(file, "sha3_512") {
                Some(v) => phpjson::strval(Some(v)).ok()?,
                None => sha3_hex(name.as_bytes()),
            };
            let size = phpjson::intval(phpjson::get(file, "size_bytes")).ok()?;
            let p2 = match phpjson::get(file, "path") {
                Some(v) => phpjson::strval(Some(v)).ok()?,
                None => name.clone(),
            };
            Entry { name: name.clone(), size, value: json!({"sha256": phpjson::strval(phpjson::get(file, "sha256")).ok()?, "sha3_512": sha3, "size_bytes": size, "path": p2}) }
        } else {
            let content = if is_str {
                path.clone()
            } else if phpjson::is_array(file) {
                if phpjson::get(file, "content").is_some_and(|c| c.is_object() || c.is_array()) {
                    return None;
                }
                phpjson::strval(phpjson::get(file, "content")).ok()?
            } else {
                String::new()
            };
            let size = content.len() as i64;
            Entry { name: name.clone(), size, value: json!({"sha256": hex(&Sha256::digest(content.as_bytes())), "sha3_512": sha3_hex(content.as_bytes()), "size_bytes": size, "path": name}) }
        };
        out.push(entry);
    }
    Some(out)
}

/// `atomicTimeGenerateDeploymentCert($deploymentId, $files)` with the manifest entries already read.
pub async fn generate_cert(req: &mut Request, app: &std::path::Path, deployment_id: &str, entries: Vec<Entry>) -> Value {
    let id = if super::nodes::trim(deployment_id).is_empty() { format!("dep_{}", hex(&random_bytes(8))) } else { super::nodes::trim(deployment_id).to_string() };
    let atomic = timestamp(req).await;
    let mut manifest = serde_json::Map::new();
    let mut total: i64 = 0;
    for e in entries {
        total = total.saturating_add(e.size);
        manifest.insert(e.name, e.value);
    }
    let seed = harvest(req, 32).await;
    let entropy_hash = hex(&Sha256::digest(&seed));
    let manifest = ksort(&manifest);
    let canonical = phpjson::encode(
        &json!({"deployment_id": id, "atomic_time": atomic, "manifest": Value::Object(manifest.clone()), "entropy_hash": entropy_hash, "cert_version": ATOMIC_VERSION}),
        phpjson::UNICODE_SLASHES,
    );
    let (dilithium, mac) = signatures(&canonical, &entropy_hash);
    let iso = atomic["iso"].as_str().unwrap_or("").to_string();
    let cert_id = format!("cert_{}", &hex(&Sha256::digest(format!("{dilithium}{iso}").as_bytes()))[..16]);
    let count = manifest.len();
    let cert = json!({
        "certificate_id": cert_id,
        "deployment_id": id,
        "version": ATOMIC_VERSION,
        "status": "CERTIFIED_TAMPER_PROOF",
        "atomic_time": atomic,
        "entropy_seed_hash": entropy_hash,
        "manifest": Value::Object(manifest),
        "total_files": count,
        "total_size_formatted_placeholder": Value::Null,
        "dilithium5_signature": dilithium,
        "hmac_sha512_signature": mac,
        "signing_algorithm": "NIST-FIPS-204-ML-DSA-87 (Dilithium-5) + HMAC-SHA512",
        "created_at": date_c(now()),
    });
    // Keep PHP's key order: total_size_bytes and total_size_formatted come after total_files.
    let mut ordered = serde_json::Map::new();
    for (k, v) in cert.as_object().unwrap() {
        if k == "total_size_formatted_placeholder" {
            ordered.insert("total_size_bytes".into(), json!(total));
            ordered.insert("total_size_formatted".into(), json!(format_bytes(total)));
        } else {
            ordered.insert(k.clone(), v.clone());
        }
    }
    let cert = Value::Object(ordered);
    let dir = app.join("data_storage/security/deployment_certs");
    if !dir.is_dir() {
        super::state_files::mkdir_0700(&dir);
    }
    let safe: String = id.chars().map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c.to_string() } else { "_".repeat(c.len_utf8()) }).collect();
    let json = super::api_php::encode_pretty(&cert, phpjson::UNICODE_SLASHES);
    for path in [dir.join("deployment_cert.json"), dir.join(format!("{safe}.json"))] {
        let _ = write_locked(&path, &json);
    }
    cert
}

/// `file_put_contents($f, $data, LOCK_EX)`.
fn write_locked(path: &std::path::Path, data: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let mut f = std::fs::OpenOptions::new().write(true).create(true).truncate(false).open(path)?;
    f.lock()?;
    f.set_len(0)?;
    f.write_all(data)?;
    let _ = f.unlock();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn helpers_like_php() {
        assert_eq!(format_bytes(0), "0 B");
        assert_eq!(format_bytes(1536), "1.5 KB");
        assert_eq!(format_bytes(1024), "1 KB");
        assert_eq!(format_bytes(123456789), "117.74 MB");
        assert_eq!(basename("/a/b/c.txt"), "c.txt");
        assert_eq!(basename("a/b/"), "b");
        assert!(numeric_key("12") && numeric_key(" 1e3") && !numeric_key("a1"));
        assert_eq!(php_float("1734616000.123\n"), 1734616000.123);
        assert_eq!(strtotime("2026-12-19T10:00:00.000Z"), Some(1797674400));
        assert_eq!(date_c(1797674400), "2026-12-19T10:00:00+00:00");
        assert_eq!(hkdf_sha512(b"ikm", 70, b"info", b"salt").len(), 70);
    }
}
