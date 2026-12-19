//! The first page's template against mldsa-access.php, and parity tests of entry_pages.rs against the real PHP app
//! (`platform_period::harness`): router.php for every page, railway-router.php for the landing on Railway.

use std::cell::Cell;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

use serde_json::json;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use super::super::platform_period::harness::*;
use super::super::Fut;
use crate::core::entry_page::{self as ep, BODY_PREFIX, MARK, MUTABLE, POLICY_FOOTER};
use crate::core::{Ctx, Step};
use crate::State;

thread_local! {
    static RAILWAY: Cell<Option<bool>> = const { Cell::new(None) };
}

/// The Railway setting the handler sees in this test thread (the process environment is shared by every test).
pub fn railway_override() -> Option<bool> {
    RAILWAY.with(Cell::get)
}

fn repo() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().to_path_buf()
}

/* ------------------------------------------------------------ the template ------------------------------------------------------------ */

/// The PHP files the template is generated from (their digests go to entry_gate.sources).
const SOURCES: &[&str] = &["mldsa-access.php", "entry-assets.php", "l8-html.php", "platform-version-lib.php"];

/// What mldsa-access.php prints for `mldsaGateHtml('/', true)` today, turned into the template (markers where the
/// request or the files decide), and the sources file. `None` without PHP.
fn generate() -> Option<(String, String)> {
    if !php_available() {
        return None;
    }
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path();
    for e in std::fs::read_dir(repo()).unwrap().flatten() {
        let p = e.path();
        if p.is_file() && p.extension().is_some_and(|x| x == "php") {
            std::fs::copy(&p, app.join(p.file_name().unwrap())).unwrap();
        }
    }
    // Every mutable asset exists with its own content, so each gets its own digest in the output.
    for m in MUTABLE {
        let path = app.join(m.trim_start_matches('/'));
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, format!("asset {m}")).unwrap();
    }
    std::fs::create_dir_all(app.join("data_storage")).unwrap();
    std::fs::write(
        app.join("gen.php"),
        "<?php\n$_SERVER['HTTP_HOST'] = 'example.com';\n$_SERVER['REQUEST_URI'] = '/';\n$_SERVER['REQUEST_METHOD'] = 'GET';\nrequire __DIR__ . '/l8-html.php';\nrequire_once __DIR__ . '/mldsa-access.php';\necho mldsaGateHtml('/', true);\n",
    )
    .unwrap();
    let out = Command::new("php")
        .args(["-d", "display_errors=stderr", "gen.php"])
        .current_dir(app)
        .env_clear()
        .env("PATH", std::env::var("PATH").unwrap_or_default())
        .env("L8_ACCESS_GATE_COOKIE_SECRET", KEY)
        .env("HASHCOD_VERSION_FILE", app.join("no-version.json"))
        .stderr(Stdio::inherit())
        .output()
        .unwrap();
    assert!(out.status.success(), "php failed");
    let mut html = String::from_utf8(out.stdout).unwrap();
    assert!(!html.contains(MARK));
    for m in MUTABLE {
        let digest = crate::core::gates::sha256_hex(format!("asset {m}").as_bytes());
        for sep in ["&amp;", "?"] {
            html = html.replace(&format!("{sep}hash={digest}"), &format!("{MARK}H{m}|{sep}{MARK}"));
        }
        assert!(!html.contains(&digest));
    }
    let body_at = html.find("<body").unwrap() + "<body".len();
    let body_end = body_at + html[body_at..].find('>').unwrap();
    let attrs = html[body_at..body_end].to_string();
    assert!(attrs.starts_with(BODY_PREFIX), "body attributes changed: {attrs}");
    assert!(attrs.ends_with(" data-hashcod-period-required=\"1\""), "body attributes changed: {attrs}");
    html.replace_range(body_at..body_end + 1, &format!("{MARK}B{MARK}>{MARK}V{MARK}"));
    assert_eq!(html.matches(POLICY_FOOTER).count(), 1, "the policy footer changed");
    html = html.replace(POLICY_FOOTER, &format!("{MARK}F{MARK}"));
    let sources: String = SOURCES.iter().map(|f| format!("{}  {f}\n", crate::core::gates::sha256_hex(&std::fs::read(repo().join(f)).unwrap()))).collect();
    Some((html, sources))
}

