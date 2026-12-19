//! The main screen's activity cards, moved from PHP:
//! - `POST /api/platform-visits` (platform-visits-api.php): counts today's visit and adds the day's journal entry;
//! - `GET /api/platform-journal` (platform-journal-api.php): the signed daily journal;
//! - `GET /api/platform-peak` (platform-peak-api.php): the «Horas pico» card;
//! - `GET|POST /api/platform-habit` (platform-habit-api.php): «Tu hora en Hashcod».
//!
//! router.php dispatches these four before the period guard, with `$_SERVER['REQUEST_URI']` rewritten to
//! `/api/admin-device/status` before the API file runs. Nothing in the API files reads the URI; what the rewrite changes
//! is `securityBootstrap('api')`: it takes the Windows Hello branch, i.e. the `admin_device_status` bucket (180 a minute
//! per IP) instead of the general `api_global`/`api_ip_burst` limits, and skips the reputation challenge. The handlers
//! rewrite `ctx.path` the same way before calling `security::bootstrap`.
//!
//! Every condition under which PHP's answer cannot be reproduced exactly (shared PostgreSQL store, a secret only PHP
//! reads, a data file PHP did not write itself, a time zone chrono-tz lacks...) is checked before the first side effect
//! (the bootstrap's rate counters), and answers `Step::Php`.

use serde_json::{json, Map, Value};

use super::{Fut, Route};
use crate::core::{auth, habit, hcs, journal, peak_report, security, visits, Ctx, Reply, Step};
use crate::{step, State};

const VISITS: &str = "/api/platform-visits";
const JOURNAL: &str = "/api/platform-journal";
const PEAK: &str = "/api/platform-peak";
const HABIT: &str = "/api/platform-habit";

pub fn route_for(path: &str) -> Option<Route> {
    let handler: for<'a> fn(&'a State, &'a mut Ctx) -> Fut<'a> = match path {
        VISITS => visits_handle,
        JOURNAL => journal_handle,
        PEAK => peak_handle,
        HABIT => habit_handle,
        _ => return None,
    };
    Some(Route { handler, max_body: hcs::MAX_BODY })
}

const SAME_ORIGIN: &str = "Same-origin request required.";
const TOO_MANY: &str = "Demasiados intentos. Espera un minuto.";

fn json_reply(ctx: &mut Ctx, payload: &Value, status: u16) -> Reply {
    std::mem::take(&mut ctx.out).hcs_json(payload, status)
}

fn fail(ctx: &mut Ctx, error: &str, status: u16) -> Reply {
    json_reply(ctx, &json!({"ok": false, "error": error}), status)
}

fn ok_with(ctx: &mut Ctx, head: Value, rest: Map<String, Value>) -> Reply {
    let mut payload = match head {
        Value::Object(m) => m,
        _ => Map::new(),
    };
    for (k, v) in rest {
        payload.entry(k).or_insert(v); // PHP's array `+`: the left side's keys win
    }
    json_reply(ctx, &Value::Object(payload), 200)
}

/// The method, `mldsaOriginAllowed()` and `Sec-Fetch-Site: cross-site` checks every one of these API files starts with.
fn entry_checks(ctx: &mut Ctx, methods: &[&str], method_error: &str) -> Step<()> {
    if !methods.contains(&ctx.method.as_str()) {
        return Step::Halt(fail(ctx, method_error, 405));
    }
    if !auth::origin_allowed(ctx) {
        return Step::Halt(fail(ctx, SAME_ORIGIN, 403));
    }
    if ctx.header("sec-fetch-site").as_deref() == Some("cross-site") {
        return Step::Halt(fail(ctx, SAME_ORIGIN, 403));
    }
    Step::Go(())
}

/// `securityBootstrap('api')` as router.php runs it for these routes (REQUEST_URI rewritten), then the route's own
/// `securityRateAllowSliding($bucket, $limit, 60)`.
fn bootstrap_and_rate(ctx: &mut Ctx, bucket: &str, limit: u32) -> Step<()> {
    ctx.path = "/api/admin-device/status".to_string();
    step!(security::bootstrap(ctx, "api"));
    let rate = step!(security::rate_allow_sliding(ctx, bucket, limit, 60, None));
    if !rate.allowed {
        return Step::Halt(fail(ctx, TOO_MANY, 429));
    }
    Step::Go(())
}

// ---------------------------------------------------------------------------------------------------------------------
// POST /api/platform-visits

fn visits_handle<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move { visits_run(ctx) })
}

fn visits_run(ctx: &mut Ctx) -> Step<Reply> {
    step!(entry_checks(ctx, &["POST"], "Method not allowed."));
    if crate::core::env::shared_kv_enabled() {
        return Step::Php; // pjAppend would write to the shared PostgreSQL store
    }
    let env = ctx.env.clone();
    let app = &env.app_dir;
    let key = journal::mac_key(&step!(auth::access_secret(&env)));
    let visitor_peek = step!(auth::visitor_id(&mut journal::scratch(ctx)));
    if !visits::readable(app, &visitor_peek) || journal::entries(app, &step!(journal::peek_owner(ctx))).is_none() {
        return Step::Php;
    }

    step!(bootstrap_and_rate(ctx, "platform_visits_record", 30));
    let visitor = step!(auth::visitor_id(ctx));
    let t = auth::now();
    let today = auth::client_day(ctx, t);
    let cutoff = auth::client_day(ctx, t - visits::WEEKS * 7 * 86400);
    let days = visits::record(app, &visitor, &today, &cutoff);
    // The journal's daily entry: pjOwner() runs platformVisitorId() again, which issues a second new cookie when the
    // browser came without a valid one ($_COOKIE does not see the first), exactly as PHP does.
    let journal_day = auth::client_day(ctx, auth::now());
    let session = step!(auth::auth_session(ctx));
    let owner = step!(journal::owner(ctx, session.as_ref()));
    journal::append_visit(app, &key, &owner, &journal_day, auth::now());

    let entries: Vec<Value> = days.into_iter().filter(|(d, _)| visits::is_date(d)).map(|(date, count)| json!({"date": date, "count": count})).collect();
    Step::Go(json_reply(ctx, &json!({"ok": true, "entries": entries}), 200))
}

