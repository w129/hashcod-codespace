//! Tests of routes/jupyter.rs: unit tests of the inline-script search, and parity tests against the real router.php
//! (harness and child process: routes/browser_apps_tests.rs, `parity_c4_routes`).

use super::*;
use crate::core::b2_harness::{self as b2};
use crate::routes::browser_apps::tests::{consent, cookies, hd, in_child, period, rust, same, served, write, Handler, HOST, UID, VISITOR};

/* ---------------------------------------------------------------- unit ---------------------------------------------------------------- */

#[test]
fn inline_scripts_like_pcre() {
    let html = b"<script>a()</script><SCRIPT type=x>\nb()\n</Script><script src=x.js></script><script data-src=1>c()</script><script>a()</script><script> \n</script><scripts>d()</script><script async>e()";
    let found: Vec<&[u8]> = inline_scripts(html);
    assert_eq!(found, vec![&b"a()"[..], b"\nb()\n", b"a()", b" \n", b"d()"]);
    let hashes = inline_hashes(html);
    assert_eq!(hashes.matches("'sha256-").count(), 3);
    assert!(inline_hashes(b"<script nosrc=1>x</script>").contains("sha256-"));
    assert_eq!(inline_hashes(b"<script a=1 src=2>x</script>"), "");
}

#[test]
fn entry_pages() {
    assert!(entry_page("/jupyter/lab/"));
    assert!(entry_page("/jupyter/lab/index.html"));
    assert!(!entry_page("/jupyter/lab/x.html"));
    assert!(!entry_page("/jupyter/Lab/"));
    assert!(!entry_page("/jupyter//"));
    assert!(!entry_page("/jupyter/api/account-storage"));
    assert!(route_for("/l8/jupyter").is_some() && route_for("/jupyterx").is_none());
    assert_eq!(route_for(STORAGE).unwrap().max_body, STORAGE_FILE_LIMIT + 1);
}

#[test]
fn storage_ops() {
    let ok = |v: serde_json::Value| storage_op_valid(v.as_object().unwrap());
    assert!(ok(json!({"store": "files", "op": "get", "key": "a.ipynb"})));
    assert!(ok(json!({"store": "files", "op": "keys"})));
    assert!(ok(json!({"store": "counters", "op": "next", "key": "file"})));
    assert!(!ok(json!({"store": "counters", "op": "get", "key": "file"})));
    assert!(!ok(json!({"store": "files", "op": "next", "key": "file"})));
    assert!(!ok(json!({"store": "checkpoints", "op": "list"})));
    assert!(!ok(json!({"store": "files", "op": "get"})));
    assert!(!ok(json!({"store": "files", "op": "get", "key": "a\u{7f}"})));
    assert!(!ok(json!({"store": "files", "op": "get", "key": 5})));
    assert!(!ok(json!({"store": "files", "op": "get", "key": "x".repeat(513)})));
}

/* ---------------------------------------------------------------- PHP ---------------------------------------------------------------- */

fn binding_of(uid: &str) -> String {
    gates::sha256_hex(format!("jupyter-account:{uid}").as_bytes())
}

fn api_headers(cookie: &str, workspace: &str, ctype: &str, fetch: &str) -> Vec<(&'static str, &'static str)> {
    let leak = |s: String| -> &'static str { Box::leak(s.into_boxed_str()) };
    let mut h = hd(cookie);
    h.push(("Origin", "http://example.test"));
    h.push(("Content-Type", leak(ctype.to_string())));
    h.push(("X-Hashcod-Jupyter-Workspace", leak(workspace.to_string())));
    if !fetch.is_empty() {
        h.push(("Sec-Fetch-Site", leak(fetch.to_string())));
    }
    h
}

const PAGE: &[u8] = b"<!doctype html><html><head><script id=\"jupyter-config-data\">{\"a\":1}</script><script>var x = 1;</script><script src=\"x.js\"></script><script>var x = 1;</script></head></html>";

