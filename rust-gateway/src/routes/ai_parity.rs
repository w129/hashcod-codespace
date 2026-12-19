//! Parity tests of the AI relay routes (groq_chat.rs, ai_chat.rs, notebook_ai.rs, skill_chat.rs) against the real PHP,
//! with the harness of `parity_r4` / `api_php_parity`: the repository's PHP files under `php -S … router.php` in a
//! scratch app, the same request sent to PHP and to the Rust handler. The providers and the skill-chat sidecar are one
//! fake HTTP server that records every request: PHP's copies of the files that call them are patched to point at it
//! (and to allow plain HTTP), Rust's calls go there through `ai_relay::set_test_base`. Both the answers and the requests
//! each side sent to the providers are compared. Random values (guest ids, OAuth states, sealed cookies, times) are
//! masked.

use std::collections::VecDeque;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use serde_json::{json, Value};

use super::api_php_parity::{fresh_ip, warm};
use super::parity_r4::*;
use crate::core::ai_relay;

const DATA_KEY: &str = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

macro_rules! need_php {
    () => {
        if !php_available() {
            eprintln!("php not on PATH: parity test skipped");
            return;
        }
    };
}

// ---------------------------------------------------------------------------------------------------------------------
// The fake providers

#[derive(Debug, Clone, PartialEq)]
struct Seen {
    method: String,
    target: String,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

#[derive(Default)]
struct FakeState {
    scripts: Vec<(String, VecDeque<Vec<u8>>)>,
    seen: Vec<(String, Seen)>,
}

struct Fake {
    base: String,
    state: Arc<Mutex<FakeState>>,
}

fn fake() -> &'static Fake {
    static F: OnceLock<Fake> = OnceLock::new();
    F.get_or_init(|| {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let state: Arc<Mutex<FakeState>> = Arc::default();
        let st = state.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { return };
                let st = st.clone();
                std::thread::spawn(move || {
                    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
                    let mut raw = Vec::new();
                    let mut buf = [0u8; 16384];
                    let end = loop {
                        if let Some(e) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
                            break e;
                        }
                        match stream.read(&mut buf) {
                            Ok(0) | Err(_) => return,
                            Ok(n) => raw.extend_from_slice(&buf[..n]),
                        }
                    };
                    let head = String::from_utf8_lossy(&raw[..end]).into_owned();
                    let mut body = raw[end + 4..].to_vec();
                    let mut lines = head.split("\r\n");
                    let mut first = lines.next().unwrap_or("").split(' ');
                    let method = first.next().unwrap_or("").to_string();
                    let target = first.next().unwrap_or("").to_string();
                    let headers: Vec<(String, String)> =
                        lines.filter_map(|l| l.split_once(':')).map(|(n, v)| (n.trim().to_ascii_lowercase(), v.trim().to_string())).collect();
                    let length = headers.iter().find(|(n, _)| n == "content-length").map(|(_, v)| v.parse::<usize>().unwrap()).unwrap_or(0);
                    if headers.iter().any(|(n, v)| n == "expect" && v.eq_ignore_ascii_case("100-continue")) {
                        let _ = stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n");
                    }
                    while body.len() < length {
                        match stream.read(&mut buf) {
                            Ok(0) | Err(_) => break,
                            Ok(n) => body.extend_from_slice(&buf[..n]),
                        }
                    }
                    let seen = Seen { method, target, headers, body };
                    let haystack = format!("{} {:?} {}", seen.target, seen.headers, String::from_utf8_lossy(&seen.body));
                    let answer = {
                        let mut s = st.lock().unwrap();
                        let found = s.scripts.iter_mut().find(|(tag, _)| haystack.contains(tag.as_str())).map(|(tag, q)| {
                            let a = if q.len() > 1 { q.pop_front().unwrap() } else { q.front().cloned().unwrap_or_default() };
                            (tag.clone(), a)
                        });
                        match found {
                            Some((tag, a)) => {
                                s.seen.push((tag, seen));
                                a
                            }
                            None => http_answer(500, "application/json", b"{}"),
                        }
                    };
                    if !answer.is_empty() {
                        let _ = stream.write_all(&answer);
                    }
                    let _ = stream.shutdown(std::net::Shutdown::Both);
                });
            }
        });
        ai_relay::set_test_base(&base);
        Fake { base, state }
    })
}

/// A tag unique to this run (keys, tokens, codes carry it so the fake can tell scenarios apart).
fn tag(name: &str) -> String {
    let mut b = [0u8; 6];
    getrandom::getrandom(&mut b).unwrap();
    format!("{name}{}", b.iter().map(|x| format!("{x:02x}")).collect::<String>())
}

fn script(tag: &str, answers: Vec<Vec<u8>>) {
    fake().state.lock().unwrap().scripts.insert(0, (tag.to_string(), answers.into()));
}

fn take(tag: &str) -> Vec<Seen> {
    let mut s = fake().state.lock().unwrap();
    let (mine, rest): (Vec<_>, Vec<_>) = std::mem::take(&mut s.seen).into_iter().partition(|(t, _)| t == tag);
    s.seen = rest;
    mine.into_iter().map(|(_, v)| v).collect()
}

fn json_answer(status: u16, v: &Value) -> Vec<u8> {
    http_answer(status, "application/json", v.to_string().as_bytes())
}

/// What PHP and Rust sent to the providers, as compared: method, target, headers (without transport ones), body.
fn view(s: &Seen) -> (String, String, Vec<(String, String)>, String) {
    let mut h: Vec<(String, String)> =
        s.headers.iter().filter(|(n, _)| !["host", "content-length", "expect", "connection"].contains(&n.as_str())).cloned().collect();
    h.sort();
    (s.method.clone(), s.target.clone(), h, String::from_utf8_lossy(&s.body).into_owned())
}

fn same_calls(label: &str, php: &[Seen], rust: &[Seen]) {
    let p: Vec<_> = php.iter().map(view).collect();
    let r: Vec<_> = rust.iter().map(view).collect();
    assert_eq!(r, p, "{label}: requests to the provider");
}

// ---------------------------------------------------------------------------------------------------------------------
// The scratch app

fn patch(app: &App, file: &str, pairs: &[(&str, String)]) {
    let path = app.app.join(file);
    let mut s = std::fs::read_to_string(&path).unwrap();
    for (from, to) in pairs {
        assert!(s.contains(from), "{file}: {from}");
        s = s.replace(from, to);
    }
    std::fs::remove_file(&path).unwrap();
    std::fs::write(&path, s).unwrap();
}