// ---------------------------------------------------------------------------------------------------------------------
// GET /api/platform-journal

fn journal_handle<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move { journal_run(ctx) })
}

fn journal_run(ctx: &mut Ctx) -> Step<Reply> {
    step!(entry_checks(ctx, &["GET"], "La bitácora solo se lee: no se puede modificar ni borrar."));
    if crate::core::env::shared_kv_enabled() {
        return Step::Php;
    }
    let env = ctx.env.clone();
    let app = &env.app_dir;
    let key = journal::mac_key(&step!(auth::access_secret(&env)));
    let owner_peek = step!(journal::peek_owner(ctx));
    let tz = auth::client_time_zone(ctx);
    let Some((pre_entries, pre_head)) = journal::entries(app, &owner_peek) else { return Step::Php };
    let Some(pre_summary) = journal::summary(&key, &owner_peek, &pre_entries, pre_head.as_ref(), &tz, auth::now()) else { return Step::Php };

    step!(bootstrap_and_rate(ctx, "platform_journal", 40));
    let session = step!(auth::auth_session(ctx));
    let owner = step!(journal::owner(ctx, session.as_ref()));
    journal::ensure_store(app);
    let summary = journal::entries(app, &owner)
        .and_then(|(entries, head)| journal::summary(&key, &owner, &entries, head.as_ref(), &tz, auth::now()))
        .unwrap_or(pre_summary); // only a file changed by hand between the two reads lands here
    Step::Go(ok_with(ctx, json!({"ok": true}), summary))
}

// ---------------------------------------------------------------------------------------------------------------------
// GET /api/platform-peak

fn peak_handle<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move { peak_run(ctx) })
}

fn peak_run(ctx: &mut Ctx) -> Step<Reply> {
    step!(entry_checks(ctx, &["GET"], "Las horas pico solo se leen."));
    if crate::core::env::shared_kv_enabled() {
        return Step::Php;
    }
    let (Some(tz), Some(_)) = (peak_report::zone(), peak_report::now(auth::now())) else { return Step::Php };
    let env = ctx.env.clone();
    let app = &env.app_dir;
    let owner_peek = step!(journal::peek_owner(ctx));
    let Some((pre_entries, _)) = journal::entries(app, &owner_peek) else { return Step::Php };

    step!(bootstrap_and_rate(ctx, "platform_peak", 40));
    let session = step!(auth::auth_session(ctx));
    let owner = step!(journal::owner(ctx, session.as_ref()));
    journal::ensure_store(app);
    let entries = journal::entries(app, &owner).map(|(e, _)| e).unwrap_or(pre_entries);
    let now = peak_report::now(auth::now()).unwrap_or_else(auth::now);
    let report = peak_report::report(&tz, &entries, now);
    Step::Go(ok_with(ctx, json!({"ok": true, "enforced": peak_report::enforced()}), report))
}

// ---------------------------------------------------------------------------------------------------------------------
// GET|POST /api/platform-habit

fn habit_handle<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move { habit_run(ctx) })
}

const HABIT_DOWN: &str = "Tu hora no está disponible ahora. Intenta de nuevo.";

fn habit_run(ctx: &mut Ctx) -> Step<Reply> {
    step!(entry_checks(ctx, &["GET", "POST"], "Method not allowed."));
    if crate::core::env::shared_kv_enabled() || habit::now(auth::now()).is_none() {
        return Step::Php;
    }
    let env = ctx.env.clone();
    let app = &env.app_dir;
    let post = ctx.method.as_str() == "POST";
    let owner_peek = step!(journal::peek_owner(ctx));
    if habit::read(app, &owner_peek).is_none() {
        return Step::Php;
    }
    if post {
        // hcsBody() and habitValidPlan() run after the rate counters: anything only PHP decodes goes to PHP now.
        match hcs::body(ctx) {
            Step::Php => return Step::Php,
            Step::Go(body) => {
                if let Some(plan) = body.as_object().and_then(|b| b.get("plan")).filter(|p| !p.is_null()) {
                    if habit::valid_plan(plan) == Err(habit::PlanError::Php) {
                        return Step::Php;
                    }
                }
            }
            Step::Halt(_) => {}
        }
    }

    let bucket = format!("platform_habit_{}", ctx.method.as_str().to_ascii_lowercase());
    step!(bootstrap_and_rate(ctx, &bucket, 40));
    let session = step!(auth::auth_session(ctx));
    let owner = step!(journal::owner(ctx, session.as_ref()));
    let clock = || habit::now(auth::now()).unwrap_or_else(auth::now);
    if !post {
        let view = habit::view(app, &owner, clock());
        return Step::Go(ok_with(ctx, json!({"ok": true}), view));
    }
    let body = step!(hcs::body(ctx));
    let fields = body.as_object();
    if let Some(plan) = fields.and_then(|b| b.get("plan")) {
        let saved = if plan.is_null() {
            habit::clear(app, &owner)
        } else {
            match habit::valid_plan(plan) {
                Ok(valid) => habit::save_plan(app, &owner, valid, clock()),
                Err(habit::PlanError::Invalid(message)) => return Step::Go(fail(ctx, &message, 400)),
                Err(habit::PlanError::Php) => return Step::Php, // refused before any side effect above
            }
        };
        if saved.is_err() {
            return Step::Go(fail(ctx, HABIT_DOWN, 503));
        }
        let view = habit::view(app, &owner, clock());
        return Step::Go(ok_with(ctx, json!({"ok": true, "saved": true}), view));
    }
    if fields.and_then(|b| b.get("checkin")) == Some(&Value::Bool(true)) {
        let Ok((counted, milestone)) = habit::checkin(app, &owner, clock()) else { return Step::Go(fail(ctx, HABIT_DOWN, 503)) };
        let view = habit::view(app, &owner, clock());
        return Step::Go(ok_with(ctx, json!({"ok": true, "counted": counted, "milestone": milestone}), view));
    }
    Step::Go(fail(ctx, "Petición no reconocida.", 400))
}

