//! Unit tests, and parity tests against the real router.php under `php -S` (the `g2parity_*` tests run in a child
//! process with a clean environment: see `parity_admin_ops`).

use super::*;

#[test]
fn routes_and_prelude() {
    for p in ["/api/admin/ccs", "/api/admin/nodes", "/api/admin/intake/delete", "/api/admin/mrn", "/api/admin/consigna"] {
        assert!(route_for(p).is_some(), "{p}");
        assert!(self_prelude(p));
    }
    for p in ["/api/admin/market", "/api/hashcod-market", "/api/admin/accounts", "/api/admin/intakes", "/l8/api/admin/ccs"] {
        assert!(route_for(p).is_none(), "{p}");
    }
}

#[test]
fn ipv6_like_inet_ntop() {
    assert_eq!(ccs_normalize_ipv6(" 2001:DB8::1 "), Ok(Some("2001:db8::1".into())));
    assert_eq!(ccs_normalize_ipv6("2001:0db8:0:0:0:0:0:1"), Ok(Some("2001:db8::1".into())));
    assert_eq!(ccs_normalize_ipv6("1:0:0:2:0:0:0:3"), Ok(Some("1:0:0:2::3".into())));
    assert_eq!(ccs_normalize_ipv6("1:0:2:0:3:0:4:0"), Ok(Some("1:0:2:0:3:0:4:0".into())));
    assert_eq!(ccs_normalize_ipv6("::"), Ok(Some("::".into())));
    assert_eq!(ccs_normalize_ipv6("::1"), Ok(Some("::1".into())));
    assert_eq!(ccs_normalize_ipv6("::ffff:102:304"), Ok(Some("::ffff:1.2.3.4".into())));
    assert_eq!(ccs_normalize_ipv6("::102:304"), Err(()));
    assert_eq!(ccs_normalize_ipv6("::1.2.3.4"), Err(()));
    assert_eq!(ccs_normalize_ipv6("fe80::1%eth0"), Ok(None));
    assert_eq!(ccs_normalize_ipv6("hello"), Ok(None));
    assert_eq!(ccs_normalize_ipv6(""), Ok(None));
}

#[test]
fn small_checks() {
    assert!(dokploy_url_ok("https://dok.example.com"));
    assert!(dokploy_url_ok("HTTPS://Dok.Example.com:3000"));
    assert!(!dokploy_url_ok("http://dok.example.com"));
    assert!(!dokploy_url_ok("https://dok.example.com:"));
    assert!(!dokploy_url_ok("https://dok.example.com:123456"));
    assert!(!dokploy_url_ok("https://"));
    assert!(uuid_lower("123e4567-e89b-12d3-a456-426614174000"));
    assert!(!uuid_lower("123E4567-e89b-12d3-a456-426614174000"));
    assert_eq!(intake_b64_len("YWJj", 3), Some(true));
    assert_eq!(intake_b64_len("YWJj", 4), Some(false));
    assert_eq!(intake_b64_len("", 4), Some(false));
    assert_eq!(intake_b64_len("YW Jj", 3), None);
    assert!(matches!(hex16("0123456789abcdef"), Step::Go(true)));
    assert!(matches!(hex16("0123456789abcdef\n"), Step::Php));
    assert!(matches!(hex16("0123456789ABCDEF"), Step::Go(false)));
}

/* ------------------------------------------------------------------ parity ------------------------------------------------------------------ */

use std::sync::Arc;

use hmac::{Hmac, Mac};
use sha2::Sha256;

use crate::core::env::Env;
use crate::core::r5_harness::{self as h, App, Php, Resp};

