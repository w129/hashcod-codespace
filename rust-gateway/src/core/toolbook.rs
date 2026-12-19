//! The Toolbook's tooldock, moved from `toolbook-dock-lib.php` (docs/TOOLDOCK.md): the GitHub repositories and code
//! blocks each person keeps in their dock, one JSON file per owner under `data_storage/toolbook-dock/` (read-modify-write
//! under `flock`, as PHP does), the GitHub API call that fills a repository's card, and the owners' avatars served from
//! a local 7-day cache.
//!
//! The GitHub calls are PHP's curl calls: HTTPS only, no redirects, 4 s to connect and 6 s in all, at most 512 KiB read
//! (a longer answer is a failed call), the same request headers. What cannot be reproduced is reported to the caller as
//! `Fail::Php` before anything is written: the shared PostgreSQL store, a test CA (`HASHCOD_GITHUB_CA`), dock files PHP
//! did not write, and values whose PHP casts are not reproduced.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::Duration;

use http_body_util::{BodyExt, Full};
use hyper::body::Bytes;
use hyper::{Method, Request};
use hyper_rustls::HttpsConnector;
use hyper_util::client::legacy::connect::HttpConnector;
use hyper_util::client::legacy::Client;
use hyper_util::rt::TokioExecutor;
use serde_json::{json, Map, Value};

use super::gitdock::{mb_len, mb_substr, sha256_hex, trim};
use super::phpjson;
use super::state_files::{mkdir_0700, Locked};

pub const MAX_REPOS: usize = 24;
pub const MAX_CODE: usize = 24;
pub const CODE_BYTES: usize = 64 * 1024;
const TOTAL_BYTES: usize = 1536 * 1024;
const STALE: i64 = 6 * 3600;
const AVATAR_TTL: i64 = 7 * 86400;
pub const LANGS: [&str; 26] = [
    "typescript", "javascript", "tsx", "jsx", "python", "php", "go", "rust", "java", "kotlin", "swift", "c", "cpp", "csharp", "ruby", "html", "css", "json",
    "yaml", "toml", "sql", "bash", "powershell", "dockerfile", "markdown", "text",
];

/// `TbdError`.
#[derive(Debug, Clone, PartialEq)]
pub struct TbdError {
    pub code: String,
    pub msg: String,
    pub status: u16,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Fail {
    Tbd(TbdError),
    /// `RuntimeException('toolbook_storage')`: 503.
    Storage,
    Php,
}

pub type R<T> = Result<T, Fail>;

fn tbd<T>(code: &str, msg: impl Into<String>, status: u16) -> R<T> {
    Err(Fail::Tbd(TbdError { code: code.into(), msg: msg.into(), status }))
}

fn now() -> i64 {
    super::auth::now()
}

/* ================================================================ repositories ================================================================ */

fn ascii_ws(b: u8) -> bool {
    matches!(b, b' ' | b'\t' | b'\n' | b'\x0B' | b'\x0C' | b'\r')
}

/// The leading run of bytes outside `stop` (and ASCII whitespace), as `[^…\s]+` reads it.
fn run(s: &str, stop: &[u8]) -> usize {
    s.bytes().position(|b| ascii_ws(b) || stop.contains(&b)).unwrap_or(s.len())
}

fn strip_ci<'a>(s: &'a str, prefix: &str) -> Option<&'a str> {
    (s.len() >= prefix.len() && s.as_bytes()[..prefix.len()].eq_ignore_ascii_case(prefix.as_bytes())).then(|| &s[prefix.len()..])
}

/// `~^(?:https://)?(?:www\.)?github\.com/([^/\s?#]+)/([^/\s?#]+)(?:[/?#].*)?$~iD`
fn match_url(v: &str) -> Option<(&str, &str)> {
    let mut rest = v;
    if let Some(r) = strip_ci(rest, "https://") {
        rest = r;
    }
    if let Some(r) = strip_ci(rest, "www.") {
        rest = r;
    }
    let rest = strip_ci(rest, "github.com/")?;
    let n1 = run(rest, b"/?#");
    if n1 == 0 || rest.as_bytes().get(n1) != Some(&b'/') {
        return None;
    }
    let after = &rest[n1 + 1..];
    let n2 = run(after, b"/?#");
    if n2 == 0 {
        return None;
    }
    let tail = &after[n2..];
    if !tail.is_empty() && (!matches!(tail.as_bytes()[0], b'/' | b'?' | b'#') || tail.contains('\n')) {
        return None;
    }
    Some((&rest[..n1], &after[..n2]))
}

/// `~^([^/\s:]+)/([^/\s?#]+)$~D`
fn match_short(v: &str) -> Option<(&str, &str)> {
    let n1 = run(v, b"/:");
    if n1 == 0 || v.as_bytes().get(n1) != Some(&b'/') {
        return None;
    }
    let after = &v[n1 + 1..];
    let n2 = run(after, b"/?#");
    (n2 > 0 && n2 == after.len()).then(|| (&v[..n1], after))
}