#[cfg(test)]
mod tests {
    //! Parity with the real PHP (router.php under `php -S`), run in a child process of the test binary so the process
    //! environment these routes read (clocks, time zones, security settings) is not shared with other tests.
    use super::*;
    use crate::core::env::Env;
    use crate::seal::Secret;
    use hyper::header::{HeaderMap, HeaderName, HeaderValue};
    use hyper::Method;
    use std::io::{Read, Write};
    use std::net::TcpStream;
    use std::path::{Path, PathBuf};
    use std::process::{Child, Command, Stdio};
    use std::sync::Arc;
    use std::time::{Duration, Instant};

    const KEY: &str = "0123456789abcdef0123456789abcdef0123456789abcdef";
    const UID: &str = "0b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b";
    const VISITOR: &str = "00112233445566778899aabbccddeeff";
    const CHILD: &str = "ACTIVITY_PARITY_CHILD";

    fn php_available() -> bool {
        Command::new("php").arg("-v").output().map(|o| o.status.success()).unwrap_or(false)
    }

    /// In the parent: reruns this one test alone in a child process with a clean environment and checks it passed.
    /// Returns true in the child, which then does the work.
    fn in_child(name: &str) -> bool {
        if std::env::var(CHILD).as_deref() == Ok(name) {
            return true;
        }
        if !php_available() {
            eprintln!("php not on PATH: parity test {name} skipped");
            return false;
        }
        let full = format!("routes::platform_activity::tests::{name}");
        let out = Command::new(std::env::current_exe().unwrap())
            .args([full.as_str(), "--exact", "--test-threads=1", "--nocapture"])
            .env_clear()
            .env("PATH", std::env::var("PATH").unwrap_or_default())
            .env(CHILD, name)
            .output()
            .unwrap();
        let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
        assert!(out.status.success() && text.contains("1 passed"), "child run of {name} failed:\n{text}");
        false
    }