fn app() -> App {
    let base = &fake().base;
    let mut a = App::new();
    let to = |host: &str| format!("{base}/{host}");
    patch(&a, "openrouter-chat.php", &[("https://openrouter.ai/", to("openrouter.ai/"))]);
    patch(
        &a,
        "notebook-ai.php",
        &[
            ("https://api.anthropic.com/", to("api.anthropic.com/")),
            ("https://api.openai.com/", to("api.openai.com/")),
            ("https://openrouter.ai/", to("openrouter.ai/")),
            ("CURLOPT_PROTOCOLS => CURLPROTO_HTTPS", "CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS".into()),
        ],
    );
    patch(&a, "pi-agent.php", &[("CURLOPT_PROTOCOLS => CURLPROTO_HTTPS", "CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS".into())]);
    patch(
        &a,
        "ai-chat.php",
        &[
            ("https://api.openai.com/", to("api.openai.com/")),
            ("https://generativelanguage.googleapis.com/", to("generativelanguage.googleapis.com/")),
            ("https://api.anthropic.com/", to("api.anthropic.com/")),
            ("https://api.manus.ai/", to("api.manus.ai/")),
            ("'https://auth.openai.com/oauth/token'", format!("'{}'", to("auth.openai.com/oauth/token"))),
            ("'https://oauth2.googleapis.com/token'", format!("'{}'", to("oauth2.googleapis.com/token"))),
            ("'https://console.anthropic.com/v1/oauth/token'", format!("'{}'", to("console.anthropic.com/v1/oauth/token"))),
        ],
    );
    patch(&a, "hashcod-skill-chat.php", &[("https://hashcod-skill-chat-production.up.railway.app", to("hashcod-skill-chat-production.up.railway.app"))]);
    a.set("L8_DATA_ENCRYPTION_KEY", DATA_KEY);
    a
}

struct T {
    php: Php,
    st: crate::State,
    ip: String,
    uses: usize,
}

impl T {
    fn new(app: &App, extra: &[(&str, &str)]) -> T {
        let php = app.php(extra);
        let st = state(app.env(), None);
        let ip = fresh_ip();
        warm(&php, &ip);
        T { php, st, ip, uses: 0 }
    }

    fn next_ip(&mut self) -> String {
        if self.uses >= 6 {
            self.ip = fresh_ip();
            warm(&self.php, &self.ip);
            self.uses = 0;
        }
        self.uses += 1;
        self.ip.clone()
    }

    /// Both answers, bodies decompressed, PHP first.
    fn both(&mut self, method: &str, target: &str, extra: &[(&str, &str)], body: &[u8]) -> (Resp, Resp) {
        let ip = self.next_ip();
        self.both_at(&ip, method, target, extra, body)
    }

    fn both_at(&self, ip: &str, method: &str, target: &str, extra: &[(&str, &str)], body: &[u8]) -> (Resp, Resp) {
        let mut h = vec![("Host", HOST), ("X-Forwarded-For", ip)];
        h.extend_from_slice(extra);
        let mut p = self.php.send(method, target, &h, body);
        let mut r = rust(&self.st, method, target, &h, body).reply();
        assert_eq!(r.header("content-encoding"), p.header("content-encoding"), "{target}: content-encoding");
        p.body = crate::core::api_php::decoded(&p.headers, &p.body);
        r.body = crate::core::api_php::decoded(&r.headers, &r.body);
        (p, r)
    }

    fn same(&mut self, label: &str, method: &str, target: &str, extra: &[(&str, &str)], body: &[u8]) -> (Resp, Resp) {
        let (p, r) = self.both(method, target, extra, body);
        compare(label, &p, &r);
        (p, r)
    }

    fn is_php(&mut self, method: &str, target: &str, extra: &[(&str, &str)], body: &[u8]) -> bool {
        let ip = self.next_ip();
        let mut h = vec![("Host", HOST), ("X-Forwarded-For", ip.as_str())];
        h.extend_from_slice(extra);
        matches!(rust(&self.st, method, target, &h, body), Out::Php)
    }
}

/// Replaces `len` characters of `class` after each `marker` with `with`.
fn mask_after(s: &str, marker: &str, len: Option<usize>, class: fn(char) -> bool, with: &str) -> String {
    let mut out = String::new();
    let mut rest = s;
    while let Some(i) = rest.find(marker) {
        out.push_str(&rest[..i + marker.len()]);
        rest = &rest[i + marker.len()..];
        let n: usize = rest.chars().take_while(|c| class(*c)).take(len.unwrap_or(usize::MAX)).map(char::len_utf8).sum();
        if n > 0 && len.map_or(true, |l| rest[..n].chars().count() == l) {
            out.push_str(with);
            rest = &rest[n..];
        }
    }
    out.push_str(rest);
    out
}

fn hex(c: char) -> bool {
    c.is_ascii_hexdigit()
}

fn mask(s: &str) -> String {
    let mut s = mask_after(s, "guest_", Some(16), hex, "<G>");
    for m in ["\"state\":\"", "\"state\": \"", "state=", "oauth_state/"] {
        s = mask_after(&s, m, Some(32), hex, "<S>");
    }
    for m in ["\"expiresAt\":", "\"created_at\": ", "Max-Age="] {
        s = mask_after(&s, m, None, |c| c.is_ascii_digit(), "<T>");
    }
    s = mask_after(&s, "call_", Some(12), hex, "<C>");
    for m in ["\"csrf\":\"", "\"updated_at\": \"", "\"expires_at\": \"", "expires="] {
        s = mask_after(&s, m, None, |c| c != '"' && c != ';', "<V>");
    }
    for c in ["hashcod_notebook_ai_v1=", "hashcod_skill_access_v1=", "hashcod_skill_refresh_v1="] {
        s = mask_after(&s, c, None, |c| c != ';', "<V>");
    }
    s
}

fn masked(r: &Resp) -> (u16, Vec<String>, String) {
    (r.status, normalized(r).iter().map(|h| mask(h)).collect(), mask(&String::from_utf8_lossy(&r.body)))
}

fn compare(label: &str, p: &Resp, r: &Resp) {
    let (ps, ph, pb) = masked(p);
    let (rs, rh, rb) = masked(r);
    assert_eq!(rs, ps, "{label}: status (PHP body {pb})");
    assert_eq!(rh, ph, "{label}: headers");
    assert_eq!(rb, pb, "{label}: body");
}

fn files(app: &App, sub: &str) -> Vec<(String, String)> {
    super::api_php_parity::files_under(&app.app.join(sub)).into_iter().map(|(n, b)| (mask(&n), mask(&String::from_utf8_lossy(&b)))).collect()
}

fn clear(app: &App, sub: &str) {
    let _ = std::fs::remove_dir_all(app.app.join(sub));
}