#[test]
#[ignore]
fn c4parity_jupyter_pages_and_raas() {
    if !in_child() {
        return;
    }
    let (app, php) = served(&[]);
    let h: Handler = handle;
    let user = hd(&cookies(false, true));
    let st = super::super::browser_apps::tests::state(&app);
    let both = |label: &str, method: &str, target: &str, headers: &[(&str, &str)]| {
        b2::both(&app, &php, &["platform-raas", "platform-journal"], false, label, method, target, headers, b"", |ctx| b2::block(handle(&st, ctx)))
    };

    assert_eq!(same(&app, &php, h, "GET", "/jupyter", &user, b"").status, 302);
    assert_eq!(same(&app, &php, h, "GET", "/jupyter/", &user, b"").status, 503);

    write(&app, "jupyter/index.html", PAGE);
    write(&app, "jupyter/lab/index.html", PAGE);
    write(&app, "jupyter/notebooks/index.html", b"<html><script>n()</script></html>");
    write(&app, "jupyter/files/a.ipynb", b"{\"cells\":[]}");
    write(&app, "jupyter/files/b.whl", b"PK");
    write(&app, "jupyter/files/c.unknown", b"?");
    write(&app, "jupyter/files/d e.py", b"print(1)");
    write(&app, "jupyter/service-worker.js", b"self.x=1");
    write(&app, "jupyter/extensions/@hashcod/jupyter-formats/static/web-preview/frame.html", b"<html><script>frame()</script></html>");
    write(&app, "jupyter/manifest.webmanifest", b"{}");
    std::fs::create_dir_all(app.app.join("jupyter/tree")).unwrap();

    for (m, p) in [
        ("GET", "/jupyter/"), ("GET", "/l8/jupyter/"), ("HEAD", "/jupyter/notebooks/"), ("GET", "/jupyter/index.html"), ("GET", "/jupyter/files/a.ipynb"),
        ("GET", "/jupyter/files/b.whl"), ("GET", "/jupyter/files/c.unknown"), ("GET", "/jupyter/files/d%20e.py"), ("GET", "/jupyter/service-worker.js"),
        ("GET", "/jupyter/web-preview-frame"), ("GET", "/jupyter/manifest.webmanifest"), ("GET", "/jupyter/tree/"), ("GET", "/jupyter/nope.html"),
        ("GET", "/jupyter/files/../../secret"), ("GET", "/jupyter/%2e%2e/router.php"), ("POST", "/jupyter/lab/"), ("OPTIONS", "/jupyter/lab/"),
        ("HEAD", "/jupyter/lab/"),
    ] {
        same(&app, &php, h, m, p, &user, b"");
    }
    // The guards: no period, no session (Jupyter MFA needs an account), an invited guest.
    same(&app, &php, h, "GET", "/jupyter/lab/", &hd(&consent()), b"");
    same(&app, &php, h, "GET", "/jupyter/lab/", &hd(&format!("{}; {}", consent(), period(false))), b"");
    same(&app, &php, h, "GET", "/jupyter/lab/", &hd(&format!("{}; {}; {}", consent(), period(false), b2::session(UID, auth::now() + 3600))), b"");
    // A NUL byte in the decoded path stays in PHP.
    assert!(rust(&app, h, "GET", "/jupyter/a%00b", &user, b"").is_none());

    // An app page opens a RaaS access window: charged once, then free while it lasts.
    let r = both("first entry", "GET", "/jupyter/lab/", &user);
    assert_eq!(r.status, 200);
    assert!(app.files("platform-raas").iter().any(|(n, _)| n.ends_with(".m-jupyter.entry")));
    assert_eq!(app.files("platform-journal").len(), 1);
    both("window open", "GET", "/jupyter/lab/index.html", &user);
    both("window open, encoded", "GET", "/jupyter/%6cab/index.html", &user);
    both("another page", "GET", "/jupyter/notebooks/", &user);

    // Past the account's spending limit a new entry is refused (402), nothing is charged.
    let uid2 = "1b5e6f2a-1c3d-4e5f-8a9b-0c1d2e3f4a5c";
    let bucket = raas::account_bucket(uid2);
    write(&app, &format!("data_storage/platform-raas/budget-{bucket}.json"), b"{\"cents\":1,\"avatar\":\"original\",\"at\":1}");
    let poor = hd(&format!("{}; {}; {}; {}", consent(), period(false), b2::session(uid2, 0), b2::visitor(VISITOR)));
    let r = both("over the limit", "GET", "/jupyter/lab/", &poor);
    assert_eq!(r.status, 402);
}