/// `tbdParseRepo($value)`.
pub fn parse_repo(value: &str) -> Option<(String, String)> {
    let v = trim(value);
    if v.len() > 300 {
        return None;
    }
    let (owner, repo) = match_url(v).or_else(|| match_short(v))?;
    let repo = if repo.len() >= 4 && repo.as_bytes()[repo.len() - 4..].eq_ignore_ascii_case(b".git") { &repo[..repo.len() - 4] } else { repo };
    let ob = owner.as_bytes();
    let owner_ok = (1..=39).contains(&ob.len())
        && ob[0].is_ascii_alphanumeric()
        && ob.iter().enumerate().all(|(i, &c)| c.is_ascii_alphanumeric() || (c == b'-' && ob.get(i + 1).is_some_and(u8::is_ascii_alphanumeric)));
    if !owner_ok {
        return None;
    }
    let rb = repo.as_bytes();
    if !(1..=100).contains(&rb.len()) || !rb.iter().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'.' | b'-')) || repo == "." || repo == ".." {
        return None;
    }
    Some((owner.to_string(), repo.to_string()))
}

fn base_from(var: &str, default: &str) -> String {
    let v = std::env::var(var).unwrap_or_default();
    let v = if v.is_empty() { default.to_string() } else { v };
    let v = v.trim_end_matches('/').to_string();
    if v.starts_with("https://") { v } else { default.into() }
}

/// `tbdApiBase()`.
pub fn api_base() -> String {
    base_from("HASHCOD_GITHUB_API", "https://api.github.com")
}

/// `tbdAvatarBase()`.
pub fn avatar_base() -> String {
    base_from("HASHCOD_GITHUB_AVATARS", "https://avatars.githubusercontent.com")
}

/// `tbdToken()`.
fn token() -> String {
    for name in ["GITHUB_TOKEN", "GH_TOKEN"] {
        let v = std::env::var(name).unwrap_or_default();
        let v = trim(&v);
        if !v.is_empty() {
            return v.to_string();
        }
    }
    String::new()
}

/// `HASHCOD_GITHUB_CA` (tests of PHP's own suite only): curl would trust that CA, which this client does not load.
pub fn custom_ca() -> bool {
    std::env::var("HASHCOD_GITHUB_CA").is_ok_and(|v| !v.is_empty() && Path::new(&v).is_file())
}

type HttpsClient = Client<HttpsConnector<HttpConnector>, Full<Bytes>>;

fn client() -> &'static HttpsClient {
    static CLIENT: OnceLock<HttpsClient> = OnceLock::new();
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

/// `tbdHttpGet($url, $headers, $maxBytes)`: `(status, body)`, or `None` where PHP gets null (no connection, timeout,
/// an answer longer than `max`).
pub async fn http_get(url: &str, headers: &[(&str, String)], max: usize) -> Option<(u16, Vec<u8>)> {
    let mut req = Request::builder().method(Method::GET).uri(url);
    for (n, v) in headers {
        req = req.header(*n, v.as_str());
    }
    let req = req.body(Full::new(Bytes::new())).ok()?;
    let call = async {
        let resp = client().request(req).await.ok()?;
        let status = resp.status().as_u16();
        let mut body = resp.into_body();
        let mut out = Vec::new();
        while let Some(frame) = body.frame().await {
            let frame = frame.ok()?;
            if let Some(data) = frame.data_ref() {
                out.extend_from_slice(data);
                if out.len() > max {
                    return None;
                }
            }
        }
        Some((status, out))
    };
    tokio::time::timeout(Duration::from_secs(6), call).await.ok().flatten()
}

