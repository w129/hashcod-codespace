//! Parity of the public constancia pages with the real PHP app (`platform_period::harness`): the same requests through
//! router.php and through this route (which runs router.php's steps itself), on two copies of the same constancia
//! database and files.

use std::path::Path;
use std::process::Command;

use super::super::platform_period::harness::*;
use super::*;

/// What `routes::answer` does for these paths: no prelude (`self_prelude`), the handler directly.
fn piped<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        let Some(route) = super::super::route_for(&ctx.path) else { return Step::Php };
        assert!(super::super::self_prelude(&ctx.path));
        (route.handler)(state, ctx).await
    })
}

/// Seeds the constancia database through the PHP library itself (schema, ledger, issuer key), then the data directory
/// is copied to the Rust side, so both start from the same bytes.
const SEED: &str = r#"<?php
require __DIR__ . '/constancia-lib.php';
require_once __DIR__ . '/constancia-ots.php';
$pdo = constanciaDb();
constanciaOtsSchema($pdo);
constanciaAnchorSchema($pdo);
constanciaDidDocument();   // creates issuer.seed and keys.json
$cols = "number, year, seq, credential_id, holder_type, holder_name, asset_name, asset_type, version, ai_use, visibility, digest, credential_json, fingerprint, tsa_reply, tsa_gen_time, anchors_json, seal_seed, template_version, ledger_hash, cod, status, created_at";
$ins = $pdo->prepare("INSERT INTO constancias ($cols) VALUES (?,2026,?,?,'person','Ana','Obra','code','1','assisted','public','d','{}','f',x'00','2026-01-01T00:00:00Z','[]','s','v5','h',x'00',?,?)");
foreach ([['HC-2026-000001', 1, 'vigente'], ['HC-2026-000002', 2, 'revocada'], ['HC-2026-000003', 3, 'raro <&>']] as [$n, $s, $st]) {
    $ins->execute([$n, $s, 'urn:uuid:' . $s, $st, time()]);
    constanciaLedgerAppend($pdo, ['event' => 'issued', 'number' => $n, 'at' => 1700000000 + $s, 'meta' => ['b' => 'é/ü', 'a' => [1, true, null], 'z' => [], '0x' => ['0' => 'a', '1' => 'b']]]);
}
$pdo->exec("INSERT INTO ots_proofs (number, sha256, proof_b64, calendars, status, created_at, updated_at) VALUES ('HC-2026-000001','x','y','[]','complete',1,1),('HC-2026-000002','x','y','[]','pending',1,1)");
"#;