const ENV_VARS: &[&str] = &[
    "RAILWAY_ENVIRONMENT_ID", "RENDER", "L8_REDIS_URL", "REDIS_URL", "L8_ABUSE_GATE", "HASHCOD_SECURITY_DIR", "HASHCOD_CACHE_DIR", "SUPABASE_URL",
    "SUPABASE_ANON_KEY", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY", "L8_CORS_ORIGINS", "L8_TRUST_PROXY", "HASHCOD_DESKTOP",
    "HASHCOD_DESKTOP_ADMIN_TOKEN", "HASHCOD_STATE_DATABASE_URL", "HASHCOD_SEAL_DATABASE_URL", "L8_GATE_TRACE", "L8_AUTH_PEPPER", "L8_VAULT_MASTER_KEY",
    "HASHCOD_REQUIRE_LOGIN", "L8_DATA_ENCRYPTION_KEY", "HASHCOD_VPN_GATE", "APP_ENV", "HASHCOD_PQC_ACTION_ENFORCE", "HASHCOD_ADMIN_DUAL", "DOKPLOY_URL",
    "DOKPLOY_API_KEY", "CCS_IPV6_ROOT", "HASHCOD_APPRISE_PYTHON", "HASHCOD_SEAL_DATA_DIR", "HASHCOD_SEAL_DB", "HASHCOD_MAINTENANCE",
    "HASHCOD_NODES_FREE_GB", "HASHCOD_NODES_PRO_SERVERS",
];

#[test]
fn parity_admin_ops() {
    if !h::php_available() {
        eprintln!("php not on PATH: the PHP parity tests of the admin routes are skipped");
        return;
    }
    let exe = std::env::current_exe().unwrap();
    let mut cmd = std::process::Command::new(exe);
    cmd.args(["g2parity_", "--ignored", "--test-threads=1"]).env("G2_PARITY_CHILD", "1");
    for v in ENV_VARS {
        cmd.env_remove(v);
    }
    let out = cmd.output().unwrap();
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    assert!(out.status.success(), "PHP parity tests failed:\n{text}");
    assert!(text.contains("test result: ok") && text.contains("g2parity_"), "{text}");
}

const PEPPER: &str = "g2-parity-pepper-0123456789abcdef";

fn hmac(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut m = <Hmac<Sha256> as Mac>::new_from_slice(key).unwrap();
    m.update(data);
    m.finalize().into_bytes().to_vec()
}

