//! Hashcod servers (`hashcod-nodes-lib.php` and `hashcod-nodes-cloudflare-lib.php`): the machines users link to their
//! account, their pairing codes, heartbeats, monthly traffic and abuse reports, kept as JSON files under
//! `data_storage/nodes/` (one file per key, `:` written as `__`, read-modify-write under `flock` on `.lock`), byte for
//! byte as PHP writes them; and the Cloudflare Tunnel each server gets (`https://s<number>.<domain>`), called the way
//! PHP's curl calls the Cloudflare API.
//!
//! What only PHP reproduces is reported as `E::Php` (callers decide that before anything is written): the shared KV
//! (PostgreSQL), and an account's Pro granted by the administrator (`accountProEnds`, asked of GoTrue behind PHP's cache)
//! whenever a service key is configured.

use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;

use base64::Engine;
use hmac::{Hmac, Mac};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use super::outbound::{self, Call};
use super::phpjson;
use super::Ctx;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum E {
    /// Only PHP can go on (see the module notes).
    Php,
    /// `RuntimeException('hnodes_storage')`: a file could not be written.
    Storage,
}

pub type R<T> = Result<T, E>;

impl From<phpjson::NeedsPhp> for E {
    fn from(_: phpjson::NeedsPhp) -> E {
        E::Php
    }
}

pub const PAIR_TTL: i64 = 600;
pub const ONLINE_SECONDS: i64 = 90;
pub const HEARTBEAT_SECONDS: i64 = 30;
const ALPHABET: &[u8] = b"23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const MAX_BEAT_BYTES: i64 = 50_000_000_000;
const GATEWAY: &str = "http://127.0.0.1:47616";
pub const REPORT_REASONS: [&str; 7] = ["phishing", "malware", "scam", "illegal", "copyright", "spam", "other"];

pub fn now() -> i64 {
    super::auth::now()
}

/// `random_int(0, $n - 1)`.
fn random_below(n: usize) -> usize {
    loop {
        let mut b = [0u8; 4];
        getrandom::getrandom(&mut b).expect("OS randomness");
        let v = u32::from_le_bytes(b) as u64;
        let limit = (u32::MAX as u64 + 1) / n as u64 * n as u64;
        if v < limit {
            return (v % n as u64) as usize;
        }
    }
}

/// `hnodesDraw($n)`.
pub fn draw(n: usize) -> String {
    (0..n).map(|_| ALPHABET[random_below(ALPHABET.len())] as char).collect()
}

pub fn random_hex(bytes: usize) -> String {
    let mut b = vec![0u8; bytes];
    getrandom::getrandom(&mut b).expect("OS randomness");
    hex(&b)
}

pub fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

pub fn sha256_hex(data: &[u8]) -> String {
    hex(&Sha256::digest(data))
}

/// PHP `trim()`.
pub fn trim(s: &str) -> &str {
    s.trim_matches([' ', '\t', '\n', '\r', '\0', '\x0B'])
}

/// `mb_substr($s, 0, $n)`.
pub fn mb_substr(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

/// `(int)$v` of a stored value.
pub fn int(v: Option<&Value>) -> R<i64> {
    Ok(phpjson::intval(v)?)
}

/// `(string)$v` of a stored or decoded value.
pub fn string(v: Option<&Value>) -> R<String> {
    Ok(phpjson::strval(v)?)
}

/// `$a[$k] ?? null` on a record.
pub fn get<'a>(v: &'a Value, k: &str) -> Option<&'a Value> {
    phpjson::get(v, k)
}

fn truthy(v: Option<&Value>) -> bool {
    !phpjson::empty(v)
}

fn set(node: &mut Value, k: &str, v: Value) {
    if let Value::Object(m) = node {
        m.insert(k.to_string(), v);
    }
}