/// What `tbdFetchRepo` returned.
#[derive(Debug, Clone, PartialEq)]
pub enum Fetched {
    Meta(Value),
    Error(&'static str),
    /// GitHub's JSON is one serde_json cannot read as PHP would (never in practice).
    Php,
}

/// `tbdFetchRepo($owner, $repo)`.
pub async fn fetch_repo(owner: &str, repo: &str) -> Fetched {
    fetch_repo_from(&api_base(), owner, repo).await
}

pub async fn fetch_repo_from(base: &str, owner: &str, repo: &str) -> Fetched {
    let mut headers = vec![("Accept", "application/vnd.github+json".to_string()), ("X-GitHub-Api-Version", "2022-11-28".into()), ("User-Agent", "hashcod-codespace-tooldock".into())];
    let t = token();
    if !t.is_empty() {
        headers.push(("Authorization", format!("Bearer {t}")));
    }
    let url = format!("{base}/repos/{}/{}", super::gates::rawurlencode(owner), super::gates::rawurlencode(repo));
    let Some((status, body)) = http_get(&url, &headers, 512 * 1024).await else { return Fetched::Error("github_unreachable") };
    match status {
        404 | 451 => return Fetched::Error("not_found"),
        403 | 429 => return Fetched::Error("rate_limited"),
        200 => {}
        _ => return Fetched::Error("github_error"),
    }
    let d = match phpjson::decode(&body) {
        Ok(d) => d,
        Err(_) => return Fetched::Php,
    };
    let Some(d) = d.filter(phpjson::is_array) else { return Fetched::Error("github_error") };
    if !matches!(d.get("full_name"), Some(Value::String(_))) {
        return Fetched::Error("github_error");
    }
    let private = d.get("private").filter(|v| !v.is_null());
    let visibility = d.get("visibility").filter(|v| !v.is_null());
    if private != Some(&Value::Bool(false)) || visibility.is_some_and(|v| v != &Value::from("public")) {
        return Fetched::Error("not_found");
    }
    Fetched::Meta(meta(&d))
}

/// `tbdMeta($d)`.
pub fn meta(d: &Value) -> Value {
    let text = |v: Option<&Value>, n: usize| match v {
        Some(Value::String(s)) => mb_substr(s, n),
        _ => String::new(),
    };
    let count = |v: Option<&Value>| match v.and_then(Value::as_i64) {
        Some(i) if i >= 0 && v.is_some_and(Value::is_i64) => i,
        _ => 0,
    };
    let date = |v: Option<&Value>| match v {
        Some(Value::String(s)) if is_github_date(s) => Value::from(s.as_str()),
        _ => Value::Null,
    };
    let empty = Value::Null;
    let owner = d.get("owner").filter(|o| phpjson::is_array(o)).unwrap_or(&empty);
    let license = d.get("license").filter(|o| phpjson::is_array(o)).unwrap_or(&empty);
    let g = |o: &Value, k: &str| phpjson::get(o, k).cloned();
    let homepage = text(phpjson::get(d, "homepage").or(Some(&Value::from(""))), 300);
    let spdx = phpjson::get(license, "spdx_id");
    let lic = if spdx == Some(&Value::from("NOASSERTION")) { phpjson::get(license, "name") } else { spdx };
    let topics: Vec<String> = match d.get("topics") {
        Some(t) if phpjson::is_array(t) => phpjson::values(t).into_iter().map(|t| text(Some(t), 40)).filter(|t| !t.is_empty() && t != "0").take(8).collect(),
        _ => Vec::new(),
    };
    json!({
        "fullName": text(d.get("full_name"), 140), "name": text(phpjson::get(d, "name"), 100), "owner": text(g(owner, "login").as_ref(), 39),
        "ownerId": count(g(owner, "id").as_ref()), "ownerType": if g(owner, "type") == Some(Value::from("Organization")) { "Organization" } else { "User" },
        "description": text(phpjson::get(d, "description"), 400), "homepage": if homepage_ok(&homepage) { homepage } else { String::new() },
        "language": text(phpjson::get(d, "language"), 40), "stars": count(d.get("stargazers_count")), "forks": count(d.get("forks_count")),
        "watchers": count(d.get("subscribers_count")), "issues": count(d.get("open_issues_count")),
        "license": text(lic.or(Some(&Value::from(""))), 60),
        "topics": topics,
        "defaultBranch": text(phpjson::get(d, "default_branch"), 100), "archived": d.get("archived") == Some(&Value::Bool(true)), "fork": d.get("fork") == Some(&Value::Bool(true)),
        "createdAt": date(d.get("created_at")), "pushedAt": date(d.get("pushed_at")), "updatedAt": date(d.get("updated_at")),
        "fetchedAt": now(),
    })
}

/// `/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/D`
fn is_github_date(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 20
        && b.iter().enumerate().all(|(i, &c)| match i {
            4 | 7 => c == b'-',
            10 => c == b'T',
            13 | 16 => c == b':',
            19 => c == b'Z',
            _ => c.is_ascii_digit(),
        })
}

/// `preg_match('~^https://[^\s]+$~', $homepage)` (no `D`: `$` also matches before a final newline).
fn homepage_ok(h: &str) -> bool {
    let body = h.strip_suffix('\n').unwrap_or(h);
    match body.strip_prefix("https://") {
        Some(rest) => !rest.is_empty() && !rest.bytes().any(ascii_ws),
        None => false,
    }
}

/* ================================================================ store ================================================================ */

/// `tbdFile($owner)` (creates the directory, as PHP does).
pub fn file(app: &Path, owner: &str) -> PathBuf {
    let dir = app.join("data_storage/toolbook-dock");
    mkdir_0700(&dir);
    file_path(app, owner)
}

/// The dock's path, without creating anything (for checks made before PHP's code would run).
fn file_path(app: &Path, owner: &str) -> PathBuf {
    app.join("data_storage/toolbook-dock").join(format!("{}.json", sha256_hex(owner.as_bytes())))
}

fn default_dock() -> Map<String, Value> {
    let mut m = Map::new();
    m.insert("items".into(), Value::Array(Vec::new()));
    m.insert("v".into(), Value::from(0));
    m
}

fn item_ok(item: &Value) -> bool {
    let Value::Object(m) = item else { return false };
    if !m.get("id").is_some_and(Value::is_string) || !m.get("type").is_some_and(Value::is_string) {
        return false;
    }
    if let Some(repo) = m.get("repo") {
        let Value::Object(r) = repo else { return false };
        if !r.get("fullName").is_some_and(Value::is_string) || r.get("ownerId").is_some_and(|v| !v.is_i64()) || r.get("fetchedAt").is_some_and(|v| !v.is_i64()) {
            return false;
        }
    } else if m.get("type").and_then(Value::as_str) == Some("repo") {
        return false;
    }
    ["title", "lang", "code"].iter().all(|k| m.get(*k).is_none_or(Value::is_string))
}

/// `tbdDecode($raw)`, for docks PHP's code reads without warnings or casts not reproduced here.
pub fn decode(raw: Option<&[u8]>) -> R<Map<String, Value>> {
    let Some(raw) = raw.filter(|r| !r.is_empty()) else { return Ok(default_dock()) };
    let d = phpjson::decode(raw).map_err(|_| Fail::Php)?;
    let Some(Value::Object(mut d)) = d else { return Ok(default_dock()) };
    match d.get("items") {
        Some(Value::Array(items)) => {
            if !items.iter().all(item_ok) {
                return Err(Fail::Php);
            }
        }
        Some(Value::Object(m)) if m.is_empty() => {
            d.insert("items".into(), Value::Array(Vec::new()));
        }
        Some(Value::Object(_)) => return Err(Fail::Php),
        _ => return Ok(default_dock()),
    }
    if d.get("v").is_some_and(|v| !v.is_null() && !v.is_i64()) {
        return Err(Fail::Php);
    }
    Ok(d)
}

/// `tbdRead($owner)` (files only: the shared store is PHP's).
pub fn read(app: &Path, owner: &str) -> R<Map<String, Value>> {
    read_at(&file(app, owner))
}

/// `tbdRead($owner)` without creating the directory.
pub fn peek(app: &Path, owner: &str) -> R<Map<String, Value>> {
    read_at(&file_path(app, owner))
}

fn read_at(f: &Path) -> R<Map<String, Value>> {
    let raw = if f.is_file() { Some(std::fs::read(f).unwrap_or_default()) } else { None };
    decode(raw.as_deref())
}

pub fn items(d: &Map<String, Value>) -> &Vec<Value> {
    static EMPTY: Vec<Value> = Vec::new();
    d.get("items").and_then(Value::as_array).unwrap_or(&EMPTY)
}

fn items_mut(d: &mut Map<String, Value>) -> &mut Vec<Value> {
    if !d.get("items").is_some_and(Value::is_array) {
        d.insert("items".into(), Value::Array(Vec::new()));
    }
    d.get_mut("items").and_then(Value::as_array_mut).expect("items is a list")
}

fn version(d: &Map<String, Value>) -> i64 {
    d.get("v").and_then(Value::as_i64).unwrap_or(0)
}

/// `tbdUpdate($owner, $fn)`.
pub fn update<T>(app: &Path, owner: &str, f: impl FnOnce(Map<String, Value>) -> R<(Map<String, Value>, T)>) -> R<T> {
    let path = file(app, owner);
    let Some(mut h) = Locked::open(&path) else { return Err(Fail::Storage) };
    let cur = h.read_all();
    let dock = decode(Some(&cur))?;
    let v = version(&dock);
    let (mut next, result) = f(dock)?;
    next.insert("v".into(), Value::from(v + 1));
    let json = phpjson::encode(&Value::Object(next), phpjson::UNICODE_SLASHES);
    if json.len() > TOTAL_BYTES {
        return tbd("too_big", "Tu tooldock llegó a su tamaño máximo: quita algún bloque de código.", 413);
    }
    h.replace(&json);
    Ok(result)
}

fn random_id() -> String {
    let mut b = [0u8; 6];
    getrandom::getrandom(&mut b).expect("the OS random source is available");
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn count_type(d: &Map<String, Value>, kind: &str) -> usize {
    items(d).iter().filter(|i| i.get("type").and_then(Value::as_str) == Some(kind)).count()
}

/// `tbdFind($dock, $id)`.
fn find(d: &Map<String, Value>, id: &str) -> Option<usize> {
    items(d).iter().position(|i| i.get("id").and_then(Value::as_str).unwrap_or("") == id)
}

/// `tbdRepoError($code)`.
pub fn repo_error(code: &str) -> TbdError {
    let (code, msg, status) = match code {
        "not_found" => ("not_found", "No encontramos ese repositorio en GitHub, o es privado. Solo se agregan repositorios públicos.", 404),
        "rate_limited" => ("rate_limited", "GitHub está limitando las consultas. Intenta de nuevo en unos minutos.", 503),
        "github_unreachable" => ("github_unreachable", "No se pudo conectar con GitHub. Intenta de nuevo.", 502),
        _ => ("github_error", "GitHub no respondió bien. Intenta de nuevo.", 502),
    };
    TbdError { code: code.into(), msg: msg.into(), status }
}

/// `(string)$v` for an input value: `Err` for floats (`precision = 14`, not reproduced).
fn strval(v: Option<&Value>) -> R<String> {
    phpjson::strval(v).map_err(|_| Fail::Php)
}

/// `$in[$k] ?? $old[$k] ?? $default`.
fn coalesce<'a>(input: &'a Value, old: Option<&'a Value>, k: &str) -> Option<&'a Value> {
    phpjson::get(input, k).or_else(|| old.and_then(|o| phpjson::get(o, k)))
}

/// `tbdCleanCode($in, $old)`.
pub fn clean_code(input: &Value, old: Option<&Value>) -> R<Map<String, Value>> {
    let raw_title = strval(Some(coalesce(input, old, "title").unwrap_or(&Value::from(""))))?;
    let mut collapsed = String::new();
    let mut in_run = false;
    for c in raw_title.chars() {
        if c.is_whitespace() {
            if !in_run {
                collapsed.push(' ');
            }
            in_run = true;
        } else {
            collapsed.push(c);
            in_run = false;
        }
    }
    let title = trim(&collapsed).to_string();
    let lang = trim(&strval(Some(coalesce(input, old, "lang").unwrap_or(&Value::from("text"))))?).to_ascii_lowercase();
    let code = strval(Some(coalesce(input, old, "code").unwrap_or(&Value::from(""))))?;
    if title.is_empty() {
        return tbd("title_required", "Ponle un título al bloque.", 400);
    }
    if mb_len(&title) > 80 {
        return tbd("title_long", "El título puede tener hasta 80 caracteres.", 400);
    }
    if !LANGS.contains(&lang.as_str()) {
        return tbd("bad_lang", "Ese lenguaje no está en la lista.", 400);
    }
    if trim(&code).is_empty() {
        return tbd("code_required", "Escribe o pega el código.", 400);
    }
    if code.len() > CODE_BYTES {
        return tbd("code_long", "Cada bloque puede tener hasta 64 KB.", 413);
    }
    let mut m = Map::new();
    m.insert("title".into(), Value::from(title));
    m.insert("lang".into(), Value::from(lang));
    m.insert("code".into(), Value::from(code.replace("\r\n", "\n")));
    Ok(m)
}

fn full(kind: &str, max: usize) -> TbdError {
    let what = if kind == "repo" { "repositorios" } else { "bloques de código" };
    TbdError { code: "full".into(), msg: format!("Tu tooldock ya tiene {max} {what}: quita uno para agregar otro."), status: 409 }
}

fn duplicate() -> TbdError {
    TbdError { code: "duplicate".into(), msg: "Ese repositorio ya está en tu tooldock.".into(), status: 409 }
}

fn has_repo(d: &Map<String, Value>, full_name: &str) -> bool {
    items(d).iter().any(|i| {
        i.get("type").and_then(Value::as_str) == Some("repo") && i.get("repo").and_then(|r| r.get("fullName")).and_then(Value::as_str).unwrap_or("").eq_ignore_ascii_case(full_name)
    })
}

/// What an action needs before it runs, decided without side effects: `Err(Php)` where the request must go to PHP.
pub fn precheck(app: &Path, owner: &str, input: &Value) -> R<()> {
    let action = strval(phpjson::get(input, "action"))?;
    let dock = peek(app, owner)?;
    match action.as_str() {
        "add-repo" => {
            strval(phpjson::get(input, "url"))?;
            if custom_ca() {
                return Err(Fail::Php);
            }
        }
        "refresh" | "update-code" | "remove" => {
            let id = strval(phpjson::get(input, "id"))?;
            if action == "refresh" && custom_ca() {
                return Err(Fail::Php);
            }
            if action == "update-code" {
                let old = find(&dock, &id).map(|k| items(&dock)[k].clone());
                if let Err(Fail::Php) = clean_code(input, old.as_ref()) {
                    return Err(Fail::Php);
                }
            }
        }
        "add-code" => {
            if let Err(Fail::Php) = clean_code(input, None) {
                return Err(Fail::Php);
            }
        }
        "order" => {
            if let Some(ids) = phpjson::get(input, "ids").filter(|v| phpjson::is_array(v)) {
                for id in phpjson::values(ids) {
                    strval(Some(id))?;
                }
            }
        }
        _ => {}
    }
    Ok(())
}

/// `tbdAction($owner, $in)`.
pub async fn action(app: &Path, owner: &str, input: &Value) -> R<Map<String, Value>> {
    let action = strval(phpjson::get(input, "action"))?;
    let t = now();
    let mut out = Map::new();
    match action.as_str() {
        "add-repo" => {
            let Some((o, r)) = parse_repo(&strval(phpjson::get(input, "url"))?) else {
                return tbd("bad_url", "Pega el enlace de un repositorio de GitHub, por ejemplo https://github.com/vercel/next.js.", 400);
            };
            let dock = read(app, owner)?;
            if has_repo(&dock, &format!("{o}/{r}")) {
                return Err(Fail::Tbd(duplicate()));
            }
            if count_type(&dock, "repo") >= MAX_REPOS {
                return Err(Fail::Tbd(full("repo", MAX_REPOS)));
            }
            let meta = match fetch_repo(&o, &r).await {
                Fetched::Meta(m) => m,
                Fetched::Error(code) => return Err(Fail::Tbd(repo_error(code))),
                Fetched::Php => return Err(Fail::Php),
            };
            let id = random_id();
            let full_name = meta["fullName"].as_str().unwrap_or("").to_string();
            update(app, owner, |mut d| {
                if has_repo(&d, &full_name) {
                    return Err(Fail::Tbd(duplicate()));
                }
                if count_type(&d, "repo") >= MAX_REPOS {
                    return Err(Fail::Tbd(full("repo", MAX_REPOS)));
                }
                items_mut(&mut d).push(json!({"type": "repo", "id": id, "addedAt": t, "repo": meta}));
                Ok((d, ()))
            })?;
            out.insert("added".into(), Value::from(id));
        }
        "refresh" => {
            let id = strval(phpjson::get(input, "id"))?;
            let dock = read(app, owner)?;
            let Some(i) = find(&dock, &id).filter(|&i| items(&dock)[i].get("type").and_then(Value::as_str) == Some("repo")) else {
                return tbd("missing", "Ese repositorio ya no está en tu tooldock.", 404);
            };
            let old = items(&dock)[i]["repo"].clone();
            if t - old.get("fetchedAt").and_then(Value::as_i64).unwrap_or(0) < STALE && phpjson::empty(phpjson::get(input, "force")) {
                out.insert("fresh".into(), Value::Bool(true));
                return Ok(out);
            }
            let full_name = old["fullName"].as_str().unwrap_or("");
            let (o, r) = full_name.split_once('/').unwrap_or((full_name, ""));
            match fetch_repo(o, r).await {
                Fetched::Error("not_found") => {
                    update(app, owner, |mut d| {
                        if let Some(k) = find(&d, &id) {
                            if let Some(Value::Object(repo)) = items_mut(&mut d)[k].get_mut("repo") {
                                repo.insert("gone".into(), Value::Bool(true));
                            }
                        }
                        Ok((d, ()))
                    })?;
                    out.insert("gone".into(), Value::Bool(true));
                }
                Fetched::Error(code) => {
                    out.insert("fresh".into(), Value::Bool(false));
                    out.insert("error".into(), Value::from(repo_error(code).msg));
                }
                Fetched::Php => return Err(Fail::Php),
                Fetched::Meta(meta) => {
                    update(app, owner, |mut d| {
                        if let Some(k) = find(&d, &id) {
                            if let Value::Object(item) = &mut items_mut(&mut d)[k] {
                                item.insert("repo".into(), meta);
                            }
                        }
                        Ok((d, ()))
                    })?;
                    out.insert("fresh".into(), Value::Bool(true));
                }
            }
        }
        "add-code" => {
            let code = clean_code(input, None)?;
            let id = random_id();
            update(app, owner, |mut d| {
                if count_type(&d, "code") >= MAX_CODE {
                    return Err(Fail::Tbd(full("code", MAX_CODE)));
                }
                let mut item = Map::new();
                item.insert("type".into(), Value::from("code"));
                item.insert("id".into(), Value::from(id.clone()));
                item.insert("addedAt".into(), Value::from(t));
                item.insert("updatedAt".into(), Value::from(t));
                for (k, v) in code {
                    item.entry(k).or_insert(v);
                }
                items_mut(&mut d).push(Value::Object(item));
                Ok((d, ()))
            })?;
            out.insert("added".into(), Value::from(id));
        }
        "update-code" => {
            let id = strval(phpjson::get(input, "id"))?;
            update(app, owner, |mut d| {
                let Some(k) = find(&d, &id).filter(|&k| items(&d)[k].get("type").and_then(Value::as_str) == Some("code")) else {
                    return tbd("missing", "Ese bloque ya no está en tu tooldock.", 404);
                };
                let old = items(&d)[k].clone();
                let clean = clean_code(input, Some(&old))?;
                if let Value::Object(item) = &mut items_mut(&mut d)[k] {
                    for (key, v) in clean {
                        item.insert(key, v);
                    }
                    item.insert("updatedAt".into(), Value::from(t));
                }
                Ok((d, ()))
            })?;
        }
        "remove" => {
            let id = strval(phpjson::get(input, "id"))?;
            update(app, owner, |mut d| {
                let Some(k) = find(&d, &id) else { return tbd("missing", "Eso ya no está en tu tooldock.", 404) };
                items_mut(&mut d).remove(k);
                Ok((d, ()))
            })?;
        }
        "order" => {
            let ids = phpjson::get(input, "ids");
            let Some(ids) = ids.filter(|v| phpjson::is_array(v) && phpjson::count(v) <= MAX_REPOS + MAX_CODE) else {
                return tbd("bad_order", "Orden no válido.", 400);
            };
            let mut wanted: Vec<String> = Vec::new();
            for v in phpjson::values(ids) {
                let s = strval(Some(v))?;
                if !wanted.contains(&s) {
                    wanted.push(s);
                }
            }
            update(app, owner, |mut d| {
                let mut by_id: Vec<(String, Value)> = Vec::new();
                for item in items(&d) {
                    let id = item.get("id").and_then(Value::as_str).unwrap_or("").to_string();
                    match by_id.iter_mut().find(|(k, _)| *k == id) {
                        Some(e) => e.1 = item.clone(),
                        None => by_id.push((id, item.clone())),
                    }
                }
                if wanted.len() != by_id.len() || wanted.iter().any(|w| !by_id.iter().any(|(k, _)| k == w)) {
                    return tbd("stale", "Tu tooldock cambió en otra pestaña. Ya la recargamos.", 409);
                }
                let next: Vec<Value> = wanted.iter().map(|w| by_id.iter().find(|(k, _)| k == w).map(|(_, v)| v.clone()).unwrap_or(Value::Null)).collect();
                d.insert("items".into(), Value::Array(next));
                Ok((d, ()))
            })?;
        }
        _ => return tbd("bad_action", "Acción no válida.", 400),
    }
    Ok(out)
}

/// `tbdPublic($dock)`.
pub fn public(d: &Map<String, Value>) -> Map<String, Value> {
    let mut m = Map::new();
    m.insert("items".into(), Value::Array(items(d).clone()));
    m.insert("v".into(), Value::from(version(d)));
    m.insert("limits".into(), json!({"repos": MAX_REPOS, "code": MAX_CODE, "codeBytes": CODE_BYTES}));
    m.insert("langs".into(), json!(LANGS));
    m
}

/// `tbdImageType($bytes)`.
pub fn image_type(b: &[u8]) -> Option<&'static str> {
    if b.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if b.starts_with(b"\xFF\xD8\xFF") {
        Some("image/jpeg")
    } else if b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WEBP") {
        Some("image/webp")
    } else {
        None
    }
}