fn hexs(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// A ticket as `adminIssueTicket($ip, ..., $via)` signs it.
fn ticket(ip: &str, via: &str, exp_in: i64) -> String {
    use base64::Engine;
    let key = hmac(PEPPER.as_bytes(), b"hashcod|admin-codekey-ticket|v1");
    let cred = gates::sha256_hex(b"HASHCOD1:d02c7f85eccb0e8eb63f26bda3bc82fb86a6f6e80b98c2b35ff982e07c215b5b");
    let json = format!(
        r#"{{"v":1,"ip":"{ip}","net":"38.196.115.0/24","cred":"{cred}","via":"{via}","exp":{},"nonce":"00112233445566778899aabb"}}"#,
        auth::now() + exp_in
    );
    let enc = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(json);
    let sig = hexs(&hmac(&key, enc.as_bytes()));
    format!("{enc}.{sig}")
}

struct H {
    app: App,
    php: Php,
    rt: tokio::runtime::Runtime,
    octet: std::cell::Cell<u8>,
}

/// Whether Rust must answer a request (and match PHP) or hand it to PHP.
#[derive(Clone, Copy, PartialEq)]
enum Want {
    Same,
    ToPhp,
}

fn state(env: Arc<Env>) -> State {
    use hyper_util::client::legacy::Client;
    use hyper_util::rt::TokioExecutor;
    State { upstream: "127.0.0.1:1".into(), client: Client::builder(TokioExecutor::new()).build_http(), edge: crate::core::hcs::Edge::new(), env }
}

const SUBS: &[&str] = &["ccs-ipv6", "nodes", "notify"];

impl H {
    fn new(extra: &[(&str, &str)]) -> H {
        for v in ENV_VARS {
            std::env::remove_var(v); // left by the previous test of this process
        }
        let mut app = App::new();
        let mut vars: Vec<(&str, &str)> = vec![("RAILWAY_ENVIRONMENT_ID", "g2"), ("L8_AUTH_PEPPER", PEPPER)];
        vars.extend_from_slice(extra);
        for (k, v) in &vars {
            app.set(k, v);
            std::env::set_var(k, v);
        }
        let php = app.serve("router.php");
        H { app, php, rt: tokio::runtime::Runtime::new().unwrap(), octet: std::cell::Cell::new(10) }
    }

    /// Headers of an administrator's request from a fresh address of the network (one per request: no rate limits).
    fn admin(&self, via: Option<&str>) -> Vec<(String, String)> {
        let n = self.octet.get();
        self.octet.set(n + 1);
        let ip = format!("38.196.115.{n}");
        let mut v = vec![
            ("Host".to_string(), "hashcodcodespace.dev".to_string()),
            ("Origin".into(), "https://hashcodcodespace.dev".into()),
            ("X-Forwarded-Proto".into(), "https".into()),
            ("X-L8-Railway-Real-IP".into(), ip.clone()),
            ("X-Requested-With".into(), "XMLHttpRequest".into()),
        ];
        if let Some(via) = via {
            v.push(("Cookie".into(), format!("__Host-hashcod_admin_ticket={}", ticket(&ip, via, 3600))));
        }
        v
    }

    fn files(&self) -> Vec<(String, Vec<u8>)> {
        SUBS.iter().flat_map(|s| self.app.files(s).into_iter().map(move |(p, c)| (format!("{s}/{p}"), c))).collect()
    }

    fn snapshot(&self, name: &str, restore: bool) {
        for s in SUBS {
            self.app.snapshot(s, name, restore);
        }
    }

    fn rust(&self, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8]) -> Option<Resp> {
        self.app.rust(method, target, headers, body, |ctx| {
            let st = state(ctx.env.clone());
            self.rt.block_on(async { handle(&st, ctx).await })
        })
    }

    #[track_caller]
    fn check(&self, label: &str, want: Want, method: &str, target: &str, headers: &[(String, String)], body: &str) -> Resp {
        let hs: Vec<(&str, &str)> = headers.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
        if std::env::var("G2_SHOW").is_ok() {
            let r = self.php.req(method, target, &hs, body.as_bytes());
            eprintln!("[{label}] {} {}", r.status, r.text().chars().take(160).collect::<String>());
        }
        if want == Want::ToPhp {
            // Rust first: handing over must happen before any side effect, and PHP's own effects come after
            let rust = self.rust(method, target, &hs, body.as_bytes());
            let php = self.php.req(method, target, &hs, body.as_bytes());
            assert!(rust.is_none(), "{label}: Rust answered {:?} where PHP must ({})", rust.map(|r| r.text()), php.text());
            return php;
        }
        self.snapshot("pre", false);
        let php = self.php.req(method, target, &hs, body.as_bytes());
        let php_files = self.files();
        self.snapshot("pre", true);
        let rust = self.rust(method, target, &hs, body.as_bytes());
        match want {
            Want::ToPhp => unreachable!(),
            Want::Same => {
                let rust = rust.unwrap_or_else(|| panic!("{label}: Rust handed to PHP, which answered {} {}", php.status, php.text()));
                h::assert_same(label, &php, &rust, mask);
                assert_eq!(php_files, self.files(), "{label}: data files");
            }
        }
        php
    }
}

fn mask(s: &str) -> String {
    // random values the security layer may put in cookies
    if s.starts_with("set-cookie:") {
        return h::mask_digits(&s.split(';').map(|p| p.split('=').next().unwrap_or("").to_string()).collect::<Vec<_>>().join(";"));
    }
    s.to_string()
}

fn with(mut base: Vec<(String, String)>, changes: &[(&str, Option<&str>)]) -> Vec<(String, String)> {
    for (k, v) in changes {
        base.retain(|(n, _)| !n.eq_ignore_ascii_case(k));
        if let Some(v) = v {
            base.push((k.to_string(), v.to_string()));
        }
    }
    base
}

fn child() -> bool {
    std::env::var("G2_PARITY_CHILD").is_ok()
}