fn unset(node: &mut Value, k: &str) {
    if let Value::Object(m) = node {
        m.shift_remove(k);
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// Configuration (hncfEnv and friends)

/// What the nodes library reads from the environment and secrets.
#[derive(Debug, Clone)]
pub struct Cfg {
    token: String,
    account: String,
    zone: String,
    domain: String,
    api_base: String,
    ints: Vec<(&'static str, String)>,
}

fn is_hex32(s: &str) -> bool {
    s.len() == 32 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// `/^[a-z0-9-]+(\.[a-z0-9-]+)+$/`.
fn domain_ok(d: &str) -> bool {
    let label = |l: &str| !l.is_empty() && l.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    let parts: Vec<&str> = d.split('.').collect();
    parts.len() >= 2 && parts.iter().all(|l| label(l))
}

impl Cfg {
    /// Reads every value once. `E::Php` when a secret may be in a store only PHP reads.
    pub fn read(ctx: &Ctx) -> R<Cfg> {
        let env = |name: &str| -> R<String> {
            match ctx.env.secret(name) {
                Ok(v) => Ok(trim(&v).to_string()),
                Err(_) => Err(E::Php),
            }
        };
        let domain = env("HASHCOD_NODES_DOMAIN")?.to_ascii_lowercase();
        // Tests only may point the client at a local fake of the Cloudflare API (hncfApiBase).
        let test = if std::env::var("APP_ENV").as_deref() == Ok("test") { std::env::var("HASHCOD_CLOUDFLARE_API_BASE").unwrap_or_default() } else { String::new() };
        let test_ok = test.strip_prefix("http://127.0.0.1:").is_some_and(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()));
        let mut ints = Vec::new();
        for name in ["HASHCOD_NODES_PRO_SERVERS", "HASHCOD_NODES_PRO_GB", "HASHCOD_NODES_FREE_SERVERS", "HASHCOD_NODES_FREE_GB", "HASHCOD_NODES_MONTHLY_GB", "HASHCOD_NODES_FREE_PUBLIC"] {
            ints.push((name, env(name)?));
        }
        Ok(Cfg {
            token: env("CLOUDFLARE_API_TOKEN")?,
            account: env("CLOUDFLARE_ACCOUNT_ID")?,
            zone: env("CLOUDFLARE_ZONE_ID")?,
            domain: if domain_ok(&domain) { domain } else { "hashcodcodespace.dev".into() },
            api_base: if test_ok { test } else { "https://api.cloudflare.com/client/v4".into() },
            ints,
        })
    }

    /// `hncfReady()`.
    pub fn ready(&self) -> bool {
        !self.token.is_empty() && is_hex32(&self.account) && is_hex32(&self.zone)
    }

    /// `hncfDomain()`.
    pub fn domain(&self) -> &str {
        &self.domain
    }

    /// `hnodesEnvInt($name, $default, $min, $max)`.
    fn env_int(&self, name: &str, default: i64, min: i64, max: i64) -> i64 {
        let raw = self.ints.iter().find(|(n, _)| *n == name).map(|(_, v)| v.as_str()).unwrap_or("");
        if !raw.is_empty() && raw.bytes().all(|b| b.is_ascii_digit()) {
            let v = raw.parse::<i64>().unwrap_or(i64::MAX);
            min.max(v.min(max))
        } else {
            default
        }
    }

    /// `hnodesPlanConfig($pro)`.
    pub fn plan_config(&self, pro: bool) -> Value {
        if pro {
            json!({"pro": true, "servers": self.env_int("HASHCOD_NODES_PRO_SERVERS", 5, 1, 1000), "gb": self.env_int("HASHCOD_NODES_PRO_GB", 20, 1, 100000), "public": true})
        } else {
            let gb = self.env_int("HASHCOD_NODES_FREE_GB", self.env_int("HASHCOD_NODES_MONTHLY_GB", 1, 1, 100000), 1, 100000);
            json!({"pro": false, "servers": self.env_int("HASHCOD_NODES_FREE_SERVERS", 1, 0, 1000), "gb": gb, "public": self.env_int("HASHCOD_NODES_FREE_PUBLIC", 0, 0, 1) == 1})
        }
    }

    /// `hncfHostname($node)`.
    pub fn hostname(&self, node: &Value) -> R<String> {
        Ok(format!("s{}.{}", int(get(node, "number"))?, self.domain))
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// Storage

pub struct Store {
    dir: PathBuf,
}

impl Store {
    /// `hnodesDir()` (created 0700 when missing).
    pub fn open(app: &Path) -> Store {
        let dir = app.join("data_storage/nodes");
        if !dir.is_dir() {
            super::state_files::mkdir_0700(&dir);
        }
        Store { dir }
    }

    fn file(&self, key: &str) -> PathBuf {
        self.dir.join(format!("{}.json", key.replace(':', "__")))
    }

    /// `hnodesGet($key)`.
    pub fn get(&self, key: &str) -> R<Option<Value>> {
        let f = self.file(key);
        if !f.is_file() {
            return Ok(None);
        }
        let raw = std::fs::read(&f).unwrap_or_default();
        let Some(mut d) = phpjson::decode(&raw)? else { return Ok(None) };
        if !phpjson::is_array(&d) {
            return Ok(None);
        }
        let exp = get(&d, "__exp").cloned();
        if truthy(exp.as_ref()) && phpjson::floatval(exp.as_ref())? <= now() as f64 {
            let _ = std::fs::remove_file(&f);
            return Ok(None);
        }
        unset(&mut d, "__exp");
        Ok(Some(d))
    }

    /// `hnodesPut($key, $value, $ttl)`.
    pub fn put(&self, key: &str, value: &Value, ttl: i64) -> R<()> {
        let mut value = value.clone();
        if ttl > 0 {
            set(&mut value, "__exp", json!(now() + ttl));
        }
        let bytes = phpjson::encode(&value, phpjson::UNICODE);
        // file_put_contents($f, $data, LOCK_EX): open (create), lock, truncate, write.
        let written = (|| -> std::io::Result<()> {
            let mut file = OpenOptions::new().write(true).create(true).truncate(false).open(self.file(key))?;
            file.lock()?;
            file.set_len(0)?;
            file.write_all(&bytes)?;
            let _ = file.unlock();
            Ok(())
        })();
        written.map_err(|_| E::Storage)
    }

    /// `hnodesDel($key)`.
    pub fn del(&self, key: &str) {
        let _ = std::fs::remove_file(self.file(key));
    }

    /// `hnodesKeys($prefix)`: keys starting with `prefix`, sorted.
    pub fn keys(&self, prefix: &str) -> Vec<String> {
        let want = prefix.replace(':', "__");
        let mut out: Vec<String> = std::fs::read_dir(&self.dir)
            .map(|it| {
                it.flatten()
                    .filter_map(|e| e.file_name().into_string().ok())
                    .filter(|n| n.starts_with(&want) && n.ends_with(".json") && !n.starts_with('.'))
                    .map(|n| n[..n.len() - 5].replace("__", ":"))
                    .collect()
            })
            .unwrap_or_default();
        out.sort();
        out
    }

    /// `hnodesUpdate($key, $fn)`: read-modify-write under the lock; `None` deletes. Returns what `f` returned.
    pub fn update(&self, key: &str, f: impl FnOnce(Option<Value>) -> R<Option<Value>>) -> R<Option<Value>> {
        let lock = OpenOptions::new().read(true).write(true).create(true).truncate(false).open(self.dir.join(".lock")).ok();
        if let Some(l) = &lock {
            let _ = l.lock();
        }
        let result = (|| {
            let cur = self.get(key)?;
            let next = f(cur)?;
            match &next {
                None => self.del(key),
                Some(v) => self.put(key, v, 0)?,
            }
            Ok(next)
        })();
        if let Some(l) = &lock {
            let _ = l.unlock();
        }
        result
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// Cloudflare (hashcod-nodes-cloudflare-lib.php)

/// `hncfCall()`'s answer: status (0 without one) and the decoded JSON array, if any.
struct CfAnswer {
    status: u16,
    data: Option<Value>,
}

impl CfAnswer {
    /// `hncfOk($r)`.
    fn ok(&self) -> bool {
        (200..300).contains(&self.status) && truthy(self.data.as_ref().and_then(|d| get(d, "success")))
    }
    fn result(&self) -> Option<&Value> {
        self.data.as_ref().and_then(|d| get(d, "result"))
    }
}

async fn cf_call(cfg: &Cfg, method: &str, path: &str, body: Option<&Value>) -> R<CfAnswer> {
    let url = format!("{}{}", cfg.api_base, path);
    let mut headers = vec![("Authorization", format!("Bearer {}", cfg.token)), ("Accept", "application/json".to_string())];
    if body.is_some() {
        headers.push(("Content-Type", "application/json".to_string()));
    }
    let answer = outbound::send(Call {
        method,
        url: &url,
        headers: &headers,
        body: body.map(|b| phpjson::encode(b, phpjson::SLASHES)),
        connect_timeout: Duration::from_secs(6),
        total_timeout: Duration::from_secs(15),
        max_bytes: None,
    })
    .await;
    match answer {
        Ok(a) => Ok(CfAnswer { status: a.status, data: phpjson::decode(&a.body)?.filter(phpjson::is_array) }),
        Err(_) => Ok(CfAnswer { status: 0, data: None }),
    }
}

/// `hncfIngress($node)`.
fn ingress(cfg: &Cfg, node: &Value) -> R<Value> {
    let host = cfg.hostname(node)?;
    let live = get(node, "status") == Some(&json!("active")) && !truthy(get(node, "_over_quota"));
    let first = if live {
        json!({"hostname": host, "service": GATEWAY, "originRequest": {"httpHostHeader": host}})
    } else {
        json!({"hostname": host, "service": "http_status:503"})
    };
    Ok(json!({"config": {"ingress": [first, {"service": "http_status:404"}]}}))
}

/// `/^[a-f0-9-]{36}$/`.
fn tunnel_id_ok(s: &str) -> bool {
    s.len() == 36 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b) || b == b'-')
}

/// `hncfSync($node)`.
async fn cf_sync(cfg: &Cfg, mut node: Value) -> R<Value> {
    if !cfg.ready() {
        return Ok(node);
    }
    if !truthy(get(&node, "access_key")) {
        set(&mut node, "access_key", json!(random_hex(32)));
    }
    let number = int(get(&node, "number"))?;
    if !truthy(get(&node, "tunnel_id")) {
        let id = string(get(&node, "id"))?;
        let body = json!({"name": format!("hashcod-s{number}-{id}"), "config_src": "cloudflare"});
        let r = cf_call(cfg, "POST", &format!("/accounts/{}/cfd_tunnel", cfg.account), Some(&body)).await?;
        let rid = r.result().and_then(|x| get(x, "id")).cloned();
        let tid = rid.as_ref().map(super::gates::php_str).unwrap_or_default();
        if !r.ok() || !tunnel_id_ok(&tid) {
            set(&mut node, "tunnel_error", json!("create"));
            return Ok(node);
        }
        set(&mut node, "tunnel_id", rid.unwrap_or(Value::Null));
    }
    if !truthy(get(&node, "dns_id")) {
        let tunnel = string(get(&node, "tunnel_id"))?;
        let body = json!({"type": "CNAME", "name": cfg.hostname(&node)?, "content": format!("{tunnel}.cfargotunnel.com"), "proxied": true, "comment": format!("Hashcod server #{number}")});
        let r = cf_call(cfg, "POST", &format!("/zones/{}/dns_records", cfg.zone), Some(&body)).await?;
        if !r.ok() {
            set(&mut node, "tunnel_error", json!("dns"));
            return Ok(node);
        }
        let dns = r.result().and_then(|x| get(x, "id")).map(super::gates::php_str).unwrap_or_default();
        set(&mut node, "dns_id", json!(dns));
    }
    let want = ingress(cfg, &node)?;
    let mark = sha256_hex(&phpjson::encode(&want, phpjson::DEFAULT));
    if get(&node, "tunnel_config") != Some(&json!(mark)) {
        let tunnel = string(get(&node, "tunnel_id"))?;
        let r = cf_call(cfg, "PUT", &format!("/accounts/{}/cfd_tunnel/{tunnel}/configurations", cfg.account), Some(&want)).await?;
        if !r.ok() {
            set(&mut node, "tunnel_error", json!("config"));
            return Ok(node);
        }
        set(&mut node, "tunnel_config", json!(mark));
    }
    unset(&mut node, "tunnel_error");
    Ok(node)
}

/// `hncfConnectorToken($node)`.
pub async fn cf_connector_token(cfg: &Cfg, node: &Value) -> R<String> {
    if !cfg.ready() || !truthy(get(node, "tunnel_id")) {
        return Ok(String::new());
    }
    let tunnel = string(get(node, "tunnel_id"))?;
    let r = cf_call(cfg, "GET", &format!("/accounts/{}/cfd_tunnel/{tunnel}/token", cfg.account), None).await?;
    let token = if r.ok() { r.result().cloned() } else { None };
    Ok(match token {
        Some(Value::String(t)) if t.len() > 20 && t.len() < 4096 => t,
        _ => String::new(),
    })
}

/// `hncfRemove($node)`.
pub async fn cf_remove(cfg: &Cfg, node: &Value) -> R<()> {
    if !cfg.ready() {
        return Ok(());
    }
    if truthy(get(node, "dns_id")) {
        let dns = string(get(node, "dns_id"))?;
        cf_call(cfg, "DELETE", &format!("/zones/{}/dns_records/{dns}", cfg.zone), None).await?;
    }
    if truthy(get(node, "tunnel_id")) {
        let tunnel = string(get(node, "tunnel_id"))?;
        cf_call(cfg, "DELETE", &format!("/accounts/{}/cfd_tunnel/{tunnel}/connections", cfg.account), None).await?;
        cf_call(cfg, "DELETE", &format!("/accounts/{}/cfd_tunnel/{tunnel}", cfg.account), None).await?;
    }
    Ok(())
}

/// `hncfEntryUrl($node, $uid)`.
pub fn cf_entry_url(cfg: &Cfg, node: &Value, uid: &str) -> R<String> {
    if !truthy(get(node, "access_key")) {
        return Ok(String::new());
    }
    let n = int(get(node, "number"))?;
    let payload = json!({"n": n, "exp": now() + 120, "u": &sha256_hex(uid.as_bytes())[..16], "r": random_hex(8)});
    let payload = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(phpjson::encode(&payload, phpjson::DEFAULT));
    let key_hex = string(get(node, "access_key"))?;
    let key: Vec<u8> = (0..key_hex.len() / 2).filter_map(|i| u8::from_str_radix(key_hex.get(i * 2..i * 2 + 2)?, 16).ok()).collect();
    let mut mac = Hmac::<Sha256>::new_from_slice(&key).expect("any key length");
    mac.update(payload.as_bytes());
    let sig = hex(&mac.finalize().into_bytes());
    Ok(format!("https://{}/__hashcod/enter?t={payload}.{sig}", cfg.hostname(node)?))
}

// ---------------------------------------------------------------------------------------------------------------------
// The library

pub struct Nodes<'a> {
    pub store: Store,
    pub cfg: &'a Cfg,
}

/// `hnodesMonth()`.
pub fn month(t: i64) -> String {
    chrono::DateTime::from_timestamp(t, 0).map(|d| d.format("%Y%m").to_string()).unwrap_or_default()
}

/// `hnodesNextMonth()`.
pub fn next_month(t: i64) -> i64 {
    use chrono::Datelike;
    let d = chrono::DateTime::from_timestamp(t, 0).unwrap_or_default();
    let (y, m) = if d.month() == 12 { (d.year() + 1, 1) } else { (d.year(), d.month() + 1) };
    chrono::NaiveDate::from_ymd_opt(y, m, 1).and_then(|n| n.and_hms_opt(0, 0, 0)).map(|n| n.and_utc().timestamp()).unwrap_or(0)
}

/// `hnodesValidId($id)`.
pub fn valid_id(id: &str) -> bool {
    id.len() == 11 && id.starts_with('n') && id[1..].bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
}

/// `hnodesCodeKey($code)`.
pub fn code_key(code: &str) -> String {
    format!("pair:{}", sha256_hex(format!("hnodes-pair|{code}").as_bytes()))
}

/// `hnodesNormalizeCode($raw)`.
pub fn normalize_code(raw: &str) -> String {
    let c: String = raw.chars().filter(|c| c.is_ascii_alphanumeric()).collect::<String>().to_ascii_uppercase();
    let c = c.strip_prefix("HCN").map(str::to_string).unwrap_or(c);
    if c.len() == 8 && c.bytes().all(|b| ALPHABET.contains(&b)) {
        format!("HCN-{}-{}", &c[..4], &c[4..])
    } else {
        String::new()
    }
}

/// `hnodesCleanName($name)`.
pub fn clean_name(name: &str) -> String {
    let cleaned: String = name.chars().filter(|c| !((*c as u32) < 0x20 || *c == '\x7f' || *c == '<' || *c == '>')).collect();
    let t = trim(&cleaned);
    mb_substr(if t.is_empty() { "Mi equipo" } else { t }, 60)
}

fn number_of(v: &Value) -> i64 {
    int(get(v, "number")).unwrap_or(0)
}

impl<'a> Nodes<'a> {
    pub fn new(app: &Path, cfg: &'a Cfg) -> Nodes<'a> {
        Nodes { store: Store::open(app), cfg }
    }

    /// `hnodesAll()`: every server, newest first.
    pub fn all(&self) -> R<Vec<Value>> {
        let mut out = Vec::new();
        for key in self.store.keys("node:") {
            if let Some(n) = self.store.get(&key)? {
                if truthy(Some(&n)) {
                    out.push(n);
                }
            }
        }
        out.sort_by_key(|n| std::cmp::Reverse(number_of(n)));
        Ok(out)
    }

    /// `hnodesForOwner($uid)`.
    pub fn for_owner(&self, uid: &str) -> R<Vec<Value>> {
        let mut out = Vec::new();
        for n in self.all()? {
            if string(get(&n, "owner_uid"))? == uid {
                out.push(n);
            }
        }
        Ok(out)
    }

    /// `hnodesProUntil($uid, $stored)` without an admin credential (callers hand the request to PHP when there is one):
    /// `accountProEnds` finds no grant, so the stored value.
    pub fn pro_until(&self, stored: i64) -> i64 {
        stored.max(0)
    }

    /// `hnodesPlanFor($node)`.
    pub fn plan_for(&self, node: &Value) -> R<Value> {
        let pro = self.pro_until(int(get(node, "owner_pro_until"))?) > now();
        let mut plan = self.cfg.plan_config(pro);
        let mut mine = self.for_owner(&string(get(node, "owner_uid"))?)?;
        mine.sort_by_key(number_of);
        let id = get(node, "id");
        let rank = mine.iter().position(|m| id.is_some() && get(m, "id") == id);
        let servers = plan["servers"].as_i64().unwrap_or(0);
        let public = plan["public"].as_bool().unwrap_or(false);
        let vis = get(node, "visibility").cloned().unwrap_or(json!("private"));
        plan["overPlan"] = json!(rank.is_some_and(|r| r as i64 >= servers));
        plan["effectiveVisibility"] = json!(if vis == json!("public") && public { "public" } else { "private" });
        Ok(plan)
    }

    /// `hnodesRecordOwnerPro($uid, $sessionProUntil)`.
    pub fn record_owner_pro(&self, uid: &str, session_pro: i64) -> R<i64> {
        let mine = self.for_owner(uid)?;
        let mut best = session_pro;
        for n in &mine {
            best = best.max(int(get(n, "owner_pro_until"))?);
        }
        let until = self.pro_until(best);
        for n in &mine {
            if int(get(n, "owner_pro_until"))? >= until {
                continue;
            }
            let key = format!("node:{}", string(get(n, "id"))?);
            self.store.update(&key, |x| {
                let Some(mut x) = x.filter(|x| truthy(Some(x))) else { return Ok(None) };
                let cur = int(get(&x, "owner_pro_until"))?;
                set(&mut x, "owner_pro_until", json!(cur.max(until)));
                Ok(Some(x))
            })?;
        }
        Ok(until)
    }

    /// `hnodesQuotaBytes($node)`.
    pub fn quota_bytes(&self, node: &Value) -> R<i64> {
        let gb = int(get(node, "quota_gb"))?;
        let gb = if gb > 0 { gb } else { self.plan_for(node)?["gb"].as_i64().unwrap_or(0) };
        Ok(gb.saturating_mul(1_000_000_000))
    }

    /// `hnodesUsageBytes($id)`.
    pub fn usage_bytes(&self, id: &str) -> R<i64> {
        let u = self.store.get(&format!("usage:{id}:{}", month(now())))?;
        int(u.as_ref().and_then(|u| get(u, "bytes")))
    }

    /// `hnodesOverQuota($node)`.
    pub fn over_quota(&self, node: &Value) -> R<bool> {
        Ok(self.usage_bytes(&string(get(node, "id"))?)? >= self.quota_bytes(node)?)
    }

    /// `hnodesAddUsage($id, $bytes)`.
    pub fn add_usage(&self, id: &str, bytes: i64) -> R<()> {
        if bytes <= 0 {
            return Ok(());
        }
        let bytes = bytes.min(MAX_BEAT_BYTES);
        self.store.update(&format!("usage:{id}:{}", month(now())), |u| {
            let cur = int(u.as_ref().and_then(|u| get(u, "bytes")))?;
            Ok(Some(json!({"bytes": cur.saturating_add(bytes), "updated_at": now()})))
        })?;
        Ok(())
    }

    /// `hnodesView($node)` (the account's view).
    pub fn view(&self, node: &Value) -> R<Value> {
        let id = string(get(node, "id"))?;
        let seen = self.store.get(&format!("seen:{id}"))?.unwrap_or(json!([]));
        let at = int(get(&seen, "at"))?;
        let status = get(node, "status").cloned().unwrap_or(Value::Null);
        let pick = |k: &str| -> R<String> {
            let s = get(&seen, k);
            if truthy(s) { string(s) } else { string(get(node, k)) }
        };
        let plan = self.plan_for(node)?;
        let ready = self.cfg.ready();
        let usage_bytes = self.usage_bytes(&id)?;
        let limit = self.quota_bytes(node)?;
        Ok(json!({
            "id": get(node, "id").cloned().unwrap_or(Value::Null),
            "number": int(get(node, "number"))?,
            "name": get(node, "name").cloned().unwrap_or(Value::Null),
            "status": status,
            "online": status == json!("active") && at > now() - ONLINE_SECONDS,
            "lastSeen": if at != 0 { json!(at) } else { Value::Null },
            "createdAt": int(get(node, "created_at"))?,
            "os": pick("os")?,
            "agent": pick("agent")?,
            "port": int(get(node, "port"))?,
            "visibility": get(node, "visibility").cloned().unwrap_or(json!("private")),
            "plan": {"pro": plan["pro"], "overPlan": plan["overPlan"], "effectiveVisibility": plan["effectiveVisibility"], "servers": plan["servers"], "gb": plan["gb"], "public": plan["public"]},
            "address": if ready { json!(format!("https://{}", self.cfg.hostname(node)?)) } else { Value::Null },
            "publishing": ready,
            "tunnel": string(get(&seen, "tunnel"))?,
            "appUp": match get(&seen, "appUp") { Some(v) => json!(truthy(Some(v))), None => Value::Null },
            "tunnelReady": truthy(get(node, "tunnel_id")) && !truthy(get(node, "tunnel_error")),
            "suspendedReason": if status == json!("suspended") { json!(string(get(node, "suspended_reason"))?) } else { json!("") },
            "usage": {"bytes": usage_bytes, "limit": limit, "over": usage_bytes >= limit, "resetsAt": next_month(now()), "customGb": int(get(node, "quota_gb"))?},
        }))
    }

    /// `hnodesSyncTunnel($id)`.
    pub async fn sync_tunnel(&self, id: &str) -> R<Option<Value>> {
        let key = format!("node:{id}");
        let Some(mut node) = self.store.get(&key)? else { return Ok(None) };
        if !truthy(Some(&node)) || !self.cfg.ready() {
            return Ok(Some(node));
        }
        let over = self.over_quota(&node)? || self.plan_for(&node)?["overPlan"].as_bool().unwrap_or(false);
        set(&mut node, "_over_quota", json!(over));
        let mut synced = cf_sync(self.cfg, node.clone()).await?;
        unset(&mut node, "_over_quota");
        unset(&mut synced, "_over_quota");
        const FIELDS: [&str; 5] = ["tunnel_id", "dns_id", "tunnel_config", "access_key", "tunnel_error"];
        if !FIELDS.iter().any(|f| get(&synced, f) != get(&node, f)) {
            return Ok(Some(node));
        }
        self.store.update(&key, |n| {
            let Some(mut n) = n.filter(|n| truthy(Some(n))) else { return Ok(None) };
            for f in FIELDS {
                match synced.get(f) {
                    Some(v) => set(&mut n, f, v.clone()),
                    None => unset(&mut n, f),
                }
            }
            Ok(Some(n))
        })
    }

    /// `hnodesPlanLimitError($plan)`.
    pub fn plan_limit_error(&self, plan: &Value) -> Value {
        let n = plan["servers"].as_i64().unwrap_or(0);
        if plan["pro"].as_bool().unwrap_or(false) {
            json!({"ok": false, "status": 409, "code": "plan_limit", "error": format!("Tu plan Premium+ permite {n} servidores. Elimina uno para conectar otro.")})
        } else {
            let pro = self.cfg.plan_config(true)["servers"].as_i64().unwrap_or(0);
            json!({"ok": false, "status": 409, "code": "plan_limit", "error": format!("El plan Gratis permite {n} servidor{}. Pásate a Premium+ para tener hasta {pro}.", if n == 1 { "" } else { "es" })})
        }
    }

    /// `hnodesPairStart($uid, $email, $proUntil)`.
    pub fn pair_start(&self, uid: &str, email: &str, pro_until: i64) -> R<Value> {
        let plan = self.cfg.plan_config(pro_until > now());
        if self.for_owner(uid)?.len() as i64 >= plan["servers"].as_i64().unwrap_or(0) {
            return Ok(self.plan_limit_error(&plan));
        }
        let code = format!("HCN-{}-{}", draw(4), draw(4));
        self.store.put(&code_key(&code), &json!({"uid": uid, "email": email.to_ascii_lowercase(), "at": now(), "pro_until": pro_until}), PAIR_TTL)?;
        Ok(json!({"ok": true, "status": 200, "code": code, "expiresAt": now() + PAIR_TTL}))
    }

    /// `hnodesOwnerAction($uid, $id, $action, $in)`.
    pub async fn owner_action(&self, uid: &str, id: &str, action: &str, input: &Value) -> R<Value> {
        if !valid_id(id) {
            return Ok(json!({"ok": false, "status": 400, "error": "Servidor no válido."}));
        }
        let mut error = "";
        let mut before: Option<Value> = None;
        let result = self.store.update(&format!("node:{id}"), |n| {
            let mine = match &n {
                Some(x) if truthy(Some(x)) => string(get(x, "owner_uid"))? == uid,
                _ => false,
            };
            if !mine {
                // A missing record stays missing; another owner's record is written back as it came.
                error = "not_found";
                return Ok(n);
            }
            let Some(mut n) = n else { return Ok(None) };
            before = Some(n.clone());
            if action == "delete" {
                return Ok(None);
            }
            if get(&n, "status") == Some(&json!("suspended")) && (action == "pause" || action == "resume") {
                error = "suspended";
                return Ok(Some(n));
            }
            match action {
                "pause" => set(&mut n, "status", json!("paused")),
                "resume" => set(&mut n, "status", json!("active")),
                "rename" => {
                    let name = clean_name(&string(get(input, "name"))?);
                    set(&mut n, "name", json!(name));
                }
                "settings" => {
                    let port = get(input, "port").or(get(&n, "port")).cloned().unwrap_or(Value::Null);
                    let Some(port) = port.as_i64().filter(|p| port.is_i64() && (0..=65535).contains(p)) else {
                        error = "port";
                        return Ok(Some(n));
                    };
                    let vis = get(input, "visibility").or(get(&n, "visibility")).cloned().unwrap_or(Value::Null);
                    if vis != json!("private") && vis != json!("public") {
                        error = "visibility";
                        return Ok(Some(n));
                    }
                    if vis == json!("public") && get(&n, "visibility") != Some(&json!("public")) && !self.plan_for(&n)?["public"].as_bool().unwrap_or(false) {
                        error = "plan_public";
                        return Ok(Some(n));
                    }
                    set(&mut n, "port", json!(port));
                    set(&mut n, "visibility", vis);
                }
                _ => {
                    error = "action";
                    return Ok(Some(n));
                }
            }
            set(&mut n, "updated_at", json!(now()));
            Ok(Some(n))
        });
        let result = result?;
        if !error.is_empty() {
            let (status, msg) = match error {
                "not_found" => (404, "Ese servidor no existe en tu cuenta."),
                "suspended" => (409, "El administrador suspendió este servidor."),
                "port" => (400, "El puerto debe ser un número entre 1 y 65535 (0 = sin elegir)."),
                "visibility" => (400, "Visibilidad no válida."),
                "action" => (400, "Acción no válida."),
                _ => (409, "Publicar para cualquiera es de Premium+. Con el plan Gratis tu servidor es privado (solo tú)."),
            };
            let mut out = json!({"ok": false, "status": status, "error": msg});
            if error.starts_with("plan_") {
                out["code"] = json!(error);
            }
            return Ok(out);
        }
        if action == "delete" {
            self.store.del(&format!("seen:{id}"));
            if let Some(b) = &before {
                cf_remove(self.cfg, b).await?;
            }
            return Ok(json!({"ok": true, "status": 200, "deleted": true}));
        }
        let node = match self.sync_tunnel(id).await? {
            Some(n) => n,
            None => result.unwrap_or(Value::Null),
        };
        Ok(json!({"ok": true, "status": 200, "server": self.view(&node)?}))
    }

    /// `hnodesOpenLink($uid, $id)`.
    pub async fn open_link(&self, uid: &str, id: &str) -> R<Value> {
        let node = if valid_id(id) { self.store.get(&format!("node:{id}"))? } else { None };
        let node = match node {
            Some(n) if truthy(Some(&n)) && string(get(&n, "owner_uid"))? == uid => n,
            _ => return Ok(json!({"ok": false, "status": 404, "error": "Ese servidor no existe en tu cuenta."})),
        };
        if !self.cfg.ready() {
            return Ok(json!({"ok": false, "status": 409, "error": "La publicación https aún no está activa en la plataforma."}));
        }
        if get(&node, "status") != Some(&json!("active")) {
            let msg = if get(&node, "status") == Some(&json!("suspended")) { "El administrador suspendió este servidor." } else { "Reanuda el servidor para abrirlo." };
            return Ok(json!({"ok": false, "status": 409, "error": msg}));
        }
        let node = self.sync_tunnel(id).await?.unwrap_or(node);
        let plan = self.plan_for(&node)?;
        if plan["overPlan"].as_bool().unwrap_or(false) {
            return Ok(json!({"ok": false, "status": 409, "code": "plan_limit", "error": "Este servidor está fuera de tu plan: pásate a Premium+ o elimina otro servidor."}));
        }
        let url = if plan["effectiveVisibility"] == json!("public") { format!("https://{}/", self.cfg.hostname(&node)?) } else { cf_entry_url(self.cfg, &node, uid)? };
        Ok(if url.is_empty() {
            json!({"ok": false, "status": 503, "error": "El servidor aún se está preparando. Intenta en unos segundos."})
        } else {
            json!({"ok": true, "status": 200, "url": url})
        })
    }

    /// Whether a valid pairing record stands behind a code, without consuming it.
    pub fn pair_exists(&self, code: &str) -> R<bool> {
        Ok(match self.store.get(&code_key(code))? {
            Some(p) => truthy(Some(&p)) && int(get(&p, "at"))? >= now() - PAIR_TTL,
            None => false,
        })
    }

    /// `hnodesClaim($in)`.
    pub async fn claim(&self, input: &Value) -> R<Value> {
        let code = normalize_code(&string(get(input, "code"))?);
        if code.is_empty() {
            return Ok(json!({"ok": false, "status": 400, "error": "Código de vinculación no válido."}));
        }
        let mut pair = None;
        self.store.update(&code_key(&code), |p| {
            pair = p;
            Ok(None)
        })?;
        let pair = match pair {
            Some(p) if truthy(Some(&p)) && int(get(&p, "at"))? >= now() - PAIR_TTL => p,
            _ => return Ok(json!({"ok": false, "status": 404, "error": "El código no existe o caducó. Genera otro en «Mis servidores»."})),
        };
        let owner = string(get(&pair, "uid"))?;
        let pro_until = self.pro_until(int(get(&pair, "pro_until"))?);
        let plan = self.cfg.plan_config(pro_until > now());
        if self.for_owner(&owner)?.len() as i64 >= plan["servers"].as_i64().unwrap_or(0) {
            return Ok(self.plan_limit_error(&plan));
        }
        let counter = self.store.update("counter", |c| Ok(Some(json!({"n": int(c.as_ref().and_then(|c| get(c, "n")))? + 1}))))?;
        let number = int(counter.as_ref().and_then(|c| get(c, "n")))?;
        let id = loop {
            let id = format!("n{}", draw(10).to_ascii_lowercase());
            if !self.store.get(&format!("node:{id}"))?.is_some_and(|n| truthy(Some(&n))) {
                break id;
            }
        };
        let secret = random_hex(32);
        let port = get(input, "port").cloned().unwrap_or(json!(0));
        let port = port.as_i64().filter(|p| port.is_i64() && (0..=65535).contains(p)).unwrap_or(0);
        let t = now();
        let node = json!({
            "id": id, "number": number, "owner_uid": get(&pair, "uid").cloned().unwrap_or(Value::Null), "owner_email": get(&pair, "email").cloned().unwrap_or(Value::Null),
            "name": clean_name(&string(get(input, "name"))?), "os": mb_substr(&string(get(input, "os"))?, 60), "agent": mb_substr(&string(get(input, "agent"))?, 20),
            "port": port, "visibility": "private", "status": "active", "owner_pro_until": pro_until,
            "secret_hash": sha256_hex(secret.as_bytes()), "created_at": t, "updated_at": t,
        });
        self.store.put(&format!("node:{id}"), &node, 0)?;
        self.store.put(&format!("seen:{id}"), &json!({"at": now(), "os": node["os"], "agent": node["agent"]}), 0)?;
        self.sync_tunnel(&id).await?;
        Ok(json!({"ok": true, "status": 200, "id": id, "number": number, "token": format!("{id}.{secret}"), "name": node["name"], "heartbeatSeconds": HEARTBEAT_SECONDS}))
    }

    /// `hnodesAuth($header)`.
    pub fn auth(&self, header: &str) -> R<Option<Value>> {
        let h = trim(header);
        let Some(rest) = h.strip_prefix("Bearer ") else { return Ok(None) };
        let Some((id, secret)) = rest.split_once('.') else { return Ok(None) };
        if !valid_id(id) || secret.len() != 64 || !secret.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
            return Ok(None);
        }
        let Some(node) = self.store.get(&format!("node:{id}"))? else { return Ok(None) };
        if truthy(Some(&node)) && string(get(&node, "secret_hash"))? == sha256_hex(secret.as_bytes()) { Ok(Some(node)) } else { Ok(None) }
    }

    /// `hnodesHeartbeat($node, $in)`.
    pub async fn heartbeat(&self, node: Value, input: &Value) -> R<Value> {
        let id = string(get(&node, "id"))?;
        if let Some(b) = get(input, "bytes").filter(|b| b.is_i64()) {
            if get(&node, "status") != Some(&json!("suspended")) {
                self.add_usage(&id, b.as_i64().unwrap_or(0))?;
            }
        }
        let node = self.sync_tunnel(&id).await?.unwrap_or(node);
        let or_node = |k: &str| -> R<String> {
            let v = string(get(input, k))?;
            if !v.is_empty() && v != "0" { Ok(v) } else { string(get(&node, k)) }
        };
        let tunnel = get(input, "tunnel").and_then(Value::as_str).filter(|t| ["running", "starting", "stopped", "missing", "error"].contains(t)).unwrap_or("");
        let seen = json!({
            "at": now(), "os": mb_substr(&or_node("os")?, 60), "agent": mb_substr(&or_node("agent")?, 20),
            "uptime": get(input, "uptime").filter(|u| u.is_i64()).and_then(Value::as_i64).map(|u| u.max(0)).unwrap_or(0),
            "tunnel": tunnel,
            "appUp": get(input, "appUp").filter(|v| v.is_boolean()).cloned().unwrap_or(Value::Null),
        });
        let status = get(&node, "status").cloned().unwrap_or(Value::Null);
        if status != json!("suspended") {
            self.store.put(&format!("seen:{id}"), &seen, 0)?;
        }
        let visibility = self.plan_for(&node)?["effectiveVisibility"].clone();
        let message = if status == json!("suspended") {
            "El administrador suspendió este servidor."
        } else if status == json!("paused") {
            "Pausado desde tu cuenta."
        } else if self.over_quota(&node)? {
            "Llegaste al límite de tráfico de este mes."
        } else if self.plan_for(&node)?["overPlan"].as_bool().unwrap_or(false) {
            "Este servidor está fuera de tu plan: pásate a Premium+ o elimina otro servidor."
        } else {
            ""
        };
        let publish = self.publish_plan(&node, input).await?;
        Ok(json!({
            "ok": true, "status": 200, "state": status, "number": int(get(&node, "number"))?, "name": get(&node, "name").cloned().unwrap_or(Value::Null),
            "port": int(get(&node, "port"))?, "visibility": visibility, "heartbeatSeconds": HEARTBEAT_SECONDS,
            "message": message, "publish": publish,
        }))
    }

    /// `hnodesPublishPlan($node, $in)`.
    async fn publish_plan(&self, node: &Value, input: &Value) -> R<Value> {
        if !self.cfg.ready() || !truthy(get(node, "tunnel_id")) || truthy(get(node, "tunnel_error")) {
            return Ok(json!({"enabled": false}));
        }
        let tier = self.plan_for(node)?;
        let port = int(get(node, "port"))?;
        let run = get(node, "status") == Some(&json!("active")) && port > 0 && !self.over_quota(node)? && !tier["overPlan"].as_bool().unwrap_or(false);
        let number = int(get(node, "number"))?;
        let mut plan = json!({"enabled": true, "run": run, "hostname": self.cfg.hostname(node)?, "visibility": tier["effectiveVisibility"], "port": port,
            "number": number, "reportUrl": format!("https://{}/denunciar?s={number}", self.cfg.domain())});
        let key_id = sha256_hex(string(get(node, "access_key"))?.as_bytes())[..12].to_string();
        if !truthy(get(input, "hasKey")) || get(input, "keyId") != Some(&json!(key_id)) {
            plan["accessKey"] = get(node, "access_key").cloned().unwrap_or(Value::Null);
            plan["keyId"] = json!(key_id);
        }
        if run && !truthy(get(input, "hasToken")) {
            plan["tunnelToken"] = json!(cf_connector_token(self.cfg, node).await?);
        }
        Ok(plan)
    }

    /// `hnodesFindByReference($ref)`.
    pub fn find_by_reference(&self, reference: &str) -> R<Option<Value>> {
        let r = trim(reference).to_ascii_lowercase();
        let Some(number) = reference_number(&r, self.cfg.domain()) else { return Ok(None) };
        for n in self.all()? {
            if int(get(&n, "number"))? == number {
                return Ok(Some(n));
            }
        }
        Ok(None)
    }

    /// `hnodesReport($in)` for a report about a server (`node`, found by the caller).
    pub fn report(&self, node: &Value, input: &Value) -> R<Value> {
        let reason = string(get(input, "reason"))?;
        if !REPORT_REASONS.contains(&reason.as_str()) {
            return Ok(json!({"ok": false, "status": 400, "error": "Elige el motivo de la denuncia."}));
        }
        let details = clean_details(&string(get(input, "details"))?);
        let len = details.chars().count();
        if !(10..=2000).contains(&len) {
            return Ok(json!({"ok": false, "status": 400, "error": "Cuéntanos qué pasa (entre 10 y 2000 caracteres)."}));
        }
        let contact = trim(&string(get(input, "contact"))?).to_ascii_lowercase();
        if !contact.is_empty() && (contact.len() > 254 || !super::filter_email::validate(&contact).ok_or(E::Php)?) {
            return Ok(json!({"ok": false, "status": 400, "error": "El correo de contacto no es válido (o déjalo vacío)."}));
        }
        let url = mb_substr(trim(&string(get(input, "url"))?), 500);
        let id = format!("r{}", draw(12).to_ascii_lowercase());
        let micros = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_micros() as i64).unwrap_or(0);
        let mut rec = Map::new();
        rec.insert("node_id".into(), get(node, "id").cloned().unwrap_or(Value::Null));
        rec.insert("number".into(), json!(int(get(node, "number"))?));
        for (k, v) in [("id", json!(id)), ("reason", json!(reason)), ("details", json!(details)), ("url", json!(url)), ("contact", json!(contact)), ("status", json!("open")), ("created_at", json!(now())), ("created_us", json!(micros))] {
            rec.insert(k.into(), v);
        }
        self.store.put(&format!("report:{id}"), &Value::Object(rec), 0)?;
        Ok(json!({"ok": true, "status": 200, "id": id}))
    }
}

/// `trim(preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', $details))`.
pub fn clean_details(s: &str) -> String {
    let cleaned: String = s.chars().filter(|c| !matches!(*c as u32, 0x00..=0x08 | 0x0B | 0x0C | 0x0E..=0x1F | 0x7F)).collect();
    trim(&cleaned).to_string()
}

/// The server number a report names: `s12.<domain>` (optionally with `http(s)://` and anything after `:/?#`) or `#12`
/// / `12` (`r` is trimmed and lower-cased).
pub fn reference_number(r: &str, domain: &str) -> Option<i64> {
    let digits = |s: &str| -> Option<(i64, usize)> {
        let n = s.bytes().take_while(u8::is_ascii_digit).count();
        (1..=7).contains(&n).then(|| (s[..n].parse().unwrap_or(0), n))
    };
    let rest = r.strip_prefix("https://").or_else(|| r.strip_prefix("http://")).unwrap_or(r);
    if let Some(after_s) = rest.strip_prefix('s') {
        if let Some((n, len)) = digits(after_s) {
            if let Some(t) = after_s[len..].strip_prefix('.').and_then(|t| t.strip_prefix(domain)) {
                if t.is_empty() || t.starts_with([':', '/', '?', '#']) {
                    return Some(n);
                }
            }
        }
    }
    let plain = r.strip_prefix('#').unwrap_or(r);
    match digits(plain) {
        Some((n, len)) if len == plain.len() => Some(n),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn helpers_like_php() {
        assert_eq!(normalize_code("hcn-23ab-cdef"), "HCN-23AB-CDEF");
        assert_eq!(normalize_code("HCN-1111-2222"), "");
        assert_eq!(normalize_code("23456789"), "HCN-2345-6789");
        assert_eq!(clean_name("  <b>Mi\u{1}PC</b> "), "bMiPC/b");
        assert_eq!(clean_name(""), "Mi equipo");
        assert_eq!(clean_name(&"ñ".repeat(70)).chars().count(), 60);
        assert!(valid_id("nabcdefgh12") && !valid_id("nABCDEFGH12") && !valid_id("n123"));
        assert_eq!(reference_number("s12.hashcodcodespace.dev", "hashcodcodespace.dev"), Some(12));
        assert_eq!(reference_number("https://s12.hashcodcodespace.dev/x", "hashcodcodespace.dev"), Some(12));
        assert_eq!(reference_number("s12.hashcodcodespace.devx", "hashcodcodespace.dev"), None);
        assert_eq!(reference_number("#7", "hashcodcodespace.dev"), Some(7));
        assert_eq!(reference_number("12345678", "hashcodcodespace.dev"), None);
        assert_eq!(month(1797600000), "202612");
        assert_eq!(next_month(1797600000), 1798761600);
        assert!(domain_ok("a.b") && !domain_ok("ab") && !domain_ok("a..b"));
        assert_eq!(clean_details("  a\u{7}b\nc  "), "ab\nc");
    }
}