/// `HASHCOD_REGEN_ENTRY_GATE=1 cargo test regenerate_entry_gate_template` rewrites the template from the PHP source.
#[test]
fn regenerate_entry_gate_template() {
    if std::env::var("HASHCOD_REGEN_ENTRY_GATE").as_deref() != Ok("1") {
        return;
    }
    let (html, sources) = generate().expect("php is needed to regenerate the template");
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/core");
    std::fs::write(dir.join("entry_gate.html"), html).unwrap();
    std::fs::write(dir.join("entry_gate.sources"), sources).unwrap();
}

#[test]
fn entry_gate_template_is_current() {
    if std::env::var("HASHCOD_REGEN_ENTRY_GATE").as_deref() == Ok("1") {
        return;
    }
    let Some((html, sources)) = generate() else { return };
    assert_eq!(sources, ep::GATE_SOURCES, "mldsa-access.php or its libraries changed: regenerate the template (see entry_page.rs)");
    assert!(html == ep::GATE_TEMPLATE, "the first page's markup changed: regenerate the template (see entry_page.rs)");
    assert!(ep::sources_ok(&repo()));
}

#[test]
fn hatch_page_sources_are_the_reviewed_ones() {
    for (file, digest) in super::HATCH_PAGE_SOURCES {
        assert_eq!(crate::core::gates::sha256_hex(&std::fs::read(repo().join(file)).unwrap()), *digest, "{file} changed: review share_page_html and update its digest");
    }
    assert!(super::share_shell(&repo()).is_some());
}

#[test]
fn literals_and_slugs() {
    let lits = super::literal_paths(b"if ($uri === '/figcraft' || $uri === \"/docs/\" || preg_match('~^/c/([A-Z]+)~', $u)) x('/'); y('/api/x');");
    assert_eq!(lits, vec!["/api/", "/c/", "/docs/", "/figcraft"]);
    assert!(super::claimed_by_router(&repo(), "/jupyter"));
    assert!(super::claimed_by_router(&repo(), "/ninjatrader8/"));
    assert!(super::claimed_by_router(&repo(), "/privacy"));
    assert!(super::claimed_by_router(&repo(), "/docs"));
    assert!(!super::claimed_by_router(&repo(), "/mi-tablet"));
    assert_eq!(super::slug_of("/mi-tablet/"), Some("mi-tablet".into()));
    assert_eq!(super::slug_of("/-x"), None);
    assert_eq!(super::classify("/l8x"), Some(super::Page::Share("l8x".into())));
    assert!(super::self_prelude("/"));
    assert!(super::self_prelude("/l8/index.php"));
    assert!(!super::self_prelude("/validar")); // public_paths answers it first
    assert!(!super::self_prelude("//x"));
}

#[test]
fn php_template_parser() {
    let parts = super::parse_php_template("<?php\nheader('Cache-Control: no-store');\nheader('X-Robots-Tag: noindex, nofollow');\nheader('Referrer-Policy: no-referrer');\nheader(\"Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'\");\n?>\n<p>x</p>\n").unwrap();
    assert_eq!(parts, vec![super::Part::Code(super::Block::AdminSetupHead), super::Part::Text("<p>x</p>\n".into())]);
    assert!(super::parse_php_template("<?php echo 1; ?>").is_none());
    assert!(super::parse_php_template(&std::fs::read_to_string(repo().join("gateway.php")).unwrap()).is_some());
    assert!(super::parse_php_template(&std::fs::read_to_string(repo().join("admin-device-setup.php")).unwrap()).is_some());
    assert_eq!(super::escape_script_close("a</SCRIPT>b</script"), "a<\\/script>b<\\/script");
}

#[test]
fn diff_like_php() {
    let rows = super::diff_lines("a\nb\nc", "a\nx\nc\nd");
    let got: Vec<(String, Option<usize>, Option<usize>)> = rows.iter().map(|r| (format!("{}:{}", r.kind, r.text), r.old, r.new)).collect();
    assert_eq!(
        got,
        vec![
            ("unchanged:a".into(), Some(1), Some(1)),
            ("remove:b".into(), Some(2), None),
            ("add:x".into(), None, Some(2)),
            ("unchanged:c".into(), Some(3), Some(3)),
            ("add:d".into(), None, Some(4)),
        ]
    );
}