#[test]
#[ignore]
fn c4parity_jupyter_api() {
    if !in_child() {
        return;
    }
    let (app, php) = served(&[]);
    let h: Handler = handle;
    let c = cookies(false, true);
    let bind = binding_of(UID);
    let json_ok = api_headers(&c, &bind, "application/json; charset=utf-8", "");

    // Account storage.
    let r = same(&app, &php, h, "GET", STORAGE, &hd(&c), b"");
    assert!(r.text().contains(&bind));
    same(&app, &php, h, "DELETE", STORAGE, &hd(&c), b"");
    same(&app, &php, h, "GET", STORAGE, &hd(&format!("{}; {}", consent(), period(false))), b"");
    for (label, headers, body) in [
        ("cross-site", api_headers(&c, &bind, "application/json", "cross-site"), &b"{}"[..]),
        ("form", api_headers(&c, &bind, "text/plain", ""), b"{}"),
        ("other account", api_headers(&c, "0000", "application/json", ""), b"{}"),
        ("not json", json_ok.clone(), b"{"),
        ("null", json_ok.clone(), b"null"),
        ("list", json_ok.clone(), b"[]"),
        ("nul key", json_ok.clone(), br#"{"store":"files","op":"keys","x":{"\u0000a":1}}"#),
        ("bad op", json_ok.clone(), br#"{"store":"files","op":"next","key":"file"}"#),
        ("key type", json_ok.clone(), br#"{"store":"files","op":"get","key":5}"#),
        ("valid get", json_ok.clone(), br#"{"store":"files","op":"get","key":"a.ipynb"}"#),
        ("valid keys", json_ok.clone(), br#"{"store":"files","op":"keys","key":null}"#),
        ("valid put", json_ok.clone(), br#"{"store":"checkpoints","op":"put","key":"a","value":[1]}"#),
    ] {
        let p = php.req("POST", STORAGE, &headers, body);
        let r = rust(&app, h, "POST", STORAGE, &headers, body).unwrap_or_else(|| panic!("{label}: Rust handed it to PHP"));
        crate::core::r5_harness::assert_same(label, &p, &r, crate::core::r5_harness::no_mask);
    }
    // Without the origin the POST is refused before anything else.
    let mut no_origin = json_ok.clone();
    no_origin.retain(|(k, _)| *k != "Origin");
    same(&app, &php, h, "POST", STORAGE, &no_origin, b"{}");

    // Plugin catalog.
    same(&app, &php, h, "GET", CATALOG, &[hd(&c), vec![("X-Hashcod-Jupyter-Workspace", Box::leak(bind.clone().into_boxed_str()) as &str)]].concat(), b"");
    same(&app, &php, h, "GET", CATALOG, &hd(&c), b"");
    same(&app, &php, h, "PUT", CATALOG, &hd(&c), b"");
    let entry = |extra: &str| format!(r##"{{"action":"put","id":"","entry":{{"sourcePath":"docs/A.MD","title":"T","description":"d","markdown":"# x","repoCard":{{"stars":3,"topics":["a"],"isFork":false{extra}}}}}}}"##);
    for (label, body) in [
        ("catalog not json", "nope".to_string()),
        ("catalog bad action", r#"{"action":"get"}"#.to_string()),
        ("catalog remove without id", r#"{"action":"remove","id":""}"#.to_string()),
        ("catalog bad id", r#"{"action":"remove","id":"ABC"}"#.to_string()),
        ("catalog remove", format!(r#"{{"action":"remove","id":"{}"}}"#, "a".repeat(32))),
        ("catalog valid put", entry("")),
        ("catalog negative stars", entry(r#","forks":-1"#)),
        ("catalog topics object", entry(r#","topics":{"0":"a","1":"b"}"#)),
        ("catalog topics map", entry(r#","topics":{"x":"a"}"#)),
        ("catalog card list", r#"{"action":"put","entry":{"sourcePath":"a.markdown","title":" x ","repoCard":[1,2]}}"#.to_string()),
        ("catalog blank title", r#"{"action":"put","entry":{"sourcePath":"a.md","title":"  "}}"#.to_string()),
        ("catalog not md", r#"{"action":"put","entry":{"sourcePath":"a.txt","title":"t"}}"#.to_string()),
        ("catalog entry list", r#"{"action":"put","entry":[]}"#.to_string()),
    ] {
        let p = php.req("POST", CATALOG, &json_ok, body.as_bytes());
        let r = rust(&app, h, "POST", CATALOG, &json_ok, body.as_bytes()).unwrap_or_else(|| panic!("{label}: Rust handed it to PHP ({} {})", p.status, p.text()));
        crate::core::r5_harness::assert_same(label, &p, &r, crate::core::r5_harness::no_mask);
    }
    // A card with an icon (PHP reads the image) stays in PHP.
    let icon = r#"{"action":"put","entry":{"sourcePath":"a.md","title":"t","icon":"data:image/png;base64,AAAA"}}"#;
    assert!(rust(&app, h, "POST", CATALOG, &json_ok, icon.as_bytes()).is_none());

    // With the shared store configured, what reaches it goes to PHP; the checks before it are still answered here.
    std::env::set_var("HASHCOD_STATE_DATABASE_URL", "postgres://user:pass@127.0.0.1:1/db");
    assert!(rust(&app, h, "POST", STORAGE, &json_ok, br#"{"store":"files","op":"keys"}"#).is_none());
    assert!(rust(&app, h, "GET", CATALOG, &[hd(&c), vec![("X-Hashcod-Jupyter-Workspace", Box::leak(bind.clone().into_boxed_str()) as &str)]].concat(), b"").is_none());
    let bad = rust(&app, h, "POST", STORAGE, &json_ok, br#"{"store":"x"}"#).expect("an invalid operation is answered in Rust");
    assert_eq!(bad.status, 400);
    std::env::remove_var("HASHCOD_STATE_DATABASE_URL");
}

#[test]
#[ignore]
fn c4parity_jupyter_desktop_and_open() {
    if !in_child() {
        return;
    }
    let (app, php) = served(&[("HASHCOD_DESKTOP", "1"), ("HASHCOD_JUPYTER_OPEN", "1")]);
    let h: Handler = handle;
    // HASHCOD_JUPYTER_OPEN skips the period and add-on; HASHCOD_DESKTOP answers the storage GET for the desktop runtime.
    let r = same(&app, &php, h, "GET", STORAGE, &[("Host", HOST)], b"");
    assert!(r.text().contains("desktop"));
    write(&app, "jupyter/index.html", PAGE);
    same(&app, &php, h, "GET", "/jupyter/", &[("Host", HOST)], b"");
    same(&app, &php, h, "GET", "/jupyter/index.html", &[("Host", HOST)], b"");
    std::env::remove_var("HASHCOD_DESKTOP");
    std::env::remove_var("HASHCOD_JUPYTER_OPEN");
}

#[test]
#[ignore]
fn c4parity_service_key_goes_to_php() {
    if !in_child() {
        return;
    }
    // With the account service's key, PHP looks the add-ons up there: Jupyter and WordCraft go to PHP before anything
    // is counted; the apps without an add-on stay here.
    let mut app = b2::app();
    app.set("SUPABASE_SERVICE_ROLE_KEY", "service-role-key");
    write(&app, "jupyter/index.html", PAGE);
    write(&app, "apps/bash/index.html", b"<html></html>");
    write(&app, "wordcraft-build/dist/index.html", b"<html></html>");
    let user = hd(&cookies(true, true));
    assert!(rust(&app, handle, "GET", "/jupyter/index.html", &user, b"").is_none());
    assert!(rust(&app, super::super::browser_apps::handle, "GET", "/apps/wordcraft/", &user, b"").is_none());
    assert_eq!(rust(&app, super::super::browser_apps::handle, "GET", "/apps/bash/", &user, b"").map(|r| r.status), Some(200));
    assert!(app.files("security").is_empty(), "nothing counted before handing over");
}