/// Whether `tbdAvatar` would answer from its cache (no GitHub call).
fn avatar_file(app: &Path, owner_id: i64) -> PathBuf {
    app.join("data_storage/toolbook-avatars").join(format!("{owner_id}.img"))
}

fn cached(file: &Path) -> Option<(Vec<u8>, &'static str)> {
    let meta = std::fs::metadata(file).ok().filter(|m| m.is_file())?;
    let mtime = meta.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs() as i64;
    if now() - mtime >= AVATAR_TTL {
        return None;
    }
    let bytes = std::fs::read(file).unwrap_or_default();
    let t = image_type(&bytes)?;
    Some((bytes, t))
}

/// Whether the owner is in this dock (`tbdAvatar`'s first check).
fn avatar_known_in(dock: &Map<String, Value>, owner_id: i64) -> bool {
    owner_id > 0 && items(dock).iter().any(|i| i.get("repo").and_then(|r| r.get("ownerId")).and_then(Value::as_i64).unwrap_or(0) == owner_id)
}

pub fn avatar_known(app: &Path, owner: &str, owner_id: i64) -> R<bool> {
    if owner_id <= 0 {
        return Ok(false);
    }
    Ok(items(&read(app, owner)?).iter().any(|i| i.get("repo").and_then(|r| r.get("ownerId")).and_then(Value::as_i64).unwrap_or(0) == owner_id))
}