/* ------------------------------------------------------------ parity ------------------------------------------------------------ */

/// What `routes::answer` does for these paths: no prelude (`self_prelude`), then the handler.
fn piped<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        let Some(route) = super::super::route_for(&ctx.path) else { return Step::Php };
        assert!(super::super::self_prelude(&ctx.path), "{} must run its own prelude", ctx.path);
        (route.handler)(state, ctx).await
    })
}

fn copy(pair: &Pair, rel: &str) {
    if let Ok(bytes) = std::fs::read(repo().join(rel)) {
        pair.put(rel, &bytes);
    }
}

/// The body with the CSP nonce masked, gunzipped when it was compressed.
fn normalized(r: &Resp) -> Resp {
    let csp = r.headers.iter().find(|(n, _)| n == "content-security-policy").map(|(_, v)| v.clone()).unwrap_or_default();
    let nonce = csp.split("'nonce-").nth(1).and_then(|s| s.split('\'').next()).unwrap_or("").to_string();
    let mut body = r.body.clone();
    if r.headers.iter().any(|(n, v)| n == "content-encoding" && v == "gzip") {
        let mut out = Vec::new();
        flate2::read::GzDecoder::new(&body[..]).read_to_end(&mut out).unwrap();
        body = out;
    }
    if !nonce.is_empty() {
        body = String::from_utf8_lossy(&body).replace(&nonce, "<NONCE>").into_bytes();
    }
    // Pages that replace the CSP header still print the request's nonce.
    let mut text = String::from_utf8_lossy(&body).into_owned();
    let mut from = 0;
    while let Some(i) = text[from..].find(" nonce=\"").map(|i| i + from) {
        let start = i + " nonce=\"".len();
        let Some(len) = text[start..].find('"') else { break };
        if len == 24 {
            text.replace_range(start..start + len, "<NONCE>");
        }
        from = start;
    }
    if text.as_bytes() != body.as_slice() && std::str::from_utf8(&body).is_ok() {
        body = text.into_bytes();
    }
    // The page prints the clock (data-hashcod-period-now).
    let text = String::from_utf8_lossy(&body).into_owned();
    let masked = match text.find("data-hashcod-period-now=\"") {
        Some(i) => {
            let start = i + "data-hashcod-period-now=\"".len();
            let end = start + text[start..].find('"').unwrap();
            format!("{}<NOW>{}", &text[..start], &text[end..])
        }
        None => text,
    };
    Resp { status: r.status, headers: r.headers.clone(), body: if masked.as_bytes() == body.as_slice() { body } else { masked.into_bytes() } }
}

async fn both(pair: &Pair, case: &str, method: &str, target: &str, headers: &[(&str, &str)], out: &mut Vec<String>) -> Option<Resp> {
    let php = pair.php(method, target, headers, b"").await;
    let rust = pair.rust(piped, method, target, headers, b"").await;
    check(case, &php, rust.as_ref(), &pair.secret(), out);
    rust
}

fn check(case: &str, php: &Resp, rust: Option<&Resp>, secret: &crate::seal::Secret, out: &mut Vec<String>) {
    match rust {
        Some(r) => {
            if let Err(e) = compare(&normalized(php), &normalized(r), secret) {
                out.push(format!("[{case}] {e}"));
            }
        }
        None => out.push(format!("[{case}] Rust handed the request to PHP (PHP answered {})", php.status)),
    }
}

fn setup(pair: &Pair) {
    for m in MUTABLE {
        copy(pair, m.trim_start_matches('/'));
    }
    copy(pair, "version.json");
    copy(pair, "components/pqc-action-runtime.js");
}