    fn repo_root() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().to_path_buf()
    }

    /// A copy of the PHP app (top-level *.php and config/) with its own data_storage, and a secrets dir for Rust.
    struct App {
        _dir: tempfile::TempDir,
        app: PathBuf,
        secrets: PathBuf,
    }

    impl App {
        fn new() -> App {
            let base = Path::new(env!("CARGO_MANIFEST_DIR")).join("target/activity-parity");
            std::fs::create_dir_all(&base).unwrap();
            let dir = tempfile::tempdir_in(&base).unwrap();
            let app = dir.path().join("app");
            let secrets = dir.path().join("secrets");
            std::fs::create_dir_all(app.join("config")).unwrap();
            std::fs::create_dir_all(&secrets).unwrap();
            for e in std::fs::read_dir(repo_root()).unwrap().flatten() {
                let p = e.path();
                if p.is_file() && p.extension().is_some_and(|x| x == "php") {
                    let to = app.join(p.file_name().unwrap());
                    if std::fs::hard_link(&p, &to).is_err() {
                        std::fs::copy(&p, &to).unwrap();
                    }
                }
            }
            for e in std::fs::read_dir(repo_root().join("config")).unwrap().flatten() {
                if e.path().is_file() {
                    std::fs::copy(e.path(), app.join("config").join(e.file_name())).unwrap();
                }
            }
            std::fs::write(secrets.join("L8_ACCESS_GATE_COOKIE_SECRET"), KEY).unwrap();
            App { _dir: dir, app, secrets }
        }
        fn env(&self) -> Arc<Env> {
            Arc::new(Env { app_dir: self.app.clone(), secrets_dir: self.secrets.clone() })
        }
        fn data(&self, rel: &str) -> PathBuf {
            self.app.join("data_storage").join(rel)
        }
        /// `php -r` in the app dir with the same environment as the server.
        fn php(&self, vars: &[(&str, &str)], code: &str) -> String {
            let out = Command::new("php")
                .args(["-d", "display_errors=stderr", "-r", code])
                .current_dir(&self.app)
                .env_clear()
                .env("PATH", std::env::var("PATH").unwrap_or_default())
                .env("L8_ACCESS_GATE_COOKIE_SECRET", KEY)
                .envs(vars.iter().map(|(k, v)| (k.to_string(), v.to_string())))
                .output()
                .unwrap();
            assert!(out.status.success(), "php -r: {}", String::from_utf8_lossy(&out.stderr));
            String::from_utf8(out.stdout).unwrap()
        }
        fn serve(&self, vars: &[(&str, &str)]) -> Server {
            let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
            let child = Command::new("php")
                .args(["-d", "display_errors=stderr", "-S", &format!("127.0.0.1:{port}"), "router.php"])
                .current_dir(&self.app)
                .env_clear()
                .env("PATH", std::env::var("PATH").unwrap_or_default())
                .env("L8_ACCESS_GATE_COOKIE_SECRET", KEY)
                .envs(vars.iter().map(|(k, v)| (k.to_string(), v.to_string())))
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .unwrap();
            let started = Instant::now();
            while TcpStream::connect(("127.0.0.1", port)).is_err() {
                assert!(started.elapsed() < Duration::from_secs(10), "php -S did not start");
                std::thread::sleep(Duration::from_millis(20));
            }
            Server { child, port }
        }
    }

    struct Server {
        child: Child,
        port: u16,
    }

    impl Drop for Server {
        fn drop(&mut self) {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }

    #[derive(Debug, Clone, PartialEq)]
    struct Resp {
        status: u16,
        headers: Vec<String>,
        body: String,
    }

    impl Server {
        fn host(&self) -> String {
            format!("127.0.0.1:{}", self.port)
        }
        fn send(&self, method: &str, path: &str, headers: &[(String, String)], body: &str) -> Resp {
            let mut s = TcpStream::connect(("127.0.0.1", self.port)).unwrap();
            s.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
            let mut req = format!("{method} {path} HTTP/1.0\r\n");
            for (k, v) in headers {
                req.push_str(&format!("{k}: {v}\r\n"));
            }
            if !body.is_empty() || method == "POST" {
                req.push_str(&format!("Content-Length: {}\r\n", body.len()));
            }
            req.push_str("\r\n");
            req.push_str(body);
            s.write_all(req.as_bytes()).unwrap();
            let mut raw = Vec::new();
            s.read_to_end(&mut raw).unwrap();
            let raw = String::from_utf8_lossy(&raw).into_owned();
            let (head, body) = raw.split_once("\r\n\r\n").unwrap_or((&raw, ""));
            let mut lines = head.lines();
            let status = lines.next().unwrap_or("").split(' ').nth(1).unwrap_or("0").parse().unwrap();
            let headers = lines
                .filter(|l| !["host:", "date:", "connection:", "x-powered-by:"].iter().any(|p| l.to_ascii_lowercase().starts_with(p)))
                .map(str::to_string)
                .collect();
            Resp { status, headers, body: body.to_string() }
        }
    }

    type Runner = fn(&mut Ctx) -> Step<Reply>;

    fn runner(path: &str) -> Runner {
        match path {
            VISITS => visits_run,
            JOURNAL => journal_run,
            PEAK => peak_run,
            _ => habit_run,
        }
    }

    /// The same request through the Rust handler, against `app`'s data.
    fn rust(app: &App, method: &str, path: &str, headers: &[(String, String)], body: &str) -> Resp {
        let mut map = HeaderMap::new();
        for (k, v) in headers {
            map.append(HeaderName::from_bytes(k.as_bytes()).unwrap(), HeaderValue::from_str(v).unwrap());
        }
        if !body.is_empty() || method == "POST" {
            map.append("content-length", HeaderValue::from(body.len()));
        }
        let mut ctx = Ctx {
            method: Method::from_bytes(method.as_bytes()).unwrap(),
            path: path.to_string(),
            query: String::new(),
            cookies: crate::core::parse_cookies(&map),
            headers: map,
            remote_addr: "127.0.0.1".parse().unwrap(),
            body: body.as_bytes().to_vec(),
            out: Reply::new(),
            env: app.env(),
        };
        match runner(path)(&mut ctx) {
            Step::Go(r) | Step::Halt(r) => Resp {
                status: r.status,
                headers: r.headers.iter().map(|(n, v)| format!("{n}: {v}")).collect(),
                body: String::from_utf8(r.body).unwrap(),
            },
            Step::Php => panic!("Rust handed {method} {path} to PHP ({headers:?}, {body})"),
        }
    }

    fn rust_step_is_php(app: &App, method: &str, path: &str, headers: &[(String, String)], body: &str) -> bool {
        let mut map = HeaderMap::new();
        for (k, v) in headers {
            map.append(HeaderName::from_bytes(k.as_bytes()).unwrap(), HeaderValue::from_str(v).unwrap());
        }
        let mut ctx = Ctx {
            method: Method::from_bytes(method.as_bytes()).unwrap(),
            path: path.to_string(),
            query: String::new(),
            cookies: crate::core::parse_cookies(&map),
            headers: map,
            remote_addr: "127.0.0.1".parse().unwrap(),
            body: body.as_bytes().to_vec(),
            out: Reply::new(),
            env: app.env(),
        };
        matches!(runner(path)(&mut ctx), Step::Php)
    }

    /// Random per-request values (CSP nonce, request id) and the token and expiry of a freshly issued cookie.
    fn normalize(r: &Resp, fresh_cookie: bool) -> Resp {
        let headers = r
            .headers
            .iter()
            .map(|l| {
                let mut l = l.clone();
                while let Some(i) = l.find("'nonce-") {
                    let end = l[i + 7..].find('\'').map(|e| i + 7 + e).unwrap_or(l.len());
                    l.replace_range(i..end, "<NONCE>");
                }
                if l.starts_with("X-L8-Request-Id: ") {
                    l = "X-L8-Request-Id: <ID>".into();
                }
                if let Some(rest) = l.strip_prefix("Set-Cookie: ") {
                    let parts: Vec<String> = rest
                        .split("; ")
                        .map(|p| {
                            if p.starts_with("expires=") {
                                "expires=<EXP>".to_string()
                            } else if fresh_cookie && p.starts_with("hashcod_visitor_v1=") {
                                "hashcod_visitor_v1=<TOKEN>".to_string()
                            } else {
                                p.to_string()
                            }
                        })
                        .collect();
                    l = format!("Set-Cookie: {}", parts.join("; "));
                }
                l
            })
            .collect();
        Resp { status: r.status, headers, body: r.body.clone() }
    }

    fn secret() -> Secret {
        Secret::from_value(KEY)
    }

    fn visitor_cookie(host: &str, id: &str) -> String {
        format!("hashcod_visitor_v1={}", secret().seal(&json!({"kind": "visitor-v1", "host": host, "id": id})))
    }

    fn session_cookie(host: &str) -> String {
        format!("hashcod_auth_v1={}", secret().seal(&json!({"kind": "auth-v1", "host": host, "uid": UID, "email": "a@b.c", "exp": auth::now() + 3600})))
    }

    fn hdrs(host: &str, extra: &[(&str, String)]) -> Vec<(String, String)> {
        let mut h = vec![("Host".to_string(), host.to_string())];
        h.extend(extra.iter().map(|(k, v)| (k.to_string(), v.clone())));
        h
    }

    fn same_origin(host: &str, cookie: Option<String>) -> Vec<(String, String)> {
        let mut extra = vec![("Origin", format!("http://{host}"))];
        if let Some(c) = cookie {
            extra.push(("Cookie", c));
        }
        hdrs(host, &extra)
    }

    /// Strips the time-dependent fields of journal lines (t, hash), for comparing two stores.
    fn journal_shape(path: &Path) -> Vec<Value> {
        std::fs::read_to_string(path)
            .unwrap_or_default()
            .lines()
            .map(|l| {
                let mut v: Value = serde_json::from_str(l).unwrap();
                v.as_object_mut().unwrap().remove("t");
                v.as_object_mut().unwrap().remove("hash");
                v.as_object_mut().unwrap().remove("prev");
                v
            })
            .collect()
    }

    fn journal_file(app: &App, owner: &str) -> PathBuf {
        journal::file(&app.app, owner)
    }

    fn assert_same(php: &Resp, rust: &Resp, fresh_cookie: bool, what: &str) {
        assert_eq!(normalize(rust, fresh_cookie), normalize(php, fresh_cookie), "{what}");
    }

    // -----------------------------------------------------------------------------------------------------------------

    #[test]
    fn parity_visits() {
        if !in_child("parity_visits") {
            return;
        }
        let (pa, ra) = (App::new(), App::new());
        let server = pa.serve(&[]);
        let host = server.host();
        let send = |method: &str, h: &[(String, String)], fresh: bool, what: &str| {
            let p = server.send(method, VISITS, h, "");
            let r = rust(&ra, method, VISITS, h, "");
            assert_same(&p, &r, fresh, what);
            p
        };
        // Error branches.
        assert_eq!(send("GET", &same_origin(&host, None), false, "method").status, 405);
        assert_eq!(send("POST", &hdrs(&host, &[]), false, "no origin").status, 403);
        assert_eq!(send("POST", &hdrs(&host, &[("Origin", "http://evil.example".into())]), false, "other origin").status, 403);
        assert_eq!(send("POST", &hdrs(&host, &[("Sec-Fetch-Site", "cross-site".into())]), false, "cross-site").status, 403);
        // A new browser: two new cookies (PHP's double platformVisitorId), the visit counted, the journal entry written.
        let p = send("POST", &same_origin(&host, None), true, "new visitor");
        assert_eq!(p.headers.iter().filter(|h| h.starts_with("Set-Cookie")).count(), 2);
        // A known browser, with a time zone: same visitor and same journal owner on both sides.
        let known = visitor_cookie(&host, VISITOR);
        for tz in ["America/Lima", "Pacific/Kiritimati", "Not/AZone"] {
            let mut h = same_origin(&host, Some(known.clone()));
            h.push(("X-Hashcod-Time-Zone".into(), tz.into()));
            send("POST", &h, false, tz);
        }
        assert_eq!(std::fs::read(pa.data(&format!("platform-visits/{VISITOR}.json"))).unwrap(), std::fs::read(ra.data(&format!("platform-visits/{VISITOR}.json"))).unwrap());
        let owner = format!("v:{VISITOR}");
        assert_eq!(journal_shape(&journal_file(&ra, &owner)), journal_shape(&journal_file(&pa, &owner)));
        // A stored history with an old day (trimmed) and other days, then a signed-in account (owner u:).
        let history = r#"{"2020-01-01":3,"2026-12-01":2}"#;
        for a in [&pa, &ra] {
            std::fs::write(a.data(&format!("platform-visits/{VISITOR}.json")), history).unwrap();
        }
        let mut h = same_origin(&host, Some(format!("{known}; {}", session_cookie(&host))));
        h.push(("X-Hashcod-Time-Zone".into(), "Asia/Tokyo".into()));
        send("POST", &h, false, "account");
        assert_eq!(std::fs::read(pa.data(&format!("platform-visits/{VISITOR}.json"))).unwrap(), std::fs::read(ra.data(&format!("platform-visits/{VISITOR}.json"))).unwrap());
        let account = format!("u:{UID}");
        assert_eq!(journal_shape(&journal_file(&ra, &account)), journal_shape(&journal_file(&pa, &account)));
        // A visits file PHP did not write: Rust hands over before any side effect.
        std::fs::write(ra.data(&format!("platform-visits/{VISITOR}.json")), r#"{"2026-12-01":"2"}"#).unwrap();
        assert!(rust_step_is_php(&ra, "POST", VISITS, &same_origin(&host, Some(known.clone())), ""));
        // Rate limit: 30 a minute per IP (the first requests above count too, on both sides).
        let mut statuses = (Vec::new(), Vec::new());
        for _ in 0..30 {
            let h = same_origin(&host, Some(visitor_cookie(&host, "ffffffffffffffffffffffffffffffff")));
            statuses.0.push(server.send("POST", VISITS, &h, "").status);
            statuses.1.push(rust(&ra, "POST", VISITS, &h, "").status);
        }
        assert_eq!(statuses.0, statuses.1);
        assert_eq!(*statuses.0.last().unwrap(), 429);
        let h = same_origin(&host, None);
        assert_same(&server.send("POST", VISITS, &h, ""), &rust(&ra, "POST", VISITS, &h, ""), true, "429 body");
        // Bans and counters live in identical security files.
        let ls = |a: &App| {
            let mut v: Vec<String> = walk(&a.data("security")).into_iter().map(|p| p.strip_prefix(&a.app).unwrap().display().to_string()).collect();
            v.sort();
            v
        };
        assert_eq!(ls(&pa), ls(&ra));
    }

    fn walk(dir: &Path) -> Vec<PathBuf> {
        let mut out = Vec::new();
        if let Ok(rd) = std::fs::read_dir(dir) {
            for e in rd.flatten() {
                if e.path().is_dir() {
                    out.extend(walk(&e.path()));
                } else {
                    out.push(e.path());
                }
            }
        }
        out
    }

    #[test]
    fn parity_journal_shared_file() {
        if !in_child("parity_journal_shared_file") {
            return;
        }
        // PHP and Rust read and append the same files.
        let app = App::new();
        let server = app.serve(&[]);
        let host = server.host();
        let known = visitor_cookie(&host, VISITOR);
        let owner = format!("v:{VISITOR}");
        let key = journal::mac_key(&secret());
        let read_both = |h: &[(String, String)], what: &str| {
            let p = server.send("GET", JOURNAL, h, "");
            let r = rust(&app, "GET", JOURNAL, h, "");
            assert_same(&p, &r, true, what);
            serde_json::from_str::<Value>(&p.body).unwrap()
        };
        // Errors.
        for (m, h, what) in [("POST", same_origin(&host, None), "method"), ("GET", hdrs(&host, &[]), "origin"), ("GET", hdrs(&host, &[("Sec-Fetch-Site", "cross-site".into())]), "cross-site")] {
            let p = server.send(m, JOURNAL, &h, "");
            assert_same(&p, &rust(&app, m, JOURNAL, &h, ""), false, what);
            assert!(p.status == 405 || p.status == 403);
        }
        // Empty journal, a new browser.
        let v = read_both(&same_origin(&host, None), "empty");
        assert_eq!(v["count"], 0);
        // Appends from both sides on the same chain: PHP (raas, upload), Rust (visit, raas), PHP again.
        let php_append = |kind: &str, label: &str, usd: f64| {
            app.php(&[], &format!("require 'platform-journal-lib.php'; var_export(pjAppend('{owner}', '{kind}', '{label}', {usd}) !== null);"))
        };
        assert_eq!(php_append("raas", "Hashcod Files", 0.05), "true");
        assert_eq!(php_append("upload", "notes/ñandú.txt", 0.0), "true");
        assert!(matches!(journal::append_visit(&app.app, &key, &owner, "2026-12-19", auth::now()), journal::Appended::Added(_)));
        assert!(matches!(journal::append(&app.app, &key, &owner, "raas", "Tool «x»", 0.1, None, auth::now()), journal::Appended::Added(_)));
        assert_eq!(php_append("raas", "Otra", 0.25), "true");
        for tz in ["UTC", "America/Santo_Domingo", "Asia/Kolkata"] {
            let mut h = same_origin(&host, Some(known.clone()));
            h.push(("X-Hashcod-Time-Zone".into(), tz.into()));
            let v = read_both(&h, tz);
            assert_eq!(v["verified"], true, "{v}");
            assert_eq!(v["count"], 5);
            assert_eq!(v["monthUsd"], json!(0.4));
        }
        // An older entry signed now with another day, then a tampered label: both sides say the chain is broken.
        let path = journal_file(&app, &owner);
        let raw = std::fs::read_to_string(&path).unwrap();
        std::fs::write(&path, raw.replacen("Hashcod Files", "Hashcod Filez", 1)).unwrap();
        let v = read_both(&same_origin(&host, Some(known.clone())), "tampered");
        assert_eq!(v["verified"], false);
        std::fs::write(&path, &raw).unwrap();
        // A signed-in account reads its own journal (owner "account").
        let v = read_both(&same_origin(&host, Some(format!("{known}; {}", session_cookie(&host)))), "account");
        assert_eq!(v["owner"], "account");
        // A line PHP did not write: Rust hands the request to PHP.
        std::fs::write(&path, format!("{raw}{{\"seq\":6,\"t\":\"x\"}}\n")).unwrap();
        assert!(rust_step_is_php(&app, "GET", JOURNAL, &same_origin(&host, Some(known.clone())), ""));
        std::fs::write(&path, &raw).unwrap();
        // Concurrent appends: 4 PHP processes and 4 Rust threads, 15 records each, on one chain.
        let mut kids = Vec::new();
        for i in 0..4 {
            kids.push(
                Command::new("php")
                    .args(["-r", &format!("require 'platform-journal-lib.php'; for ($i = 0; $i < 15; $i++) pjAppend('{owner}', 'raas', 'php {i} ' . $i, 0.01);")])
                    .current_dir(&app.app)
                    .env_clear()
                    .env("PATH", std::env::var("PATH").unwrap_or_default())
                    .env("L8_ACCESS_GATE_COOKIE_SECRET", KEY)
                    .spawn()
                    .unwrap(),
            );
        }
        let threads: Vec<_> = (0..4)
            .map(|i| {
                let dir = app.app.clone();
                let owner = owner.clone();
                std::thread::spawn(move || {
                    for n in 0..15 {
                        journal::append(&dir, &key, &owner, "raas", &format!("rust {i} {n}"), 0.01, None, auth::now());
                    }
                })
            })
            .collect();
        threads.into_iter().for_each(|t| t.join().unwrap());
        kids.iter_mut().for_each(|k| assert!(k.wait().unwrap().success()));
        let v = read_both(&same_origin(&host, Some(known.clone())), "after concurrent appends");
        assert_eq!(v["count"], 125);
        assert_eq!(v["verified"], true);
        let (entries, head) = journal::entries(&app.app, &owner).unwrap();
        assert!(journal::verify(&key, &entries, head.as_ref()));
        // Rate limit: 40 a minute. The sliding-window counters live in each process's memory (APCu-like, as in PHP),
        // so each side counts its own requests: both have answered the same requests so far.
        let h = same_origin(&host, Some(known.clone()));
        let mut statuses = (Vec::new(), Vec::new());
        for _ in 0..40 {
            statuses.0.push(server.send("GET", JOURNAL, &h, "").status);
            statuses.1.push(rust(&app, "GET", JOURNAL, &h, "").status);
        }
        assert_eq!(statuses.0, statuses.1);
        assert_eq!(statuses.0.last(), Some(&429));
        assert_same(&server.send("GET", JOURNAL, &h, ""), &rust(&app, "GET", JOURNAL, &h, ""), false, "429");
    }

    #[test]
    fn parity_peak() {
        if !in_child("parity_peak") {
            return;
        }
        let app = App::new();
        let owner = format!("v:{VISITOR}");
        let key = journal::mac_key(&secret());
        // A history at several hours: visits, tools and uploads in the last 30 days, and one older.
        let clock: i64 = 1_797_711_000; // 2026-12-19 16:10 in Santo Domingo: inside a TBU pause
        for (ago, kind) in [(3600, "visit"), (7200, "raas"), (86400 + 60, "raas"), (86400 * 2, "upload"), (86400 * 3 + 30, "upload"), (86400 * 3 + 90, "upload"), (86400 * 40, "upload")] {
            let t = clock - ago;
            journal::append(&app.app, &key, &owner, kind, "x", 0.0, None, t);
        }
        let cases: &[&[(&str, &str)]] = &[
            &[("HASHCOD_PEAK_CLOCK", "1797711000")],
            &[("HASHCOD_PEAK_CLOCK", "1797706800")], // 15:00: warn
            &[("HASHCOD_PEAK_CLOCK", "1797699000"), ("HASHCOD_PEAK_OFF", "1")], // 12:10: slow
            &[("HASHCOD_PEAK_CLOCK", "1797670000")],
            &[("HASHCOD_PEAK_CLOCK", "1774735200"), ("HASHCOD_PEAK_TZ", "Asia/Beirut")], // the night DST starts at midnight
            &[("HASHCOD_PEAK_CLOCK", "1777582800"), ("HASHCOD_PEAK_TZ", "Africa/Cairo")], // Cairo's midnight gap
            &[("HASHCOD_PEAK_CLOCK", "1793224800"), ("HASHCOD_PEAK_TZ", "Asia/Beirut")], // the night DST ends
            &[("HASHCOD_PEAK_CLOCK", "1772960000"), ("HASHCOD_PEAK_TZ", "America/New_York")],
            &[("HASHCOD_PEAK_CLOCK", "1797711000"), ("HASHCOD_PEAK_TZ", "Asia/Kathmandu")],
            &[("HASHCOD_PEAK_CLOCK", "1797711000"), ("HASHCOD_PEAK_TZ", "Mars/Olympus")],
            &[("HASHCOD_PEAK_CLOCK", "")],
        ];
        for vars in cases {
            for k in ["HASHCOD_PEAK_CLOCK", "HASHCOD_PEAK_TZ", "HASHCOD_PEAK_OFF"] {
                std::env::remove_var(k);
            }
            for (k, v) in vars.iter() {
                std::env::set_var(k, v);
            }
            let server = app.serve(vars);
            let host = server.host();
            let h = same_origin(&host, Some(visitor_cookie(&host, VISITOR)));
            let p = server.send("GET", PEAK, &h, "");
            let r = rust(&app, "GET", PEAK, &h, "");
            if vars[0].1.is_empty() {
                // The real clock: compare all but the seconds-dependent fields.
                let (mut pv, mut rv): (Value, Value) = (serde_json::from_str(&p.body).unwrap(), serde_json::from_str(&r.body).unwrap());
                for v in [&mut pv, &mut rv] {
                    v.as_object_mut().unwrap().remove("now");
                }
                assert_eq!(rv, pv);
                assert_eq!(normalize(&r, false).headers, normalize(&p, false).headers);
            } else {
                assert_same(&p, &r, false, &format!("{vars:?}"));
            }
            assert_eq!(p.status, 200, "{}", p.body);
            // A new browser (no journal) and the error branches.
            let h = same_origin(&host, None);
            assert_same(&server.send("GET", PEAK, &h, ""), &rust(&app, "GET", PEAK, &h, ""), true, "new browser");
        }
        let server = app.serve(&[]);
        let host = server.host();
        for (m, h) in [("POST", same_origin(&host, None)), ("GET", hdrs(&host, &[])), ("GET", hdrs(&host, &[("Sec-Fetch-Site", "cross-site".into())]))] {
            assert_same(&server.send(m, PEAK, &h, ""), &rust(&app, m, PEAK, &h, ""), false, m);
        }
    }

    #[test]
    fn parity_habit() {
        if !in_child("parity_habit") {
            return;
        }
        let (pa, ra) = (App::new(), App::new());
        let owner = format!("v:{VISITOR}");
        let valid = r#"{"plan":{"start":960,"duration":60,"days":[5,1,3],"timeZone":"America/Santo_Domingo","workStart":8,"workEnd":17,"intent":"  Revisar\u00a0\u00a0PRs \n","people":[{"name":"Ana\u0085","timeZone":"Europe/Madrid"},{"name":" Luis  Pérez ","timeZone":"Asia/Tokyo"}]}}"#;
        // Friday 2026-12-18 in Santo Domingo; then the following Monday and Wednesday, and a skipped Friday.
        let steps: Vec<(i64, &str, String)> = vec![
            (1_797_624_300 - 86400 * 3, "GET", String::new()),
            (1_797_624_300 - 86400 * 3, "POST", r#"{"plan":"x"}"#.into()),
            (1_797_624_300 - 86400 * 3, "POST", r#"{"plan":{"start":961}}"#.into()),
            (1_797_624_300 - 86400 * 3, "POST", r#"{"plan":{"start":960,"duration":20}}"#.into()),
            (1_797_624_300 - 86400 * 3, "POST", r#"{"plan":{"start":960,"duration":60,"days":[]}}"#.into()),
            (1_797_624_300 - 86400 * 3, "POST", r#"{"plan":{"start":960,"duration":60,"days":["1"]}}"#.into()),
            (1_797_624_300 - 86400 * 3, "POST", r#"{"plan":{"start":960,"duration":60,"days":[1],"workStart":20}}"#.into()),
            (1_797_624_300 - 86400 * 3, "POST", r#"{"plan":{"start":960,"duration":60,"days":[1],"people":[1]}}"#.into()),
            (1_797_624_300 - 86400 * 3, "POST", r#"{"plan":{"start":960,"duration":60,"days":[1],"people":[{"name":"\u2003"}]}}"#.into()),
            (1_797_624_300 - 86400 * 3, "POST", r#"{"plan":{"start":960,"duration":60,"days":[1],"people":[{"name":"A","timeZone":"UTC"},{"name":"A","timeZone":"UTC"},{"name":"A","timeZone":"UTC"},{"name":"A","timeZone":"UTC"},{"name":"A","timeZone":"UTC"}]}}"#.into()),
            (1_797_624_300 - 86400 * 3, "POST", r#"{"plan":{"start":960,"duration":60,"days":[1],"timeZone":"Mars/Base"}}"#.into()),
            (1_797_624_300 - 86400 * 3, "POST", r#"{"plan":{"start":960.0,"duration":60,"days":{"a":1},"timeZone":"UTC","intent":["x"]}}"#.into()),
            (1_797_624_300 - 86400 * 3, "POST", format!(r#"{{"plan":{{"start":960,"duration":60,"days":[1],"timeZone":"UTC","intent":"{}"}}}}"#, "é".repeat(81))),
            (1_797_624_300 - 86400 * 3, "POST", "{bad json".into()),
            (1_797_624_300 - 86400 * 3, "POST", "[1,2]".into()),
            (1_797_624_300 - 86400 * 3, "POST", r#"{"checkin":1}"#.into()),
            (1_797_624_300 - 86400 * 3, "POST", r#"{"checkin":true}"#.into()), // no plan yet
            (1_797_624_300 - 86400 * 3, "POST", valid.to_string()),
            (1_797_624_300 - 86400 * 2, "POST", r#"{"checkin":true}"#.into()), // Wednesday... before the window
            (1_797_624_300 - 86400 * 2 - 3600 * 2, "GET", String::new()),
            (1_797_624_300 - 86400 * 2 - 3600 * 24, "POST", r#"{"checkin":true}"#.into()),
            (1_797_624_300 - 86400 * 1, "POST", r#"{"checkin":true}"#.into()),
            (1_797_624_300, "POST", r#"{"checkin":true}"#.into()),
            (1_797_624_300 + 60, "POST", r#"{"checkin":true}"#.into()),
            (1_797_624_300 + 86400 * 3 - 550, "POST", r#"{"checkin":true}"#.into()), // Monday, 9 minutes early
            (1_797_624_300 + 86400 * 5, "GET", String::new()),
            (1_797_624_300 + 86400 * 12, "GET", String::new()),
            (1_797_624_300 + 86400 * 14 + 600, "POST", r#"{"checkin":true}"#.into()), // 1 Jan 2027: a «mes» landmark
            (1_797_624_300 + 86400 * 14 + 600, "POST", r#"{"plan":{"start":0,"duration":480,"days":[0,1,2,3,4,5,6],"timeZone":"Asia/Beirut"}}"#.into()),
            (1_797_624_300 + 86400 * 14 + 900, "GET", String::new()),
            (1_797_624_300 + 86400 * 15, "POST", r#"{"plan":null}"#.into()),
            (1_797_624_300 + 86400 * 15, "GET", String::new()),
        ];
        let mut last_clock = 0;
        let mut server: Option<Server> = None;
        let mut bodies = String::new();
        for (clock, method, body) in steps {
            if clock != last_clock {
                drop(server.take());
                let c = clock.to_string();
                std::env::set_var("HASHCOD_HABIT_CLOCK", &c);
                server = Some(pa.serve(&[("HASHCOD_HABIT_CLOCK", &c)]));
                last_clock = clock;
            }
            let s = server.as_ref().unwrap();
            let host = s.host();
            let h = same_origin(&host, Some(visitor_cookie(&host, VISITOR)));
            let p = s.send(method, HABIT, &h, &body);
            let r = rust(&ra, method, HABIT, &h, &body);
            assert_same(&p, &r, false, &format!("{clock} {method} {body}"));
            bodies.push_str(&p.body);
            assert_eq!(std::fs::read(habit::file(&pa.app, &owner)).ok(), std::fs::read(habit::file(&ra.app, &owner)).ok(), "{clock} {method} {body}");
        }
        for seen in [r#""counted":true,"milestone":{"kind":"total","value":1}"#, r#""counted":false"#, r#""status":"done""#, r#""status":"missed""#, r#""saved":true"#, "Petición no reconocida.", "Invalid JSON."] {
            assert!(bodies.contains(seen), "no response had {seen}");
        }
        // The error branches.
        let s = server.unwrap();
        let host = s.host();
        for (m, h) in [("PUT", same_origin(&host, None)), ("GET", hdrs(&host, &[])), ("POST", hdrs(&host, &[("Sec-Fetch-Site", "cross-site".into())]))] {
            assert_same(&s.send(m, HABIT, &h, ""), &rust(&ra, m, HABIT, &h, ""), false, m);
        }
        // A stored plan PHP would not have written: Rust hands over.
        std::fs::write(habit::file(&ra.app, &owner), r#"{"v":1,"plan":{"start":960.0},"from":null,"days":[]}"#).unwrap();
        assert!(rust_step_is_php(&ra, "GET", HABIT, &same_origin(&host, Some(visitor_cookie(&host, VISITOR))), ""));
        std::fs::remove_file(habit::file(&ra.app, &owner)).unwrap();
        // Numbers only PHP converts (a float past the integer range, one past the float range): handed over first.
        for body in [r#"{"plan":{"start":1e19,"duration":60}}"#, r#"{"plan":{"start":1e400}}"#] {
            assert!(rust_step_is_php(&ra, "POST", HABIT, &same_origin(&host, Some(visitor_cookie(&host, VISITOR))), body), "{body}");
        }
        // The shared PostgreSQL store is PHP's alone: every route hands over.
        std::env::set_var("HASHCOD_STATE_DATABASE_URL", "postgres://db.invalid/x");
        for (m, path) in [("POST", VISITS), ("GET", JOURNAL), ("GET", PEAK), ("GET", HABIT)] {
            assert!(rust_step_is_php(&ra, m, path, &same_origin(&host, Some(visitor_cookie(&host, VISITOR))), ""), "{path}");
        }
        std::env::remove_var("HASHCOD_STATE_DATABASE_URL");
        // Rate limit per method: 40 a minute.
        let h = same_origin(&host, Some(visitor_cookie(&host, "ffffffffffffffffffffffffffffffff")));
        let mut statuses = (Vec::new(), Vec::new());
        for _ in 0..41 {
            statuses.0.push(s.send("POST", HABIT, &h, "{}").status);
            statuses.1.push(rust(&ra, "POST", HABIT, &h, "{}").status);
        }
        assert_eq!(statuses.0, statuses.1);
        assert_eq!(*statuses.0.last().unwrap(), 429);
    }
}