/// The sealed key cookie of the BYOK tools, as `nbaiSetCookie` writes it (no period: an empty token).
fn nbai_cookie(provider: &str, model: &str, key: &str) -> String {
    let mut k = [0u8; 32];
    for i in 0..32 {
        k[i] = u8::from_str_radix(&DATA_KEY[i * 2..i * 2 + 2], 16).unwrap();
    }
    let period = crate::core::gates::sha256_hex(b"");
    let v = json!({"kind": "hashcod_notebook_ai_v1", "host": HOST, "period": period, "expiresAt": crate::core::auth::now() + 1800,
        "provider": provider, "model": model, "key": crate::core::secrets_data::encrypt(&k, key.as_bytes())});
    format!("hashcod_notebook_ai_v1={}", crate::core::auth::raw_url_encode(&sealed(v)))
}

const XHR: [(&str, &str); 2] = [("Origin", "http://app.test"), ("X-Requested-With", "XMLHttpRequest")];

fn with<'a>(base: &[(&'a str, &'a str)], more: &[(&'a str, &'a str)]) -> Vec<(&'a str, &'a str)> {
    let mut v = base.to_vec();
    v.extend_from_slice(more);
    v
}

// ---------------------------------------------------------------------------------------------------------------------
// /api/groq-chat

#[test]
fn parity_groq_chat() {
    need_php!();
    let _g = guard();
    let key = tag("or-key-");
    let mut a = app();
    a.set("OPENROUTER_API_KEY", &key);
    let mut t = T::new(&a, &[]);
    let same = [("Sec-Fetch-Site", "same-origin")];
    t.same("GET", "GET", "/api/groq-chat", &[], b"");
    t.same("cross-site", "POST", "/api/groq-chat", &[("Sec-Fetch-Site", "cross-site")], b"{}");
    t.same("no origin", "POST", "/api/groq-chat", &[], b"{}");
    t.same("origin match", "POST", "/api/groq-chat", &[("Origin", "http://app.test/")], b"not json");
    t.same("origin other port", "POST", "/api/groq-chat", &[("Origin", "http://app.test:8080")], b"{}");
    t.same("xhr", "POST", "/api/groq-chat", &[("X-Requested-With", "xmlhttprequest")], b"{\"messages\":[]}");
    t.same("no user turn", "POST", "/api/groq-chat", &same, br#"{"messages":[{"role":"assistant","content":"x"}],"message":"  "}"#);

    let ok = json!({"model": "openai/gpt-oss-120b:v", "choices": [{"message": {"content": "  ¡Hola! / ok  "}}]});
    script(&key, vec![json_answer(200, &ok)]);
    let body = json!({"messages": [{"role": "User", "content": " hola / ñ "}, {"role": "system", "content": "x"}, {"role": "assistant", "content": 1.5}, {"role": "user", "content": ["a"]}]});
    let body = body.to_string();
    let (p, _) = t.same("answer", "POST", "/api/groq-chat", &with(&same, &[("X-Forwarded-Proto", "https"), ("X-Forwarded-Host", "x.test, y")]), body.as_bytes());
    assert_eq!(p.json()["content"], json!("¡Hola! / ok"));
    let seen = take(&key);
    assert_eq!(seen.len(), 2, "{seen:?}");
    same_calls("answer", &seen[..1], &seen[1..]);

    for (label, answer) in [
        ("401", json_answer(401, &json!({"error": {"code": 401, "message": " bad key "}}))),
        ("429", json_answer(429, &json!({"error": {"code": "rate", "message": "x".repeat(400)}}))),
        ("empty", json_answer(200, &json!({"choices": [{"message": {"content": "   "}}]}))),
        ("not json", http_answer(200, "text/plain", b"oops")),
        ("no answer", Vec::new()),
        ("500", json_answer(500, &json!({"error": "plain"}))),
    ] {
        script(&key, vec![answer]);
        t.same(label, "POST", "/api/groq-chat", &same, br#"{"prompt":"hola"}"#);
        let seen = take(&key);
        same_calls(label, &seen[..1], &seen[1..]);
    }
    t.same("OPTIONS", "OPTIONS", "/api/groq-chat", &[], b"");
    assert!(t.is_php("HEAD", "/api/groq-chat", &[], b""));
}

#[test]
fn parity_groq_chat_without_key_and_spend_guard() {
    need_php!();
    let _g = guard();
    let a = app();
    let mut t = T::new(&a, &[]);
    let same = [("Sec-Fetch-Site", "same-origin")];
    t.same("no key", "POST", "/api/groq-chat", &same, br#"{"message":"hola"}"#);
    drop(t);
    // The kill switch and the per-user daily quota (getenv on both sides).
    let key = tag("or-quota-");
    let mut a = app();
    a.set("OPENROUTER_API_KEY", &key);
    ai_relay::set_test_env("L8_AI_ENV_DAILY_LIMIT", Some("1"));
    let mut t = T::new(&a, &[("L8_AI_ENV_DAILY_LIMIT", "1")]);
    script(&key, vec![json_answer(200, &json!({"choices": [{"message": {"content": "uno"}}]}))]);
    let ip = fresh_ip();
    warm(&t.php, &ip);
    let h = with(&same, &[]);
    let (p, r) = t.both_at(&ip, "POST", "/api/groq-chat", &h, br#"{"message":"hola"}"#);
    compare("first call", &p, &r);
    let (p, r) = t.both_at(&ip, "POST", "/api/groq-chat", &h, br#"{"message":"hola"}"#);
    compare("over the quota", &p, &r);
    assert_eq!(p.status, 429);
    ai_relay::set_test_env("L8_AI_ENV_DAILY_LIMIT", None);
    drop(t);
    ai_relay::set_test_env("L8_AI_ENV_GLOBAL_DAILY", Some("0"));
    let mut t = T::new(&a, &[("L8_AI_ENV_GLOBAL_DAILY", "0")]);
    let (p, _) = t.same("kill switch", "POST", "/api/groq-chat", &same, br#"{"message":"hola"}"#);
    assert_eq!(p.json()["code"], json!("ai_quota"));
    ai_relay::set_test_env("L8_AI_ENV_GLOBAL_DAILY", None);
    let _ = take(&key);
}

// ---------------------------------------------------------------------------------------------------------------------
// /api/ai/*

#[test]
fn parity_ai_chat_status_start_login_logout() {
    need_php!();
    let _g = guard();
    let mut a = app();
    a.set("OPENAI_API_KEY", "sk-env-openai");
    a.set("GOOGLE_CLIENT_ID", "gid");
    a.set("GOOGLE_CLIENT_SECRET", "gsecret");
    a.set("ANTHROPIC_OAUTH_AUTHORIZE_URL", "https://auth.example/authorize??");
    a.set("ANTHROPIC_CLIENT_ID", "aid ~/x");
    a.set("ANTHROPIC_CLIENT_SECRET", "asecret");
    let mut t = T::new(&a, &[]);
    let guest = [("X-L8-Tokens-Guest", "guest.abc-123_XY")];
    for p in ["/api/ai", "/api/ai/status", "/api/ai/providers"] {
        t.same(p, "GET", p, &guest, b"");
    }
    let (p, _) = t.same("new guest", "GET", "/api/ai/status?x=1", &[("X-Forwarded-Proto", "https"), ("X-Forwarded-Host", "h.test")], b"");
    assert_eq!(p.headers.iter().filter(|(n, _)| n.eq_ignore_ascii_case("set-cookie")).count(), 2);
    t.same("guest cookie", "GET", "/api/ai/status", &[("Cookie", "l8_tokens_guest=abcdefgh")], b"");
    t.same("short bearer", "GET", "/api/ai/status", &[("Authorization", "Bearer short"), ("Cookie", "l8_tokens_guest=0")], b"");
    assert!(t.is_php("GET", "/api/ai/status", &[("Authorization", "Bearer 0123456789abcdef0123")], b""));
    assert!(t.is_php("GET", "/api/ai/status?token=0123456789abcdef0123", &[], b""));
    t.same("wrong method", "GET", "/api/ai/login", &guest, b"");
    t.same("callback POST", "POST", "/api/ai/oauth/callback", &guest, b"{}");

    // OAuth start: the state file is written with the same content.
    for (label, target, body) in [
        ("unknown", "/api/ai/oauth/start?provider=nope", ""),
        ("not ready", "/api/ai/oauth/start?provider=gpt-5.6", ""),
        ("body wins", "/api/ai/oauth/start?provider=gemini-3.6", r#"{"provider":"manus"}"#),
        ("scalar body", "/api/ai/oauth/start?provider=nope", "5"),
    ] {
        let method = if body.is_empty() { "GET" } else { "POST" };
        t.same(label, method, target, &guest, body.as_bytes());
    }
    for (label, target) in [("google", "/api/ai/oauth/start?provider=gemini-3.6"), ("anthropic", "/api/ai/oauth/start?provider=claude-fable-5")] {
        clear(&a, "data_storage/ai_chat");
        let (p, r) = t.both("GET", target, &guest, b"");
        let php_files = files(&a, "data_storage/ai_chat");
        clear(&a, "data_storage/ai_chat");
        let _ = r;
        let (_, r2) = t.both("GET", target, &guest, b"");
        compare(label, &p, &r2);
        assert_eq!(files(&a, "data_storage/ai_chat"), php_files, "{label}: state file");
    }
    assert!(t.is_php("POST", "/api/ai/oauth/start", &guest, br#"{"provider":["x"]}"#));

    // Login and logout: the session files.
    let steps: [(&str, &str, &str); 7] = [
        ("unknown", "/api/ai/login", r#"{"provider":"x","token":"12345678"}"#),
        ("short", "/api/ai/login", r#"{"provider":"gpt-5.6","token":" 1234567 "}"#),
        ("token", "/api/ai/login", r#"{"provider":"gpt-5.6","token":" tok-12345678 "}"#),
        ("api key", "/api/ai/login", r#"{"provider":"manus","api_key":"mk-12345678"}"#),
        ("kind", "/api/ai/login", r#"{"provider":"gpt-5.6","access_token":"zzzzzzzz","kind":"api_key"}"#),
        ("logout one", "/api/ai/logout", r#"{"provider":"manus"}"#),
        ("logout all", "/api/ai/logout", r#"{}"#),
    ];
    for (label, target, body) in steps {
        clear(&a, "data_storage/ai_chat");
        let (p, _) = {
            let ip = t.next_ip();
            let mut h = vec![("Host", HOST), ("X-Forwarded-For", ip.as_str())];
            h.extend_from_slice(&guest);
            // PHP first, on a session both sides start from.
            seed_session(&a);
            let mut p = t.php.send("POST", target, &h, body.as_bytes());
            p.body = crate::core::api_php::decoded(&p.headers, &p.body);
            let php_files = files(&a, "data_storage/ai_chat");
            clear(&a, "data_storage/ai_chat");
            seed_session(&a);
            let mut r = rust(&t.st, "POST", target, &h, body.as_bytes()).reply();
            r.body = crate::core::api_php::decoded(&r.headers, &r.body);
            compare(label, &p, &r);
            assert_eq!(files(&a, "data_storage/ai_chat"), php_files, "{label}: session files");
            (p, r)
        };
        let _ = p;
    }
    // A visitor with no id: two new guest ids (load, save), as PHP.
    let (p, _) = t.same("new guest login", "POST", "/api/ai/login", &[], br#"{"provider":"gpt-5.6","token":"tok-12345678"}"#);
    assert_eq!(p.headers.iter().filter(|(n, _)| n.eq_ignore_ascii_case("set-cookie")).count(), 2);
}

fn seed_session(app: &App) {
    let dir = app.app.join("data_storage/ai_chat/sessions");
    std::fs::create_dir_all(&dir).unwrap();
    let s = json!({"version": 1, "providers": {"manus": {"api_key": "old", "auth_method": "token_api_key", "x": 1.5}, "gemini-3.6": {"access_token": "g"}}, "updated_at": "2026-01-01T00:00:00+00:00", "extra": "kept / ñ"});
    std::fs::write(dir.join("guestabc-123_XY.json"), crate::core::api_php::encode_pretty(&s, crate::core::phpjson::UNICODE)).unwrap();
}

#[test]
fn parity_ai_chat_complete() {
    need_php!();
    let _g = guard();
    let openai = tag("sk-openai-");
    let gem = tag("gem-");
    let mut a = app();
    a.set("OPENAI_API_KEY", &openai);
    a.set("GEMINI_API_KEY", &gem);
    a.set("GEMINI_CHAT_MODEL", "gemini 2/x");
    let mut t = T::new(&a, &[]);
    let guest = [("X-L8-Tokens-Guest", "guest-complete-1")];
    for (label, body) in [
        ("unknown model", r#"{"model":"x","prompt":"hola"}"#),
        ("empty prompt", r#"{"provider":"gpt-5.6","prompt":"   "}"#),
        ("not signed in", r#"{"provider":"manus","prompt":"hola"}"#),
        ("not json", "nope"),
    ] {
        t.same(label, "POST", "/api/ai/chat", &guest, body.as_bytes());
    }
    assert!(t.is_php("POST", "/api/ai/chat", &guest, br#"{"provider":"gpt-5.6","prompt":"x","context":["a"]}"#));

    let answers = [
        ("openai ok", &openai, "/api/ai/chat", r#"{"provider":"gpt-5.6","prompt":"Escribe / algo","context":" nota "}"#,
            json_answer(200, &json!({"choices": [{"message": {"content": "Hola, claro\n\n```md\nx\n```\n\nEspero que te sirva"}}]}))),
        ("openai error", &openai, "/api/ai/complete", r#"{"provider":"gpt-5.6","message":"x"}"#, json_answer(401, &json!({"error": {"message": "Invalid key"}}))),
        ("openai raw", &openai, "/api/ai/chat", r#"{"provider":"gpt-5.6","text":"x"}"#, http_answer(502, "text/html", b"<html>bad</html>")),
        ("gemini ok", &gem, "/api/ai/chat", r#"{"model":"gemini-3.6","prompt":"x"}"#,
            json_answer(200, &json!({"candidates": [{"content": {"parts": [{"text": "a"}, {"x": 1}, {"text": "b"}]}}]}))),
    ];
    for (label, key, target, body, answer) in answers {
        script(key, vec![answer]);
        t.same(label, "POST", target, &guest, body.as_bytes());
        let seen = take(key);
        assert_eq!(seen.len(), 2, "{label}: {seen:?}");
        same_calls(label, &seen[..1], &seen[1..]);
    }

    // Claude with a pasted OAuth token (session file), Manus with its task flow.
    let claude = tag("claude-tok-");
    let manus = tag("manus-key-");
    let dir = a.app.join("data_storage/ai_chat/sessions");
    std::fs::create_dir_all(&dir).unwrap();
    let s = json!({"version": 1, "providers": {"claude-fable-5": {"access_token": claude, "auth_method": "token_oauth"}, "manus": {"api_key": manus, "auth_method": "token_api_key"}}});
    std::fs::write(dir.join("guest-complete-1.json"), s.to_string()).unwrap();
    script(&claude, vec![json_answer(200, &json!({"content": [{"type": "text", "text": "Sure! "}, {"type": "text", "text": "texto"}]}))]);
    t.same("claude", "POST", "/api/ai/chat", &guest, br#"{"provider":"claude-fable-5","prompt":"x"}"#);
    let seen = take(&claude);
    same_calls("claude", &seen[..1], &seen[1..]);
    let create = json_answer(200, &json!({"task_id": "t-1", "task_url": "https://manus.im/t-1"}));
    let detail = json_answer(200, &json!({"status": "running", "structured_output": {"content": "contenido manus"}}));
    script(&manus, vec![create.clone(), detail.clone(), create, detail]);
    t.same("manus", "POST", "/api/ai/chat", &guest, br#"{"provider":"manus","prompt":"x"}"#);
    let seen = take(&manus);
    assert_eq!(seen.len(), 4, "{seen:?}");
    same_calls("manus", &seen[..2], &seen[2..]);
    let failed = json_answer(200, &json!({"task_id": "t-2"}));
    let status = json_answer(200, &json!({"status": "FAILED"}));
    script(&manus, vec![failed.clone(), status.clone(), failed, status]);
    t.same("manus failed", "POST", "/api/ai/chat", &guest, br#"{"provider":"manus","prompt":"x"}"#);
    let _ = take(&manus);
}

#[test]
fn parity_ai_chat_oauth_callback() {
    need_php!();
    let _g = guard();
    let mut a = app();
    a.set("OPENAI_CLIENT_ID", "oid");
    a.set("OPENAI_CLIENT_SECRET", "osecret");
    let mut t = T::new(&a, &[]);
    let guest = [("X-L8-Tokens-Guest", "guest-callback-1")];
    t.same("no state", "GET", "/api/ai/oauth/callback", &guest, b"");
    t.same("cancelled", "GET", "/api/ai/oauth/callback?error=access%3Cdenied%3E&state=x", &guest, b"");
    t.same("unknown state", "GET", "/api/ai/oauth/callback?state=abc&code=1", &guest, b"");
    assert!(t.is_php("GET", "/api/ai/oauth/callback?state[]=1", &guest, b""));

    let write_state = |name: &str, account: &str, created: i64, vendor: &str| {
        let dir = a.app.join("data_storage/ai_chat/oauth_state");
        std::fs::create_dir_all(&dir).unwrap();
        let v = json!({"provider": "gpt-5.6", "vendor": vendor, "account_key": account, "created_at": created, "redirect_uri": "https://app.test/api/ai/oauth/callback"});
        std::fs::write(dir.join(format!("{name}.json")), v.to_string()).unwrap();
    };
    let now = crate::core::auth::now();
    for (label, account, created, vendor, answer) in [
        ("expired", "guest-callback-1", now - 601, "openai", None),
        ("token", "guest-callback-1", now, "openai", Some(json_answer(200, &json!({"access_token": "at", "refresh_token": "rt", "expires_in": 3600, "scope": "s"})))),
        ("api key", "", now, "openai", Some(json_answer(200, &json!({"api_key": "ak", "token_type": "x"})))),
        ("refused", "guest-callback-1", now, "openai", Some(json_answer(400, &json!({"error": "invalid_grant", "error_description": "Código <usado>"})))),
        ("not an object", "guest-callback-1", now, "openai", Some(json_answer(200, &json!(true)))),
        ("unknown vendor", "guest-callback-1", now, "other", None),
    ] {
        let code = tag("code-");
        if let Some(ans) = &answer {
            script(&code, vec![ans.clone()]);
        }
        clear(&a, "data_storage/ai_chat");
        write_state("phpstate", account, created, vendor);
        let ip = t.next_ip();
        let mut h = vec![("Host", HOST), ("X-Forwarded-For", ip.as_str())];
        h.extend_from_slice(&guest);
        let mut p = t.php.send("GET", &format!("/api/ai/oauth/callback?state=phpstate&code={code}"), &h, b"");
        p.body = crate::core::api_php::decoded(&p.headers, &p.body);
        let php_files = files(&a, "data_storage/ai_chat");
        clear(&a, "data_storage/ai_chat");
        write_state("phpstate", account, created, vendor);
        let mut r = rust(&t.st, "GET", &format!("/api/ai/oauth/callback?state=phpstate&code={code}"), &h, b"").reply();
        r.body = crate::core::api_php::decoded(&r.headers, &r.body);
        let page = |x: &Resp| mask_nonce(&String::from_utf8_lossy(&x.body));
        assert_eq!(page(&r), page(&p), "{label}: page");
        let (ps, ph, _) = masked(&p);
        let (rs, rh, _) = masked(&r);
        assert_eq!((rs, rh), (ps, ph), "{label}: status and headers");
        assert_eq!(files(&a, "data_storage/ai_chat"), php_files, "{label}: files");
        let seen = take(&code);
        if answer.is_some() {
            assert_eq!(seen.len(), 2, "{label}: {seen:?}");
            same_calls(label, &seen[..1], &seen[1..]);
        }
    }
}

fn mask_nonce(s: &str) -> String {
    mask_after(s, "nonce=\"", None, |c| c != '"', "<N>")
}

// ---------------------------------------------------------------------------------------------------------------------
// /api/notebook-ai, /api/pi-agent, /api/anatomy, /api/diagram-design

#[test]
fn parity_notebook_ai() {
    need_php!();
    let _g = guard();
    let a = app();
    let mut t = T::new(&a, &[]);
    t.same("status", "GET", "/api/notebook-ai/status", &[], b"");
    t.same("bare", "GET", "/api/notebook-ai", &[], b"");
    t.same("cross origin", "POST", "/api/notebook-ai/key", &[("Origin", "http://evil.test"), ("X-Requested-With", "XMLHttpRequest")], b"{}");
    t.same("no xhr", "POST", "/api/notebook-ai/key", &[("Origin", "http://app.test")], b"{}");
    for body in [r#"{}"#, r#"{"provider":"openai","model":"gpt","apiKey":"short","consent":true}"#, r#"{"provider":"openai","model":"gpt","apiKey":"kkkkkkkkkkkkkkkkkkkkkkkk","consent":1}"#, "[]"] {
        t.same(body, "POST", "/api/notebook-ai/key", &XHR, body.as_bytes());
    }
    t.same("delete", "DELETE", "/api/notebook-ai/key", &XHR, b"");
    t.same("chat without key", "POST", "/api/notebook-ai/chat", &XHR, b"{}");
    t.same("GET chat", "GET", "/api/notebook-ai/chat", &[], b"");

    // A key validated by a live call; then the provider refusing it.
    let key = tag("sk-nb-key-0000000000-");
    script(&key, vec![json_answer(200, &json!({"choices": [{"message": {"content": "ok"}}]}))]);
    let body = format!(r#"{{"provider":"openai","model":"gpt-4o/mini","apiKey":"{key}","consent":true}}"#);
    let (_, r) = t.same("key ok", "POST", "/api/notebook-ai/key", &XHR, body.as_bytes());
    let seen = take(&key);
    same_calls("key ok", &seen[..1], &seen[1..]);
    // The cookie Rust set opens in PHP.
    let set = r.header("set-cookie").unwrap().split(';').next().unwrap().to_string();
    let p = t.php.send("GET", "/api/notebook-ai/status", &[("Host", HOST), ("X-Forwarded-For", &fresh_ip()), ("Cookie", &set)], b"");
    let p = crate::core::api_php::decoded(&p.headers, &p.body);
    assert_eq!(serde_json::from_slice::<Value>(&p).unwrap()["model"], json!("gpt-4o/mini"));
    for (label, answer) in [("401", json_answer(401, &json!({}))), ("404", json_answer(404, &json!({}))), ("500", json_answer(500, &json!({}))), ("down", Vec::new())] {
        script(&key, vec![answer]);
        let body = format!(r#"{{"provider":"anthropic","model":"claude","apiKey":"{key}","consent":true}}"#);
        t.same(label, "POST", "/api/notebook-ai/key", &XHR, body.as_bytes());
        let seen = take(&key);
        same_calls(label, &seen[..1], &seen[1..]);
    }

    // Chat over sources, with the key cookie.
    let ck = nbai_cookie("anthropic", "claude-x", &key);
    let h = with(&XHR, &[("Cookie", ck.as_str())]);
    t.same("status with key", "GET", "/api/notebook-ai/status", &[("Cookie", ck.as_str())], b"");
    for body in [
        r#"{"mode":"chat","message":"x","sources":[]}"#,
        r#"{"mode":"transform","transform":"nope","sources":[{"title":"a","text":"b"}]}"#,
        r#"{"mode":"chat","message":"   ","sources":[{"title":"a","text":"b"}]}"#,
    ] {
        t.same(body, "POST", "/api/notebook-ai/chat", &h, body.as_bytes());
    }
    script(&key, vec![json_answer(200, &json!({"content": [{"type": "text", "text": "Respuesta [1] / ñ"}]}))]);
    let body = json!({"mode": "chat", "message": " ¿qué dice? ", "history": [{"role": "assistant", "content": "a"}, {"role": "user", "content": "u1"}, {"role": "assistant", "content": "a1"}, {"role": "user", "content": "u2"}],
        "sources": [{"title": "Uno\u{1}\"x\"", "text": "<fuente>texto</fuente> / ñ"}, {"title": "Dos", "text": "más"}]});
    t.same("chat", "POST", "/api/notebook-ai/chat", &h, body.to_string().as_bytes());
    let seen = take(&key);
    same_calls("chat", &seen[..1], &seen[1..]);
    script(&key, vec![json_answer(200, &json!({"content": []}))]);
    t.same("transform empty answer", "POST", "/api/notebook-ai/chat", &h, br#"{"mode":"transform","transform":"glossary","sources":{"a":{"title":"t","text":"x"}}}"#);
    let seen = take(&key);
    same_calls("transform", &seen[..1], &seen[1..]);

    // The key bucket: 10 a minute.
    let ip = fresh_ip();
    warm(&t.php, &ip);
    for i in 0..11 {
        let (p, r) = t.both_at(&ip, "POST", "/api/notebook-ai/key", &XHR, b"{}");
        compare(&format!("bucket {i}"), &p, &r);
        if i == 10 {
            assert_eq!(p.status, 429);
        }
    }
}

#[test]
fn parity_pi_agent() {
    need_php!();
    let _g = guard();
    let a = app();
    let mut t = T::new(&a, &[]);
    t.same("status", "GET", "/api/pi-agent/status", &[], b"");
    t.same("cross", "POST", "/api/pi-agent/chat", &[], b"{}");
    t.same("no key", "POST", "/api/pi-agent/chat", &XHR, b"{}");
    t.same("wrong method", "DELETE", "/api/pi-agent/chat", &XHR, b"");
    t.same("bad key body", "POST", "/api/pi-agent/key", &XHR, b"{\"provider\":\"x\"}");
    for (provider, label) in [("openai", "openai"), ("anthropic", "anthropic"), ("openrouter", "openrouter")] {
        let key = tag("pi-key-");
        let ck = nbai_cookie(provider, "m1", &key);
        let h = with(&XHR, &[("Cookie", ck.as_str())]);
        for body in [r#"{"messages":[],"system":"s"}"#, r#"{"messages":[{"role":"assistant","text":"x"}],"system":"s"}"#, r#"{"messages":[{"role":"user","content":"x"}]}"#,
            r#"{"messages":[{"role":"user","content":"x"}],"system":"s","tools":[{"name":"1bad","parameters":{}}]}"#] {
            t.same(body, "POST", "/api/pi-agent/chat", &h, body.as_bytes());
        }
        let answer = if provider == "anthropic" {
            json!({"content": [{"type": "text", "text": "Leo / ñ"}, {"type": "tool_use", "id": "", "name": "read_file", "input": {"path": "/a"}}, {"type": "tool_use", "id": "t2", "name": "list"}],
                "stop_reason": "tool_use", "usage": {"input_tokens": 10, "output_tokens": "7"}})
        } else {
            json!({"choices": [{"message": {"content": null, "tool_calls": [{"id": "c1", "function": {"name": "read_file", "arguments": "{\"path\":\"/a\"}"}}, {"id": "c2", "function": {"name": "list", "arguments": "nope"}}, {"function": {"name": "bad name"}}]},
                "finish_reason": "tool_calls"}], "usage": {"prompt_tokens": 3, "completion_tokens": 4.9}})
        };
        script(&key, vec![json_answer(200, &answer)]);
        let body = json!({
            "system": "Eres / un agente", "model": "m2", "maxTokens": 99999,
            "messages": [
                {"role": "user", "content": "hola ñ"},
                {"role": "assistant", "text": "", "toolCalls": [{"id": "c0", "name": "read_file", "input": {"path": "/x"}}, {"id": "c9", "name": "list"}, {"id": "c8", "name": "empty", "input": {}}]},
                {"role": "tool", "results": [{"id": "c0", "name": "read_file", "content": "contenido", "isError": false}, {"id": "c9", "content": "fallo", "isError": true}, {"id": "c8", "name": "9x"}]},
                {"role": "user", "content": "sigue"}
            ],
            "tools": [{"name": "read_file", "description": "Lee / archivos", "parameters": {"type": "object", "properties": {"path": {"type": "string"}}}}, {"name": "list", "parameters": {}}]
        });
        let (p, _) = t.same(label, "POST", "/api/pi-agent/chat", &h, body.to_string().as_bytes());
        assert_eq!(p.json()["stop"], json!("tool"), "{label}");
        let seen = take(&key);
        assert_eq!(seen.len(), 2, "{label}: {seen:?}");
        same_calls(label, &seen[..1], &seen[1..]);
        script(&key, vec![json_answer(400, &json!({}))]);
        t.same("bad request", "POST", "/api/pi-agent/chat", &h, br#"{"messages":[{"role":"user","content":"x"}],"system":"s","maxTokens":"12"}"#.as_slice()).0;
        let _ = take(&key);
    }
}

#[test]
fn parity_anatomy_and_diagram_design() {
    need_php!();
    let _g = guard();
    let a = app();
    super::api_php_parity::link(&a, "assets");
    let mut t = T::new(&a, &[]);
    t.same("anatomy status", "GET", "/api/anatomy/status", &[], b"");
    t.same("anatomy no key", "POST", "/api/anatomy/generate", &XHR, br#"{"prompt":"x"}"#);
    t.same("anatomy wrong method", "GET", "/api/anatomy/generate", &[], b"");
    let key = tag("an-key-");
    let ck = nbai_cookie("openrouter", "m", &key);
    let h = with(&XHR, &[("Cookie", ck.as_str())]);
    t.same("anatomy status key", "GET", "/api/anatomy/status", &[("Cookie", ck.as_str())], b"");
    t.same("anatomy bad prompt", "POST", "/api/anatomy/generate", &h, br#"{"prompt":"   "}"#);
    t.same("anatomy long prompt", "POST", "/api/anatomy/generate", &h, json!({"prompt": "é".repeat(601)}).to_string().as_bytes());
    let scene = json!({"title": "Motor / ñ", "hint": "Gira", "modules": [{"label": "A", "height": 30, "knob": true, "readout": "x"}, {"label": "B", "color": "violet"}], "connections": [{"from": 0, "to": 1}]});
    for (label, text) in [("scene", format!("Aquí: {scene} fin")), ("invalid", "{\"title\":\"x\"}".to_string()), ("float height", scene.to_string().replace("30", "30.0"))] {
        script(&key, vec![json_answer(200, &json!({"choices": [{"message": {"content": text}}]}))]);
        t.same(label, "POST", "/api/anatomy/generate", &h, br#"{"prompt":" un motor "}"#);
        let seen = take(&key);
        same_calls(label, &seen[..1], &seen[1..]);
    }

    t.same("dd status", "GET", "/api/diagram-design/status", &[], b"");
    t.same("dd status key", "GET", "/api/diagram-design/status", &[("Cookie", ck.as_str())], b"");
    t.same("dd catalog", "GET", "/api/diagram-design/catalog", &[("Accept-Encoding", "gzip")], b"");
    t.same("dd preview short", "POST", "/api/diagram-design/preview", &XHR, br#"{"html":"<p>x</p>"}"#);
    t.same("dd preview array", "POST", "/api/diagram-design/preview", &XHR, br#"{"html":["x"]}"#);
    t.same("dd preview cross", "POST", "/api/diagram-design/preview", &[], br#"{"html":"x"}"#);
    t.same("dd generate no key", "POST", "/api/diagram-design/generate", &XHR, b"{}");
    t.same("dd GET preview", "GET", "/api/diagram-design/preview", &[], b"");
    assert!(t.is_php("POST", "/api/diagram-design/preview", &XHR, json!({"html": "<p>long enough html here</p>"}).to_string().as_bytes()));
    assert!(t.is_php("POST", "/api/diagram-design/generate", &h, b"{}"));
}

// ---------------------------------------------------------------------------------------------------------------------
// /api/skill-chat/*

fn paid_cookies(token: &str) -> String {
    let now = crate::core::auth::now();
    let period = json!({"kind": "platform-period-v1", "host": HOST, "state": "active", "days": 30, "expiresAt": now + 86400, "token": token, "proExpiresAt": now + 86400});
    let consent = json!({"kind": "policy-consent-v1", "host": HOST, "version": crate::core::gates::POLICY_CONSENT_VERSION, "receipt": "0123abcd-0123-4567-89ab-0123456789ab", "acceptedAt": now - 10});
    format!("hashcod_platform_period_v1={}; hashcod_policy_consent_v1={}", sealed(period), sealed(consent))
}

#[test]
fn parity_skill_chat() {
    need_php!();
    let _g = guard();
    let a = app();
    let mut t = T::new(&a, &[]);
    t.same("unpaid", "GET", "/api/skill-chat/bootstrap", &[], b"");
    let period = tag("period-");
    let paid = paid_cookies(&period);
    let c = [("Cookie", paid.as_str())];
    t.same("unknown route", "GET", "/api/skill-chat/nope", &c, b"");
    t.same("cross-site", "GET", "/api/skill-chat/commands", &with(&c, &[("Sec-Fetch-Site", "cross-site")]), b"");
    // Host app.test over http is not an allowed editor origin.
    t.same("origin", "GET", "/api/skill-chat/commands", &c, b"");
    let local = [("Cookie", paid.as_str())];
    let host = "127.0.0.1:8080";
    let send = |t: &mut T, method: &str, target: &str, extra: &[(&str, &str)], body: &[u8]| {
        let ip = t.next_ip();
        let mut h = vec![("Host", host), ("X-Forwarded-For", ip.as_str())];
        h.extend_from_slice(extra);
        let mut p = t.php.send(method, target, &h, body);
        let r = rust(&t.st, method, target, &h, body).reply();
        p.body = crate::core::api_php::decoded(&p.headers, &p.body);
        (p, r)
    };
    let local_cookies = paid.replace(&format!("\"host\":\"{HOST}\""), "");
    let _ = local_cookies;
    // Cookies sealed for the local host.
    let now = crate::core::auth::now();
    let period_v = json!({"kind": "platform-period-v1", "host": host, "state": "active", "days": 30, "expiresAt": now + 86400, "token": period, "proExpiresAt": now + 86400});
    let consent = json!({"kind": "policy-consent-v1", "host": host, "version": crate::core::gates::POLICY_CONSENT_VERSION, "receipt": "0123abcd-0123-4567-89ab-0123456789ab", "acceptedAt": now - 10});
    let cookies = format!("hashcod_platform_period_v1={}; hashcod_policy_consent_v1={}", sealed(period_v), sealed(consent));
    let lc = [("Cookie", cookies.as_str())];
    let _ = local;

    // Bootstrap: sign in at the sidecar with the period, then relay; the CSRF proof is added.
    let platform_ok = json_answer(200, &json!({"ok": true, "accessToken": format!("acc-{period}"), "refreshToken": "ref.1-x", "owner": "o"}));
    let boot = json_answer(200, &json!({"ok": true, "commands": ["/a"], "owner": "secret", "n": 1.5}));
    script(&period, vec![platform_ok.clone(), boot.clone(), platform_ok.clone(), boot.clone()]);
    let (p, r) = send(&mut t, "GET", "/api/skill-chat/bootstrap", &lc, b"");
    compare("bootstrap", &p, &r);
    assert!(p.json()["csrf"].is_string());
    let seen = take(&period);
    assert_eq!(seen.len(), 4, "{seen:?}");
    same_calls("bootstrap", &seen[..2], &seen[2..]);

    // With the access cookie Rust set: straight to the sidecar; a 401 refreshes once.
    let access = r.headers.iter().find(|(n, v)| n.eq_ignore_ascii_case("set-cookie") && v.starts_with("hashcod_skill_access_v1=")).unwrap().1.split(';').next().unwrap().to_string();
    let refresh = r.headers.iter().find(|(n, v)| n.eq_ignore_ascii_case("set-cookie") && v.starts_with("hashcod_skill_refresh_v1=")).unwrap().1.split(';').next().unwrap().to_string();
    let all = format!("{cookies}; {access}; {refresh}");
    let ac = [("Cookie", all.as_str())];
    script(&period, vec![json_answer(200, &json!({"ok": true, "projects": []}))]);
    let (p, r) = send(&mut t, "GET", "/api/skill-chat/projects", &ac, b"");
    compare("projects", &p, &r);
    let seen = take(&period);
    same_calls("projects", &seen[..1], &seen[1..]);
    let unauthorized = json_answer(401, &json!({"ok": false, "error": "expired"}));
    let refreshed = json_answer(200, &json!({"ok": true, "accessToken": "acc2", "refreshToken": "ref2"}));
    let reg = json_answer(200, &json!({"ok": true, "registry": {}}));
    script(&period, vec![unauthorized.clone(), refreshed.clone(), reg.clone(), unauthorized, refreshed, reg]);
    let (p, r) = send(&mut t, "GET", "/api/skill-chat/registry", &ac, b"");
    compare("refresh", &p, &r);
    let seen = take(&period);
    assert_eq!(seen.len(), 6, "{seen:?}");
    same_calls("refresh", &seen[..3], &seen[3..]);

    // Writes: same origin, CSRF, body fields.
    let csrf = p.json()["csrf"].as_str().map(str::to_string).unwrap_or_default();
    let _ = csrf;
    let boot_csrf = {
        script(&period, vec![json_answer(200, &json!({"ok": true}))]);
        let (p, _) = send(&mut t, "GET", "/api/skill-chat/bootstrap", &ac, b"");
        let _ = take(&period);
        p.json()["csrf"].as_str().unwrap().to_string()
    };
    let origin = "http://127.0.0.1:8080";
    let w = [("Cookie", all.as_str()), ("Origin", origin), ("X-Requested-With", "XMLHttpRequest"), ("X-Hashcod-Skill-Csrf", boot_csrf.as_str())];
    let (p, r) = send(&mut t, "POST", "/api/skill-chat/sessions", &w[..3], b"{}");
    compare("no csrf", &p, &r);
    let (p, r) = send(&mut t, "POST", "/api/skill-chat/sessions", &w, br#"{"projectId":"x","other":1}"#);
    compare("extra field", &p, &r);
    let (p, r) = send(&mut t, "POST", "/api/skill-chat/sessions", &w, b"[]");
    compare("list body", &p, &r);
    script(&period, vec![json_answer(201, &json!({"ok": true, "id": "s1", "refreshToken": "nope"}))]);
    let (p, r) = send(&mut t, "POST", "/api/skill-chat/sessions", &w, br#"{"projectId":{"0":[],"a":{}}}"#);
    compare("session", &p, &r);
    let seen = take(&period);
    same_calls("session", &seen[..1], &seen[1..]);
    let id = "0b5e6f2a-1c3d-4e5f-8a9b-0c1d2e3f4a5b";
    script(&period, vec![json_answer(200, &json!({"ok": true}))]);
    let (p, r) = send(&mut t, "DELETE", &format!("/api/skill-chat/sessions/{id}/ai"), &w, b"");
    compare("delete ai", &p, &r);
    let seen = take(&period);
    same_calls("delete ai", &seen[..1], &seen[1..]);

    // Export: a download, or a refused format.
    let (p, r) = send(&mut t, "GET", &format!("/api/skill-chat/projects/{id}/export?format=exe"), &ac, b"");
    compare("bad format", &p, &r);
    let (p, r) = send(&mut t, "GET", &format!("/api/skill-chat/projects/{id}/export?format=md&x=1"), &ac, b"");
    compare("extra query", &p, &r);
    script(&period, vec![http_answer(200, "text/markdown", b"# skill\n")]);
    let (p, r) = send(&mut t, "GET", &format!("/api/skill-chat/projects/{id}/export?format=md"), &ac, b"");
    compare("export", &p, &r);
    assert_eq!(p.body, b"# skill\n");
    let seen = take(&period);
    same_calls("export", &seen[..1], &seen[1..]);
    // The sidecar down, or answering something that is not JSON.
    script(&period, vec![Vec::new()]);
    let (p, r) = send(&mut t, "GET", "/api/skill-chat/commands", &ac, b"");
    compare("down", &p, &r);
    script(&period, vec![http_answer(200, "text/plain", b"x")]);
    let (p, r) = send(&mut t, "GET", "/api/skill-chat/commands", &ac, b"");
    compare("not json", &p, &r);
    let _ = take(&period);
    let _ = c;
}