/// Whether answering this avatar would make a call this client cannot make as curl would (`HASHCOD_GITHUB_CA`).
pub fn avatar_needs_php(app: &Path, owner: &str, owner_id: i64) -> R<bool> {
    let dock = peek(app, owner)?;
    Ok(custom_ca() && avatar_known_in(&dock, owner_id) && cached(&avatar_file(app, owner_id)).is_none())
}

/// `tbdAvatar($owner, $ownerId)`.
pub async fn avatar(app: &Path, owner: &str, owner_id: i64) -> R<Option<(Vec<u8>, &'static str)>> {
    if !avatar_known(app, owner, owner_id)? {
        return Ok(None);
    }
    let dir = app.join("data_storage/toolbook-avatars");
    mkdir_0700(&dir);
    let file = avatar_file(app, owner_id);
    if let Some(hit) = cached(&file) {
        return Ok(Some(hit));
    }
    let url = format!("{}/u/{owner_id}?s=96&v=4", avatar_base());
    let Some((status, body)) = http_get(&url, &[("User-Agent", "hashcod-codespace-tooldock".into()), ("Accept", "image/*".into())], 512 * 1024).await else { return Ok(None) };
    if status != 200 {
        return Ok(None);
    }
    let Some(t) = image_type(&body) else { return Ok(None) };
    let mut tmp = file.as_os_str().to_owned();
    tmp.push(".tmp");
    if std::fs::write(&tmp, &body).is_ok() {
        let _ = std::fs::rename(&tmp, &file);
    }
    Ok(Some((body, t)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repo_links() {
        let p = |s: &str| parse_repo(s).map(|(a, b)| format!("{a}/{b}"));
        assert_eq!(p("https://github.com/vercel/next.js").as_deref(), Some("vercel/next.js"));
        assert_eq!(p("  HTTPS://WWW.GitHub.com/rust-lang/rust.git/tree/master?x#y ").as_deref(), Some("rust-lang/rust"));
        assert_eq!(p("github.com/a/b").as_deref(), Some("a/b"));
        assert_eq!(p("a/b.GIT").as_deref(), Some("a/b"));
        assert_eq!(p("http://github.com/a/b"), None);
        assert_eq!(p("github.com/a"), None);
        assert_eq!(p("a-/b"), None);
        assert_eq!(p("a--b/c"), None);
        assert_eq!(p("a/b c"), None);
        assert_eq!(p("a/.."), None);
        assert_eq!(p("github.com/a/b\nx"), None);
        assert_eq!(p("github.com/a/b/\nx"), None);
        assert_eq!(p(&format!("{}/b", "a".repeat(40))), None);
        assert_eq!(p("a?/b").as_deref(), None); // the owner may hold '?' in the short form, but not GitHub's rule
    }

    #[test]
    fn github_meta() {
        let d = json!({"full_name": "a/b", "name": "b", "owner": {"login": "a", "id": 7, "type": "Organization"}, "homepage": "https://x.dev\n",
            "stargazers_count": 3, "forks_count": -1, "subscribers_count": 2.0, "license": {"spdx_id": "NOASSERTION", "name": "Custom"},
            "topics": ["x", "", "0", "y"], "archived": true, "created_at": "2020-01-01T00:00:00Z", "pushed_at": "2020-01-01 00:00:00"});
        let m = meta(&d);
        assert_eq!(m["ownerType"], json!("Organization"));
        assert_eq!(m["homepage"], json!("https://x.dev\n"));
        assert_eq!((m["stars"].clone(), m["forks"].clone(), m["watchers"].clone()), (json!(3), json!(0), json!(0)));
        assert_eq!(m["license"], json!("Custom"));
        assert_eq!(m["topics"], json!(["x", "y"]));
        assert_eq!(m["pushedAt"], Value::Null);
        assert!(!homepage_ok("https://a b") && !homepage_ok("http://a") && homepage_ok("https://a"));
        assert_eq!(image_type(b"GIF89a.."), Some("image/gif"));
        assert_eq!(image_type(b"RIFF....WEBPxx"), Some("image/webp"));
    }

    #[test]
    fn code_blocks() {
        let c = clean_code(&json!({"title": " Mi \u{a0} bloque ", "lang": " RUST ", "code": "fn main(){}\r\n"}), None).unwrap();
        assert_eq!(c["title"], json!("Mi bloque"));
        assert_eq!(c["lang"], json!("rust"));
        assert_eq!(c["code"], json!("fn main(){}\n"));
        assert!(matches!(clean_code(&json!({"title": "t", "lang": "cobol", "code": "x"}), None), Err(Fail::Tbd(TbdError { status: 400, .. }))));
        assert_eq!(clean_code(&json!({"title": 1.5, "code": "x"}), None), Err(Fail::Php));
        let old = json!({"title": "viejo", "lang": "go", "code": "x"});
        assert_eq!(clean_code(&json!({"code": "y"}), Some(&old)).unwrap()["title"], json!("viejo"));
    }

    /// A fake GitHub over plain HTTP: the status mapping, the private-repo refusal and the size limit.
    #[test]
    fn github_calls() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mut s = stream.unwrap();
                let mut buf = [0u8; 4096];
                let n = s.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]).to_string();
                let path = req.split(' ').nth(1).unwrap_or("").to_string();
                let (status, body) = match path.as_str() {
                    "/repos/a/ok" => (200, r#"{"full_name":"a/ok","private":false,"visibility":"public","owner":{"login":"a","id":1}}"#.to_string()),
                    "/repos/a/private" => (200, r#"{"full_name":"a/private","private":true}"#.to_string()),
                    "/repos/a/huge" => (200, format!(r#"{{"full_name":"a/huge","x":"{}"}}"#, "x".repeat(600 * 1024))),
                    "/repos/a/limited" => (403, "{}".to_string()),
                    "/repos/a/moved" => (301, "".to_string()),
                    _ => (404, "{}".to_string()),
                };
                let _ = s.write_all(format!("HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).as_bytes());
            }
        });
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            assert!(matches!(fetch_repo_from(&base, "a", "ok").await, Fetched::Meta(m) if m["fullName"] == json!("a/ok") && m["ownerId"] == json!(1)));
            assert_eq!(fetch_repo_from(&base, "a", "private").await, Fetched::Error("not_found"));
            assert_eq!(fetch_repo_from(&base, "a", "huge").await, Fetched::Error("github_unreachable"));
            assert_eq!(fetch_repo_from(&base, "a", "limited").await, Fetched::Error("rate_limited"));
            assert_eq!(fetch_repo_from(&base, "a", "moved").await, Fetched::Error("github_error"));
            assert_eq!(fetch_repo_from(&base, "a", "nope").await, Fetched::Error("not_found"));
            assert_eq!(fetch_repo_from("http://127.0.0.1:1", "a", "b").await, Fetched::Error("github_unreachable"));
        });
    }
}