fn hdr(base: &[(String, String)], extra: &[(&str, &str)]) -> Vec<(String, String)> {
    let mut v = base.to_vec();
    v.extend(extra.iter().map(|(k, val)| (k.to_string(), val.to_string())));
    v
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn entry_parity_router() {
    let Some(guard) = quiet_env().await else { return };
    let pair = Pair::new(&[]).await;
    setup(&pair);
    RAILWAY.with(|c| c.set(Some(false)));
    let secret = pair.secret();
    let version = policy_version();
    let mut out = Vec::new();
    let b = browser("10.62.0.1");
    let consent = consent_cookie(&secret, &version);
    let now = crate::core::auth::now();
    let period = period_cookie(&secret, &[]);
    let pro = period_cookie(&secret, &[("proExpiresAt", json!(now + 9000)), ("trialEndsAt", json!(now + 500))]);
    let expired = period_cookie(&secret, &[("expiresAt", json!(now - 5))]);
    let auth = auth_cookie(&secret, &[]);
    let cookie_sets: Vec<(&str, String)> = vec![
        ("anon", String::new()),
        ("consent", consent.clone()),
        ("period", format!("{consent}; {period}")),
        ("pro trial", format!("{consent}; {pro}")),
        ("expired", format!("{consent}; {expired}")),
        ("signed in", format!("{consent}; {period}; {auth}")),
        ("guest", format!("{}; {consent}", guest_cookie(&secret, now + 3600))),
        ("bad period", "hashcod_platform_period_v1=garbage".into()),
    ];
    for (name, cookie) in &cookie_sets {
        let h = if cookie.is_empty() { b.clone() } else { hdr(&b, &[("Cookie", cookie)]) };
        both(&pair, &format!("root {name}"), "GET", "/", &refs(&h), &mut out).await;
    }
    let cases: &[(&str, &str, &str)] = &[
        ("index.php", "GET", "/index.php?x=1"),
        ("index.html", "GET", "/index.html"),
        ("l8", "GET", "/l8"),
        ("l8 slash", "GET", "/l8/"),
        ("l8-codespace index", "GET", "/l8-codespace/index.html"),
        ("404.html", "GET", "/404.html"),
        ("root HEAD", "HEAD", "/"),
        ("root POST", "POST", "/"),
        ("root OPTIONS", "OPTIONS", "/"),
        ("root TRACE", "TRACE", "/"),
        ("privacy slash", "GET", "/privacy/"),
        ("privacy php", "GET", "/privacy.php?a=b&c"),
        ("politica", "GET", "/politica"),
        ("politica l8", "GET", "/L8/politica-de-privacidad/"),
        ("politica OPTIONS", "OPTIONS", "/politica/"),
        ("admin setup", "GET", "/admin-device-setup"),
        ("admin setup php", "GET", "/admin-device-setup.php"),
        ("gateway no period", "GET", "/gateway"),
    ];
    for (case, method, target) in cases {
        both(&pair, case, method, target, &refs(&b), &mut out).await;
    }
    let gz = hdr(&b, &[("Accept-Encoding", "gzip, deflate")]);
    both(&pair, "root gzip", "GET", "/", &refs(&gz), &mut out).await;
    let deflate = hdr(&b, &[("Accept-Encoding", "deflate")]);
    both(&pair, "admin setup deflate", "GET", "/admin-device-setup", &refs(&deflate), &mut out).await;
    let gw = hdr(&b, &[("Cookie", &format!("{consent}; {pro}"))]);
    both(&pair, "gateway pro", "GET", "/gateway.php", &refs(&gw), &mut out).await;
    let gw = hdr(&b, &[("Cookie", &format!("{consent}; {period}"))]);
    both(&pair, "gateway free", "GET", "/gateway", &refs(&gw), &mut out).await;

    // Shared tablets.
    pair.put("data_storage/hatch-share/mi-tablet.json", br#"{"code":"a\nb <b>\n\nc","oldCode":"a\nc\nd","lang":"js","filename":"app.js","label":"Mi \"tablet\"","ownerUid":"x","createdAt":"2026-12-19T10:00:00Z"}"#);
    pair.put("data_storage/hatch-share/same.json", br#"{"code":"x","createdAt":"hoy"}"#);
    pair.put("data_storage/hatch-share/pila.json", serde_json::to_vec(&json!({"version": 1, "kind": "tust", "files": [{"id": "a1", "filename": "uno.py", "label": "Uno", "lang": "python", "code": "print('<hola>')\n".repeat(30)}, {"id": "b2", "filename": "dos.rs", "label": "", "lang": "", "code": "fn main() {}"}], "label": "Mi pila", "ownerUid": null, "createdAt": "2026-12-19"})).unwrap().as_slice());
    pair.put("data_storage/hatch-share/bad-tust.json", br#"{"version":1,"kind":"tust","files":"no","label":"L","code":"z"}"#);
    for (case, target) in [("share", "/mi-tablet"), ("share slash", "/mi-tablet/"), ("share same", "/same"), ("share tust", "/pila"), ("share bad tust", "/bad-tust"), ("share l8", "/l8/same")] {
        both(&pair, case, "GET", target, &refs(&b), &mut out).await;
    }
    both(&pair, "share HEAD", "HEAD", "/same", &refs(&b), &mut out).await;
    // Missing shares, router paths, files of the app: PHP.
    for target in ["/no-such-share", "/ninjatrader8", "/components", "/privacy", "/review-scientific-article"] {
        if pair.rust(piped, "GET", target, &refs(&b), b"").await.is_some() {
            out.push(format!("[{target}] Rust answered a path it must leave to PHP"));
        }
    }
    guard.finish(out);
}

/// railway-router.php in front of router.php, as production runs it.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn entry_parity_railway() {
    let Some(guard) = quiet_env().await else { return };
    let pair = Pair::new(&[]).await;
    setup(&pair);
    RAILWAY.with(|c| c.set(Some(true)));
    let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let mut child = Command::new("php")
        .args(["-d", "display_errors=0", "-d", "expose_php=0", "-S", &format!("127.0.0.1:{port}"), "railway-router.php"])
        .current_dir(&pair.php_app)
        .env_clear()
        .env("PATH", std::env::var("PATH").unwrap_or_default())
        .env("L8_ACCESS_GATE_COOKIE_SECRET", KEY)
        .env("HASHCOD_SHARED_CLOUD_URL", &pair.edge.url)
        .env("RAILWAY_ENVIRONMENT_ID", "test-env")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    for _ in 0..400 {
        if std::net::TcpStream::connect(("127.0.0.1", port)).is_ok() {
            break;
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    let secret = pair.secret();
    let consent = consent_cookie(&secret, &policy_version());
    let mut out = Vec::new();
    let b = browser("10.62.0.2");
    let c = hdr(&b, &[("Cookie", &consent)]);
    let gz = hdr(&b, &[("Accept-Encoding", "gzip")]);
    for (case, method, target, h) in [
        ("railway root", "GET", "/", &b),
        ("railway index.php", "GET", "/index.php", &b),
        ("railway l8 index.html", "POST", "/l8/index.html", &b),
        ("railway consent", "GET", "/", &c),
        ("railway gzip", "GET", "/", &gz),
        ("railway HEAD", "HEAD", "/", &b),
        ("railway TRACE", "TRACE", "/", &b),
    ] {
        let php = raw_request(port, method, target, &refs(h)).await;
        let rust = pair.rust(piped, method, target, &refs(h), b"").await;
        check(case, &php, rust.as_ref(), &secret, &mut out);
    }
    let _ = child.kill();
    let _ = child.wait();
    guard.finish(out);
}

async fn raw_request(port: u16, method: &str, target: &str, headers: &[(&str, &str)]) -> Resp {
    let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    let mut head = format!("{method} {target} HTTP/1.1\r\nConnection: close\r\n");
    for (k, v) in headers {
        head.push_str(&format!("{k}: {v}\r\n"));
    }
    if method == "POST" {
        head.push_str("Content-Length: 0\r\n");
    }
    head.push_str("\r\n");
    stream.write_all(head.as_bytes()).await.unwrap();
    let mut raw = Vec::new();
    tokio::time::timeout(Duration::from_secs(30), stream.read_to_end(&mut raw)).await.unwrap().unwrap();
    let end = raw.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
    let head = String::from_utf8_lossy(&raw[..end]).into_owned();
    let mut lines = head.split("\r\n");
    let status = lines.next().unwrap().split(' ').nth(1).unwrap().parse().unwrap();
    let headers = lines
        .filter_map(|l| l.split_once(':'))
        .map(|(n, v)| (n.trim().to_ascii_lowercase(), v.trim().to_string()))
        .filter(|(n, _)| !["host", "date", "connection", "x-powered-by"].contains(&n.as_str()))
        .collect();
    Resp { status, headers, body: raw[end + 4..].to_vec() }
}