fn php_cli(dir: &Path, script: &str) {
    std::fs::write(dir.join("__seed.php"), script).unwrap();
    let out = Command::new("php")
        .args(["-d", "display_errors=1", "__seed.php"])
        .current_dir(dir)
        .env_clear()
        .env("PATH", std::env::var("PATH").unwrap_or_default())
        .output()
        .unwrap();
    assert!(out.status.success(), "seed failed: {}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    std::fs::remove_file(dir.join("__seed.php")).unwrap();
}

fn copy_tree(from: &Path, to: &Path) {
    let _ = std::fs::remove_dir_all(to);
    std::fs::create_dir_all(to).unwrap();
    for e in std::fs::read_dir(from).unwrap().flatten() {
        if e.path().is_dir() {
            copy_tree(&e.path(), &to.join(e.file_name()));
        } else {
            std::fs::copy(e.path(), to.join(e.file_name())).unwrap();
        }
    }
}

fn copy_repo_dir(pair: &Pair, rel: &str) {
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    copy_tree(&repo.join(rel), &pair.php_app.join(rel));
    copy_tree(&repo.join(rel), &pair.rust_app.join(rel));
}

fn sync_data(pair: &Pair) {
    copy_tree(&pair.php_app.join("data_storage/constancia"), &pair.rust_app.join("data_storage/constancia"));
}

fn sql(pair: &Pair, statement: &str) {
    for root in [&pair.php_app, &pair.rust_app] {
        let conn = rusqlite::Connection::open(root.join("data_storage/constancia/constancias.sqlite")).unwrap();
        conn.execute_batch(statement).unwrap();
    }
}

fn hits(root: &Path) -> Vec<(String, String, i64)> {
    let conn = rusqlite::Connection::open(root.join("data_storage/constancia/constancias.sqlite")).unwrap();
    let Ok(mut st) = conn.prepare("SELECT day, kind, count FROM public_hits ORDER BY day, kind") else { return Vec::new() };
    st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap().map(Result::unwrap).collect()
}

async fn expect_php(pair: &Pair, case: &str, method: &str, target: &str, headers: &[(&str, &str)], out: &mut Vec<String>) {
    let php = pair.php(method, target, headers, b"").await;
    if let Some(r) = pair.rust(piped, method, target, headers, b"").await {
        out.push(format!("[{case}] Rust answered {} where PHP must (PHP: {})", r.status, php.status));
    }
}

/// The PHP extensions the constancia library needs (pdo_sqlite for the ledger, sodium for the issuer key).
fn php_has_constancia_extensions() -> bool {
    let out = Command::new("php").arg("-m").output().map(|o| String::from_utf8_lossy(&o.stdout).to_lowercase()).unwrap_or_default();
    let ok = out.lines().any(|l| l.trim() == "pdo_sqlite") && out.lines().any(|l| l.trim() == "sodium");
    if !ok {
        eprintln!("PHP without pdo_sqlite or sodium: the constancia parity test is skipped");
    }
    ok
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn constancia_public_parity() {
    let Some(guard) = quiet_env().await else { return };
    if !php_has_constancia_extensions() {
        return;
    }
    let pair = Pair::new(&[]).await;
    copy_repo_dir(&pair, "sdk");
    let mut out = Vec::new();
    let b = browser("10.52.0.1");
    let h = refs(&b);

    // No data directory or database yet: every page that would create something goes to PHP.
    expect_php(&pair, "did without key", "GET", "/.well-known/did.json", &h, &mut out).await;
    for p in ["/constancias", "/verificar-lote", "/transparencia", "/badge/HC-2026-000001.svg", "/verify/HC-2026-000009"] {
        expect_php(&pair, &format!("{p} without database"), "GET", p, &h, &mut out).await;
    }
    // Pages that need only the domain (the default: the host is not served over https).
    std::fs::create_dir_all(pair.rust_app.join("data_storage/constancia")).unwrap();
    pair.both(piped, "integraciones", "GET", "/integraciones", &h, b"", &mut out).await;
    pair.both(piped, "vocab", "GET", "/vocab/digital-source-type", &h, b"", &mut out).await;
    pair.both(piped, "sdk js", "GET", "/sdk/hashcod-constancia.js", &h, b"", &mut out).await;
    let (tgz, _) = pair.both(piped, "sdk tgz", "GET", "/sdk/hashcod-constancia-1.0.1.tgz", &h, b"", &mut out).await;
    let etag = tgz.headers.iter().find(|(n, _)| n == "etag").map(|(_, v)| v.clone()).unwrap_or_default();
    let inm = [h.clone(), vec![("If-None-Match", etag.as_str())]].concat();
    pair.both(piped, "sdk tgz 304", "GET", "/sdk/hashcod-constancia-1.0.1.tgz", &inm, b"", &mut out).await;
    pair.both(piped, "sdk head", "HEAD", "/sdk/hashcod-constancia.js", &h, b"", &mut out).await;
    expect_php(&pair, "sdk wheel", "GET", "/sdk/hashcod_constancia-1.0.1-py3-none-any.whl", &h, &mut out).await;
    expect_php(&pair, "sdk unknown", "GET", "/sdk/otro.js", &h, &mut out).await;
    // A public https host with nothing pinned: PHP pins it into domain.txt.
    let https = [h.clone(), vec![("X-Forwarded-Proto", "https")]].concat();
    expect_php(&pair, "pin", "GET", "/integraciones", &https, &mut out).await;
    assert_eq!(std::fs::read_to_string(pair.php_app.join("data_storage/constancia/domain.txt")).unwrap(), "example.com\n");

    // A seeded ledger (issuer key, keys.json, constancias, OpenTimestamps rows) on both sides.
    php_cli(&pair.php_app, SEED);
    sync_data(&pair);
    for (case, method, target) in [
        ("did", "GET", "/.well-known/did.json"),
        ("did head", "HEAD", "/.well-known/did.json"),
        ("integraciones pinned", "GET", "/integraciones"),
        ("constancias", "GET", "/constancias"),
        ("constancias POST", "POST", "/constancias"),
        ("constancias l8", "GET", "/l8/constancias"),
        ("constancias OPTIONS", "OPTIONS", "/constancias"),
        ("constancias TRACE", "TRACE", "/constancias"),
        ("transparencia", "GET", "/transparencia"),
        ("badge vigente", "GET", "/badge/HC-2026-000001.svg"),
        ("badge revocada", "GET", "/badge/HC-2026-000002.svg"),
        ("badge raro", "GET", "/badge/HC-2026-000003.svg"),
        ("badge missing", "GET", "/badge/HC-2026-000999.svg"),
        ("verify missing", "GET", "/verify/HC-2026-000999?h=00"),
        ("vocab pinned", "GET", "/vocab/digital-source-type"),
    ] {
        pair.both(piped, case, method, target, &h, b"", &mut out).await;
    }
    expect_php(&pair, "verify existing", "GET", "/verify/HC-2026-000001", &h, &mut out).await;
    // Public counters: the same rows written on both sides.
    for (case, target) in [("lote", "/verificar-lote"), ("lote again", "/verificar-lote"), ("manifiesto", "/verificar-manifiesto")] {
        pair.both(piped, case, "GET", target, &h, b"", &mut out).await;
    }
    // (PHP alone counted the verification of the existing constancia, which Rust left to it.)
    let p: Vec<_> = hits(&pair.php_app).into_iter().filter(|x| x.1 != "verify_page").collect();
    let r = hits(&pair.rust_app);
    assert_eq!(p, r, "public_hits");
    assert_eq!(r.iter().map(|x| x.2).sum::<i64>(), 4, "{r:?}");

    // Retired keys from config/seal-did-keys.json (valid, duplicate, invalid, inactive, not rows).
    let key = crate::core::constancia_lib::multikey(&[7u8; 32]);
    let history = format!(
        r#"[{{"id":"key-2025-01","publicKeyMultibase":"{key}","active":true}},{{"id":"key-2025-01","publicKeyMultibase":"{key}"}},{{"id":"x","publicKeyMultibase":"{key}"}},{{"id":"key-old","publicKeyMultibase":"zzz"}},{{"id":"key-2024","publicKeyMultibase":"{key}","active":0}},5,null]"#
    );
    pair.put("config/seal-did-keys.json", history.as_bytes());
    pair.both(piped, "did with history", "GET", "/.well-known/did.json", &h, b"", &mut out).await;
    pair.put("data_storage/constancia/domain.txt", b"Firmas.Example.ORG\n");
    pair.both(piped, "did pinned domain", "GET", "/.well-known/did.json", &h, b"", &mut out).await;
    pair.both(piped, "badge pinned domain", "GET", "/badge/HC-2026-000001.svg", &h, b"", &mut out).await;

    // A broken ledger row (inserts are allowed; only updates and deletes are refused).
    sql(&pair, "INSERT INTO ledger (entry_json, prev_hash, entry_hash, created_at) VALUES ('{\"event\":\"x\"}', 'bad', 'bad', 1)");
    pair.both(piped, "transparencia broken", "GET", "/transparencia", &h, b"", &mut out).await;
    // Work PHP would do: a queued mirror write, an anchored head, a missing trigger.
    std::fs::write(pair.rust_app.join("data_storage/constancia/mirror-pending.json"), r#"["HC-2026-000001"]"#).unwrap();
    if pair.rust(piped, "GET", "/constancias", &h, b"").await.is_some() {
        out.push("[mirror pending] Rust answered".into());
    }
    std::fs::remove_file(pair.rust_app.join("data_storage/constancia/mirror-pending.json")).unwrap();
    sql(&pair, "INSERT INTO ledger_anchors (ledger_seq, head_hash, head_json, fingerprint, anchors_json, tsr_primary, created_at) VALUES (1,'h','{}','f','[]',x'00',1)");
    if pair.rust(piped, "GET", "/transparencia", &h, b"").await.is_some() {
        out.push("[anchored] Rust answered".into());
    }
    pair.both(piped, "constancias still", "GET", "/constancias", &h, b"", &mut out).await;
    sql(&pair, "DROP TRIGGER ledger_no_update");
    if pair.rust(piped, "GET", "/badge/HC-2026-000001.svg", &h, b"").await.is_some() {
        out.push("[trigger missing] Rust answered".into());
    }

    // Domain, seed and key id configured (secrets on Rust's side, the environment on PHP's).
    let seed = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, [9u8; 32]);
    let conf = Pair::new(&[("HASHCOD_SEAL_DOMAIN", "Sellos.Example.NET"), ("HASHCOD_SEAL_ED25519_SEED_B64", &seed), ("HASHCOD_SEAL_KEY_ID", "key-2027-02")]).await;
    expect_php(&conf, "did without data dir", "GET", "/.well-known/did.json", &h, &mut out).await;
    conf.put("data_storage/constancia/keys.json", format!(r#"[{{"id":"auto-1","publicKeyMultibase":"{key}","active":true}},{{"id":7}},{{"id":["a"],"publicKeyMultibase":"{key}"}},{{"id":true}}]"#).as_bytes());
    conf.both(piped, "did configured", "GET", "/.well-known/did.json", &h, b"", &mut out).await;
    conf.both(piped, "vocab configured", "GET", "/vocab/digital-source-type", &https, b"", &mut out).await;
    let bad_key = Pair::new(&[("HASHCOD_SEAL_KEY_ID", "no válido")]).await;
    bad_key.put("data_storage/constancia/issuer.seed", format!("{seed}\n").as_bytes());
    bad_key.both(piped, "did auto key", "GET", "/.well-known/did.json", &h, b"", &mut out).await;

    guard.finish(out);
}

/// The templates are PHP's own output with marks in place of the values filled in per request: regenerate and compare.
#[test]
fn templates_match_php() {
    if !php_available() {
        return;
    }
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let tmp = tempfile::tempdir().unwrap();
    let app = tmp.path().join("app");
    std::fs::create_dir_all(&app).unwrap();
    for e in std::fs::read_dir(repo).unwrap().flatten() {
        if e.path().extension().is_some_and(|x| x == "php") {
            std::fs::copy(e.path(), app.join(e.file_name())).unwrap();
        }
    }
    copy_tree(&repo.join("sdk"), &app.join("sdk"));
    let pkg = std::fs::read_to_string(app.join("sdk/js/package.json")).unwrap();
    let v: Value = serde_json::from_str(&pkg).unwrap();
    std::fs::write(app.join("sdk/js/package.json"), pkg.replacen(&format!("\"{}\"", v["version"].as_str().unwrap()), &format!("\"{JSV_MARK}\""), 1)).unwrap();
    let toml = std::fs::read_to_string(app.join("sdk/python/pyproject.toml")).unwrap();
    let toml: Vec<String> = toml.split('\n').map(|l| if l.starts_with("version = \"") { format!("version = \"{PYV_MARK}\"") } else { l.to_string() }).collect();
    std::fs::write(app.join("sdk/python/pyproject.toml"), toml.join("\n")).unwrap();
    let data = tmp.path().join("data");
    std::fs::create_dir_all(&data).unwrap();
    let gen = r#"<?php
require __DIR__ . '/constancia.php';
require_once __DIR__ . '/constancia-docs-page.php';
require_once __DIR__ . '/constancia-home-page.php';
$o = [];
$o[] = constanciaIntegrationsPage(constanciaDomain());
$o[] = constanciaHomePage(constanciaDomain(), ['total' => 9111111, 'vigentes' => 9222222, 'ai' => 9333333, 'bitcoin' => 9444444]);
foreach (['/verificar-lote', '/verificar-manifiesto'] as $u) { ob_start(); constanciaServePublic($u); $o[] = ob_get_clean(); }
echo implode("\0", $o);
"#;
    std::fs::write(app.join("__gen.php"), gen).unwrap();
    let out = Command::new("php")
        .arg("__gen.php")
        .current_dir(&app)
        .env_clear()
        .env("PATH", std::env::var("PATH").unwrap_or_default())
        .env("HASHCOD_SEAL_DOMAIN", DOMAIN_MARK)
        .env("HASHCOD_SEAL_DATA_DIR", &data)
        .output()
        .unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    let text = String::from_utf8(out.stdout).unwrap();
    let parts: Vec<&str> = text.split('\0').collect();
    assert_eq!(parts, [TPL_INTEGRACIONES, TPL_CONSTANCIAS, TPL_LOTE, TPL_MANIFIESTO], "a template no longer matches PHP's page: regenerate it");
}

#[test]
fn numbers_and_pages() {
    assert!(is_number("HC-2026-000001"));
    assert!(!is_number("HC-2026-00001"));
    assert!(!is_number("HC-20a6-000001"));
    assert_eq!(page("/l8/verify/HC-2026-000001"), Some(Page::Verify("HC-2026-000001".into())));
    assert_eq!(page("/badge/HC-2026-000001.svg"), Some(Page::Badge("HC-2026-000001".into())));
    assert_eq!(page("/badge/HC-2026-000001.png"), None);
    assert_eq!(page("/sdk/x"), Some(Page::Sdk("x".into())));
    assert_eq!(page("/constancias/"), None);
    for t in [TPL_INTEGRACIONES, TPL_CONSTANCIAS, TPL_LOTE, TPL_MANIFIESTO] {
        assert!(t.contains(DOMAIN_MARK));
    }
    for m in COUNT_MARKS {
        assert_eq!(TPL_CONSTANCIAS.matches(m).count(), 1);
    }
}

#[test]
fn badge_layout() {
    let svg = badge_svg("HC-2026-000001", Some("vigente"), "x.dev");
    assert!(svg.starts_with("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\""));
    assert!(svg.contains("HC-2026-000001 · vigente"));
    assert!(badge_svg("HC-2026-000001", None, "x.dev").contains("no existe en x.dev"));
}

#[test]
fn tar_header_checksum() {
    let h = tar_header("package/a", 10, 0o644);
    assert_eq!(h.len(), 512);
    let mut copy = h.clone();
    copy[148..156].copy_from_slice(b"        ");
    let sum: u32 = copy.iter().map(|b| *b as u32).sum();
    assert_eq!(&h[148..156], format!("{sum:06o}\0 ").as_bytes());
}