#[test]
#[ignore]
fn g2parity_gate_and_reads() {
    if !child() {
        return;
    }
    let t = H::new(&[("HASHCOD_ADMIN_DUAL", "off")]);
    use Want::*;
    // the gate
    t.check("no network", Same, "GET", "/api/admin/ccs", &with(t.admin(Some("key")), &[("X-L8-Railway-Real-IP", Some("203.0.113.9"))]), "");
    t.check("other origin", Same, "GET", "/api/admin/nodes", &with(t.admin(Some("key")), &[("Origin", Some("https://evil.example"))]), "");
    t.check("no origin, GET same-origin", Same, "GET", "/api/admin/ccs", &with(t.admin(Some("key")), &[("Origin", None), ("Sec-Fetch-Site", Some("same-origin"))]), "");
    t.check("no origin, POST", Same, "POST", "/api/admin/ccs", &with(t.admin(Some("key")), &[("Origin", None), ("Sec-Fetch-Site", Some("same-origin"))]), "{}");
    t.check("no ticket: the session", ToPhp, "GET", "/api/admin/ccs", &t.admin(None), "");
    let mut forged = t.admin(Some("key"));
    forged.last_mut().unwrap().1.push('0');
    t.check("bad ticket", ToPhp, "GET", "/api/admin/ccs", &forged, "");
    let mut other_ip = t.admin(None);
    other_ip.push(("Cookie".into(), format!("__Host-hashcod_admin_ticket={}", ticket("38.196.115.250", "key", 3600))));
    t.check("ticket of another address", ToPhp, "GET", "/api/admin/ccs", &other_ip, "");
    let mut expired = t.admin(None);
    let ip = expired.iter().find(|(n, _)| n == "X-L8-Railway-Real-IP").unwrap().1.clone();
    expired.push(("Cookie".into(), format!("__Host-hashcod_admin_ticket={}", ticket(&ip, "key", -10))));
    t.check("expired ticket", ToPhp, "GET", "/api/admin/ccs", &expired, "");
    t.check("OPTIONS", Same, "OPTIONS", "/api/admin/ccs", &t.admin(None), "");

    // CCS
    t.check("ccs empty", Same, "GET", "/api/admin/ccs", &t.admin(Some("key")), "");
    let pages = t.app.app.join("data_storage/ccs-ipv6/pages");
    std::fs::create_dir_all(&pages).unwrap();
    std::fs::write(
        pages.join("index.json"),
        r#"[{"ipv6":"2001:DB8::1","dir":"2001_db8__1","hash":"0123456789012345678901234567890123456789abc","repo":"o/r","subject":"Fix ñ"},
           {"ipv6":"nope","dir":"x"},{"ipv6":5,"dir":"x"},"str",{"ipv6":"fe80:0:0:0:0:0:0:1","dir":"d","hash":12,"repo":null,"subject":true}]"#,
    )
    .unwrap();
    t.check("ccs rows", Same, "GET", "/api/admin/ccs", &t.admin(Some("codekey")), "");
    t.check("ccs rows, no forwarded proto", Same, "GET", "/api/admin/ccs", &with(t.admin(Some("key")), &[("X-Forwarded-Proto", None)]), "");
    t.check("ccs put", Same, "PUT", "/api/admin/ccs", &t.admin(Some("key")), "");
    t.check("ccs bad body", Same, "POST", "/api/admin/ccs", &t.admin(Some("key")), r#"{"command":5}"#);
    t.check("ccs list body", Same, "POST", "/api/admin/ccs", &t.admin(Some("key")), "[1]");
    t.check("ccs command", ToPhp, "POST", "/api/admin/ccs", &t.admin(Some("key")), r#"{"command":"help"}"#);

    // notify
    t.check("notify empty", Same, "GET", "/api/admin/notify", &t.admin(Some("key")), "");
    let nd = t.app.app.join("data_storage/notify");
    std::fs::create_dir_all(&nd).unwrap();
    std::fs::write(
        nd.join("destinations.json"),
        r#"[{"id":"0123456789abcdef","name":"Equipo","scheme":"tgram","fingerprint":"ab12","url":"secret","events":{"0":"consigna.qr"},"created":"2026-12-01","lastOk":true},
           {"id":"fedcba9876543210","name":"Otro","scheme":"zzz","fingerprint":"cd","events":[],"lastAt":"x","lastError":"boom/ñ"},7]"#,
    )
    .unwrap();
    let log: Vec<String> = (0..60).map(|i| format!(r#"{{"at":"2026-12-0{} 10:00","event":"test","ok":{}}}"#, i % 9, i % 2 == 0)).collect();
    std::fs::write(nd.join("log.json"), format!("[{}]", log.join(","))).unwrap();
    t.check("notify data", Same, "GET", "/api/admin/notify", &t.admin(Some("key")), "");
    t.check("notify put", Same, "PUT", "/api/admin/notify", &t.admin(Some("key")), "");
    t.check("notify no xhr", Same, "POST", "/api/admin/notify", &with(t.admin(Some("key")), &[("X-Requested-With", None)]), "{}");
    t.check("notify bad", Same, "POST", "/api/admin/notify", &t.admin(Some("key")), "nope");
    t.check("notify unknown action", Same, "POST", "/api/admin/notify", &t.admin(Some("key")), r#"{"action":"x"}"#);
    t.check("notify add", ToPhp, "POST", "/api/admin/notify", &t.admin(Some("key")), r#"{"action":"add","name":"a","url":"tgram://x/y"}"#);

    // servers and reports
    t.check("nodes empty", Same, "GET", "/api/admin/nodes", &t.admin(Some("key")), "");
    t.check("node-reports empty", Same, "GET", "/api/admin/node-reports", &t.admin(Some("key")), "");
    let nodes = t.app.app.join("data_storage/nodes");
    std::fs::write(nodes.join("report__rabcdefghijkl.json"), r#"{"id":"rabcdefghijkl","status":"open","created_at":1}"#).unwrap();
    std::fs::write(nodes.join("report__rzzzzzzzzzzzz.json"), r#"{"id":"rzzzzzzzzzzzz","status":"dismissed","created_at":2}"#).unwrap();
    t.check("nodes with reports", Same, "GET", "/api/admin/nodes", &t.admin(Some("key")), "");
    t.check("node-reports with reports", ToPhp, "GET", "/api/admin/node-reports", &t.admin(Some("key")), "");
    t.check("nodes put", Same, "PUT", "/api/admin/nodes", &t.admin(Some("key")), "");
    t.check("node get", Same, "GET", "/api/admin/node", &t.admin(Some("key")), "");
    t.check("node bad json", Same, "POST", "/api/admin/node", &t.admin(Some("key")), "{");
    t.check("node bad id", Same, "POST", "/api/admin/node", &t.admin(Some("key")), r#"{"id":"x","action":"suspend"}"#);
    t.check("node bad gb", Same, "POST", "/api/admin/node", &t.admin(Some("key")), r#"{"id":"nabcdefghij","action":"quota","gb":2.5}"#);
    t.check("node gb range", Same, "POST", "/api/admin/node", &t.admin(Some("key")), r#"{"id":"nabcdefghij","action":"quota","gb":100001}"#);
    t.check("node bad action", Same, "POST", "/api/admin/node", &t.admin(Some("key")), r#"{"id":"nabcdefghij","action":"zap"}"#);
    t.check("node suspend", ToPhp, "POST", "/api/admin/node", &t.admin(Some("key")), r#"{"id":"nabcdefghij","action":"suspend"}"#);
    t.check("node-report bad", Same, "POST", "/api/admin/node-report", &t.admin(Some("key")), r#"{"id":"rabcdefghijkl","action":"zap"}"#);
    t.check("node-report missing", Same, "POST", "/api/admin/node-report", &t.admin(Some("key")), r#"{"id":"rqqqqqqqqqqqq","action":"dismiss"}"#);
    t.check("node-report present", ToPhp, "POST", "/api/admin/node-report", &t.admin(Some("key")), r#"{"id":"rabcdefghijkl","action":"dismiss"}"#);
    std::fs::write(nodes.join("node__nabcdefghij.json"), r#"{"id":"nabcdefghij","number":1,"owner_uid":"u"}"#).unwrap();
    t.check("nodes with a server", ToPhp, "GET", "/api/admin/nodes", &t.admin(Some("key")), "");
}

#[test]
#[ignore]
fn g2parity_validation() {
    if !child() {
        return;
    }
    let t = H::new(&[("HASHCOD_ADMIN_DUAL", "off")]);
    use Want::*;
    let a = |via: &str| t.admin(Some(via));
    // intake
    t.check("intake key GET", Same, "GET", "/api/admin/intake/key", &a("key"), "");
    t.check("intake list", ToPhp, "GET", "/api/admin/intake", &a("key"), "");
    t.check("intake delete bad", Same, "POST", "/api/admin/intake/delete", &a("key"), r#"{"id":"D5-abc"}"#);
    t.check("intake delete not json", Same, "POST", "/api/admin/intake/delete", &a("key"), "x");
    t.check("intake delete ok", ToPhp, "POST", "/api/admin/intake/delete", &a("key"), r#"{"id":"D5-ABCDEFGHJKLM"}"#);
    t.check("intake key short", Same, "POST", "/api/admin/intake/key", &a("key"), r#"{"publicKey":"YWJj"}"#);
    t.check("intake key none", Same, "POST", "/api/admin/intake/key", &a("key"), "{}");
    // dokploy, unconfigured
    t.check("dokploy put", Same, "PUT", "/api/admin/dokploy", &a("key"), "");
    t.check("dokploy bad", Same, "POST", "/api/admin/dokploy", &a("key"), r#"{"op":1}"#);
    t.check("dokploy project", Same, "POST", "/api/admin/dokploy", &a("key"), r#"{"op":"project","dni":"00112345678"}"#);
    t.check("dokploy deploy", Same, "POST", "/api/admin/dokploy", &a("key"), r#"{"op":"deploy"}"#);
    t.check("dokploy delete", Same, "POST", "/api/admin/dokploy", &a("key"), r#"{"op":"delete"}"#);
    t.check("dokploy other", Same, "POST", "/api/admin/dokploy", &a("key"), r#"{"op":"zap"}"#);
    t.check("dokploy get", ToPhp, "GET", "/api/admin/dokploy", &a("key"), "");
    // search
    t.check("search get", Same, "GET", "/api/admin/search", &a("key"), "");
    t.check("search bad q", Same, "POST", "/api/admin/search", &a("key"), r#"{"q":1}"#);
    t.check("search", ToPhp, "POST", "/api/admin/search", &a("key"), r#"{"q":"hola"}"#);
    t.check("search-answer get", Same, "GET", "/api/admin/search-answer", &a("key"), "");
    t.check("search-answer bad", Same, "POST", "/api/admin/search-answer", &a("key"), "[");
    // RaaS
    t.check("raas-spend post", Same, "POST", "/api/admin/raas-spend", &a("key"), "{}");
    t.check("raas-spend get", ToPhp, "GET", "/api/admin/raas-spend", &a("key"), "");
    t.check("raas-payment get", Same, "GET", "/api/admin/raas-payment", &a("key"), "");
    t.check("raas-payment cross-site", Same, "POST", "/api/admin/raas-payment", &with(a("key"), &[("Sec-Fetch-Site", Some("cross-site"))]), "{}");
    t.check("raas-payment http origin", Same, "POST", "/api/admin/raas-payment", &with(a("key"), &[("X-Forwarded-Proto", None)]), "{}");
    t.check("raas-payment bad", Same, "POST", "/api/admin/raas-payment", &a("key"), "1");
    t.check("raas-payment bad id", Same, "POST", "/api/admin/raas-payment", &a("key"), r#"{"id":"nope"}"#);
    t.check("raas-payment ok", ToPhp, "POST", "/api/admin/raas-payment", &a("key"), r#"{"id":"123E4567-E89B-12D3-A456-426614174000","action":"add"}"#);
    t.check("raas-prices put", Same, "PUT", "/api/admin/raas-prices", &a("key"), "");
    t.check("raas-prices bad", Same, "POST", "/api/admin/raas-prices", &a("key"), r#"{"key":"1-1"}"#);
    t.check("raas-prices bad usd", Same, "POST", "/api/admin/raas-prices", &a("key"), r#"{"key":"1-1","usd":"1"}"#);
    t.check("raas-prices unknown", Same, "POST", "/api/admin/raas-prices", &a("key"), r#"{"key":"zz","usd":1}"#);
    t.check("raas-prices ok", ToPhp, "POST", "/api/admin/raas-prices", &a("key"), r#"{"key":"1-1","usd":null}"#);
    t.check("raas-prices get", ToPhp, "GET", "/api/admin/raas-prices", &a("key"), "");
    // MRN and mini networks
    t.check("mrn put", Same, "PUT", "/api/admin/mrn", &a("key"), "");
    t.check("mrn no xhr", Same, "POST", "/api/admin/mrn", &with(a("key"), &[("X-Requested-With", Some("fetch"))]), "{}");
    t.check("mrn bad", Same, "POST", "/api/admin/mrn", &a("key"), "");
    t.check("mrn envelope", Same, "POST", "/api/admin/mrn", &a("key"), r#"{"action":"envelope","id":"zz"}"#);
    t.check("mrn rag-delete", Same, "POST", "/api/admin/mrn", &a("key"), r#"{"action":"rag-delete","id":5}"#);
    t.check("mrn other", Same, "POST", "/api/admin/mrn", &a("key"), r#"{"action":["x"]}"#);
    t.check("mrn delete", ToPhp, "POST", "/api/admin/mrn", &a("key"), r#"{"action":"delete","id":"0123456789abcdef"}"#);
    t.check("mrn get", ToPhp, "GET", "/api/admin/mrn", &a("key"), "");
    t.check("minired bad id", Same, "GET", "/api/admin/minired?id=nope", &a("key"), "");
    t.check("minired empty id", Same, "GET", "/api/admin/minired?id", &a("key"), "");
    t.check("minired list", ToPhp, "GET", "/api/admin/minired?owner=x", &a("key"), "");
    t.check("minired put", Same, "PUT", "/api/admin/minired", &a("key"), "");
    t.check("minired same-site", Same, "POST", "/api/admin/minired", &with(a("key"), &[("Sec-Fetch-Site", Some("Same-Site"))]), "{}");
    t.check("minired bad", Same, "POST", "/api/admin/minired", &a("key"), r#"{"action":"assign","id":"123e4567-e89b-12d3-a456-426614174000","owner":1,"email":"a"}"#);
    t.check("minired ok", ToPhp, "POST", "/api/admin/minired", &a("key"), r#"{"action":"assign","id":"123e4567-e89b-12d3-a456-426614174000","owner":"o","email":"a"}"#);
    // DGII, Consigna, inbox
    t.check("dgii get", Same, "GET", "/api/admin/dgii-listado", &a("key"), "");
    t.check("dgii no xhr", Same, "POST", "/api/admin/dgii-listado", &with(a("key"), &[("X-Requested-With", None)]), "{}");
    t.check("dgii bad", Same, "POST", "/api/admin/dgii-listado", &a("key"), "true");
    t.check("dgii ok", ToPhp, "POST", "/api/admin/dgii-listado", &a("key"), r#"{"action":"status"}"#);
    t.check("consigna put", Same, "PUT", "/api/admin/consigna", &a("key"), "");
    t.check("consigna bad", Same, "POST", "/api/admin/consigna", &a("key"), "null");
    t.check("consigna other", Same, "POST", "/api/admin/consigna", &a("key"), r#"{"action":"zap"}"#);
    t.check("consigna begin", ToPhp, "POST", "/api/admin/consigna", &a("key"), r#"{"action":"begin","item":{}}"#);
    t.check("inbox get", Same, "GET", "/api/admin/inbox-send", &a("key"), "");
    t.check("inbox begin no item", Same, "POST", "/api/admin/inbox-send", &a("key"), r#"{"action":"begin","item":"x"}"#);
    t.check("inbox other", Same, "POST", "/api/admin/inbox-send", &a("key"), r#"{"action":"zap"}"#);
    t.check("inbox chunk", ToPhp, "POST", "/api/admin/inbox-send", &a("key"), r#"{"action":"chunk"}"#);
}

#[test]
#[ignore]
fn g2parity_dokploy_configured() {
    if !child() {
        return;
    }
    let t = H::new(&[("HASHCOD_ADMIN_DUAL", "off"), ("DOKPLOY_URL", "https://dokploy.example.test/"), ("DOKPLOY_API_KEY", "k")]);
    use Want::*;
    t.check("project bad dni", Same, "POST", "/api/admin/dokploy", &t.admin(Some("key")), r#"{"op":"project","dni":"123"}"#);
    t.check("create bad dni", Same, "POST", "/api/admin/dokploy", &t.admin(Some("key")), r#"{"op":"create","dni":12345678901}"#);
    t.check("stop bad app", Same, "POST", "/api/admin/dokploy", &t.admin(Some("key")), r#"{"op":"stop","dni":"00112345678","applicationId":"a b"}"#);
    t.check("project", ToPhp, "POST", "/api/admin/dokploy", &t.admin(Some("key")), r#"{"op":"project","dni":"00112345678"}"#);
}

#[test]
#[ignore]
fn g2parity_dual_entry() {
    if !child() {
        return;
    }
    let t = H::new(&[]);
    use Want::*;
    // no constancias database: PHP would create it
    t.check("no database", ToPhp, "GET", "/api/admin/ccs", &t.admin(Some("key")), "");
    // a database as PHP leaves it, with no passkey and admin-dual.json in step
    let dir = t.app.app.join("data_storage/constancia");
    std::fs::create_dir_all(&dir).unwrap();
    let conn = rusqlite::Connection::open(dir.join("constancias.sqlite")).unwrap();
    let _: String = conn.query_row("PRAGMA journal_mode=WAL", [], |r| r.get(0)).unwrap();
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS counters (year INTEGER PRIMARY KEY, last INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS constancias (number TEXT PRIMARY KEY);
         CREATE TABLE IF NOT EXISTS ledger (seq INTEGER PRIMARY KEY AUTOINCREMENT, entry_json TEXT NOT NULL, prev_hash TEXT NOT NULL, entry_hash TEXT NOT NULL, created_at INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS unlock_attempts (ip_hash TEXT NOT NULL, at INTEGER NOT NULL);
         CREATE TRIGGER IF NOT EXISTS ledger_no_update BEFORE UPDATE ON ledger BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
         CREATE TRIGGER IF NOT EXISTS ledger_no_delete BEFORE DELETE ON ledger BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
         CREATE TABLE IF NOT EXISTS admin_passkeys (id TEXT PRIMARY KEY, public_key_pem TEXT NOT NULL, sign_count BIGINT NOT NULL DEFAULT 0, label TEXT NOT NULL, created_at BIGINT NOT NULL, last_used_at BIGINT NOT NULL DEFAULT 0);
         CREATE TABLE IF NOT EXISTS admin_nonces (nonce TEXT PRIMARY KEY, expires_at BIGINT NOT NULL);
         CREATE TABLE IF NOT EXISTS admin_audit (seq BIGINT PRIMARY KEY, at BIGINT NOT NULL, event TEXT NOT NULL, data TEXT NOT NULL, prev TEXT NOT NULL, hash TEXT NOT NULL, mac TEXT NOT NULL);
         INSERT INTO ledger (entry_json, prev_hash, entry_hash, created_at) VALUES ('{}', 'x', 'y', 1);",
    )
    .unwrap();
    // admin-dual.json missing (the first request wrote it): PHP writes it again
    let _ = std::fs::remove_file(t.app.app.join("data_storage/security/admin-dual.json"));
    t.check("dual state unknown", ToPhp, "GET", "/api/admin/ccs", &t.admin(Some("key")), "");
    assert!(t.app.app.join("data_storage/security/admin-dual.json").is_file(), "PHP wrote admin-dual.json");
    t.check("not armed: key ticket", Same, "GET", "/api/admin/ccs", &t.admin(Some("key")), "");
    t.check("not armed: action", Same, "POST", "/api/admin/dokploy", &t.admin(Some("key")), r#"{"op":"delete"}"#);
    // a passkey enrolled: only a "dual" ticket opens; the per-action proof is PHP's
    conn.execute("INSERT INTO admin_passkeys (id, public_key_pem, label, created_at) VALUES ('p1', 'pem', 'llave', 1)", []).unwrap();
    t.check("armed, state stale", ToPhp, "GET", "/api/admin/ccs", &t.admin(Some("dual")), "");
    t.check("armed: dual ticket", Same, "GET", "/api/admin/ccs", &t.admin(Some("dual")), "");
    t.check("armed: key ticket", ToPhp, "GET", "/api/admin/ccs", &t.admin(Some("key")), "");
    t.check("armed: action proof", ToPhp, "POST", "/api/admin/dokploy", &t.admin(Some("dual")), r#"{"op":"delete"}"#);
    t.check("armed: no action", Same, "POST", "/api/admin/dokploy", &t.admin(Some("dual")), r#"{"op":"zap"}"#);
}
