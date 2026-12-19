//! Parity tests of pq_access.rs (/api/mldsa-access, /api/code-access, /api/crystalsin-access), pqc_actions.rs
//! (/api/pqc-actions) and hin.rs (/api/hin/*) against the real PHP app (`platform_period::harness`): the same requests
//! through router.php and through Rust's whole pipeline (`gates::router_prelude`, then the route's handler).
//!
//! PHP signs and verifies ML-DSA-87 with scripts/mldsa87_access.py (pqcrypto); the parts that need it run only when
//! `python3` with pqcrypto is on PATH (they say so otherwise). Signatures are hedged (random), so signed answers are
//! compared with the signatures masked, and each side's signatures are verified by the other side.

use std::io::Read;

use serde_json::{json, Value};

use super::platform_period::harness::*;
use super::Fut;
use crate::core::{gates, hin, mldsa, pqc_actions, Ctx, Step};
use crate::State;

fn piped<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        let Some(route) = super::route_for(&ctx.path) else { return Step::Php };
        match gates::router_prelude(state, ctx).await {
            Step::Go(()) => (route.handler)(state, ctx).await,
            Step::Halt(r) => Step::Halt(r),
            Step::Php => Step::Php,
        }
    })
}

fn with(base: &[(String, String)], extra: &[(&str, &str)]) -> Vec<(String, String)> {
    let mut v = base.to_vec();
    v.extend(extra.iter().map(|(k, val)| (k.to_string(), val.to_string())));
    v
}

/// The cookies of a signed-in account in its free month with an active period and the policy accepted.
fn member(pair: &Pair) -> String {
    let s = pair.secret();
    let trial = json!(crate::core::auth::now() + 86_400);
    format!("{}; {}; {}", auth_cookie(&s, &[]), consent_cookie(&s, &policy_version()), period_cookie(&s, &[("trialEndsAt", trial)]))
}

fn python_ready(pair: &Pair) -> bool {
    if mldsa::tests::python().is_none() {
        eprintln!("python3 with pqcrypto not on PATH: the ML-DSA parts of this parity test are skipped");
        return false;
    }
    pair.put("scripts/mldsa87_access.py", &std::fs::read(concat!(env!("CARGO_MANIFEST_DIR"), "/../scripts/mldsa87_access.py")).unwrap());
    true
}

/// The value of `key` everywhere in `v` replaced by "<MASK>".
fn mask(v: &mut Value, keys: &[&str]) {
    match v {
        Value::Object(m) => {
            for (k, x) in m.iter_mut() {
                if keys.contains(&k.as_str()) {
                    *x = json!("<MASK>");
                } else {
                    mask(x, keys);
                }
            }
        }
        Value::Array(a) => a.iter_mut().for_each(|x| mask(x, keys)),
        _ => {}
    }
}

/* ------------------------------------------------------------ entry proofs ------------------------------------------------------------ */

fn series() -> (String, String) {
    use sha2::Digest;
    let rows: Vec<String> = (0..9865).map(|i| (0..8).map(|j| format!("{}", (i * 7 + j * 13) % 19 - 9)).collect::<Vec<_>>().join(" ")).collect();
    let digest: String = sha2::Sha256::digest(rows.join("\n").as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
    // The same series as a browser may send it: CRLF, blank lines, tabs and a no-break space between numbers.
    let mut sent = String::new();
    for (i, r) in rows.iter().enumerate() {
        let r = if i % 3 == 0 { r.replacen(' ', "\t", 1) } else if i % 5 == 0 { r.replacen(' ', "\u{a0}", 1) } else { r.clone() };
        sent.push_str(&format!("  {r} \r\n"));
        if i % 100 == 0 {
            sent.push('\n');
        }
    }
    (digest, sent)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn f1_parity_entry_proofs() {
    let Some(guard) = quiet_env().await else { return };
    let (digest, sent) = series();
    let key = "Clave de Crystalsin ñ";
    let key_hash: String = {
        use sha2::Digest;
        sha2::Sha256::digest("ClavedeCrystalsinñ".as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
    };
    let pair = Pair::new(&[("L8_NUMERIC_SERIES_SHA256", &digest), ("HASHCOD_CRYSTALSIN_ACCESS_KEY_SHA256", &key_hash)]).await;
    let mut out = Vec::new();
    let h = browser("10.61.0.1");
    // /api/mldsa-access
    for m in ["GET", "POST", "PUT"] {
        pair.both(piped, &format!("mldsa {m}"), m, "/api/mldsa-access", &refs(&h), b"", &mut out).await;
    }
    // /api/code-access
    pair.both(piped, "code GET", "GET", "/api/code-access", &refs(&h), b"", &mut out).await;
    pair.both(piped, "code PUT", "PUT", "/api/code-access", &refs(&h), b"", &mut out).await;
    let cross = with(&browser("10.61.0.2"), &[("Sec-Fetch-Site", "cross-site")]);
    pair.both(piped, "code cross-site", "POST", "/api/code-access", &refs(&cross), b"{}", &mut out).await;
    let bad_origin = with(&browser("10.61.0.3"), &[("Origin", "https://evil.example")]);
    pair.both(piped, "code bad origin", "POST", "/api/code-access", &refs(&bad_origin), b"{}", &mut out).await;
    let h4 = browser("10.61.0.4");
    pair.both(piped, "code not json", "POST", "/api/code-access", &refs(&h4), b"nope", &mut out).await;
    pair.both(piped, "code no header", "POST", "/api/code-access", &refs(&h4), br#"{"series":"1"}"#, &mut out).await;
    let hs = with(&browser("10.61.0.5"), &[("X-Hashcod-Numeric-Series", " 1 "), ("Origin", "http://example.com")]);
    pair.both(piped, "code no series", "POST", "/api/code-access", &refs(&hs), br#"{"series":5}"#, &mut out).await;
    pair.both(piped, "code wrong series", "POST", "/api/code-access", &refs(&hs), br#"{"series":"1 2 3 4 5 6 7 8"}"#, &mut out).await;
    let body = serde_json::to_vec(&json!({"series": sent})).unwrap();
    let (php, rust) = pair.both(piped, "code right series", "POST", "/api/code-access", &refs(&hs), &body, &mut out).await;
    // Each side's grant opens the access on the other.
    let grant_php = php.cookie("l8_numeric_series_access_v1").unwrap_or_default();
    let grant_rust = rust.and_then(|r| r.cookie("l8_numeric_series_access_v1")).unwrap_or_default();
    for (who, grant) in [("PHP's", &grant_php), ("Rust's", &grant_rust)] {
        let c = format!("l8_numeric_series_access_v1={}", crate::core::auth::raw_url_encode(grant));
        let hc = with(&browser("10.61.0.6"), &[("Cookie", &c)]);
        let (p, _) = pair.both(piped, &format!("code GET with {who} grant"), "GET", "/api/code-access", &refs(&hc), b"", &mut out).await;
        assert_eq!(p.json()["authorized"], true, "{who} grant: {}", String::from_utf8_lossy(&p.body));
    }
    let hr = with(&browser("10.61.0.7"), &[("X-Hashcod-Numeric-Series", "1")]);
    for n in 0..7 {
        pair.both(piped, &format!("code POST {n} towards the limit"), "POST", "/api/code-access", &refs(&hr), b"{}", &mut out).await;
    }

    // /api/crystalsin-access
    pair.both(piped, "crystalsin no policy", "GET", "/api/crystalsin-access", &refs(&h), b"", &mut out).await;
    let c = member(&pair);
    let hm = with(&browser("10.61.1.1"), &[("Cookie", &c)]);
    pair.both(piped, "crystalsin GET", "GET", "/api/crystalsin-access", &refs(&hm), b"", &mut out).await;
    pair.both(piped, "crystalsin PUT", "PUT", "/api/crystalsin-access", &refs(&hm), b"", &mut out).await;
    let hx = with(&browser("10.61.1.2"), &[("Cookie", &c), ("Origin", "https://evil.example")]);
    pair.both(piped, "crystalsin bad origin", "GET", "/api/crystalsin-access", &refs(&hx), b"", &mut out).await;
    pair.both(piped, "crystalsin text body", "POST", "/api/crystalsin-access", &refs(&with(&hm, &[("Content-Type", "text/plain")])), b"x", &mut out).await;
    let hj = with(&hm, &[("Content-Type", "Application/JSON; charset=utf-8")]);
    pair.both(piped, "crystalsin wrong key", "POST", "/api/crystalsin-access", &refs(&hj), br#"{"key":"no"}"#, &mut out).await;
    pair.both(piped, "crystalsin scalar body", "POST", "/api/crystalsin-access", &refs(&hj), br#""x""#, &mut out).await;
    let body = serde_json::to_vec(&json!({"key": key})).unwrap();
    let (php, rust) = pair.both(piped, "crystalsin right key", "POST", "/api/crystalsin-access", &refs(&hj), &body, &mut out).await;
    for (who, grant) in [("PHP's", php.cookie("l8_crystalsin_access_v2")), ("Rust's", rust.and_then(|r| r.cookie("l8_crystalsin_access_v2")))] {
        let cg = format!("{c}; l8_crystalsin_access_v2={}", crate::core::auth::raw_url_encode(&grant.unwrap_or_default()));
        let hg = with(&browser("10.61.1.3"), &[("Cookie", &cg)]);
        let (p, _) = pair.both(piped, &format!("crystalsin with {who} grant"), "GET", "/api/crystalsin-access", &refs(&hg), b"", &mut out).await;
        assert_eq!(p.json()["authorized"], true, "{who} grant");
    }
    guard.finish(out);

    let pair = Pair::new(&[("L8_CODE_ACCESS_REQUIRED", " Off ")]).await;
    let mut out = Vec::new();
    pair.both(piped, "code not required", "POST", "/api/code-access", &refs(&browser("10.61.2.1")), b"", &mut out).await;
    let c = member(&pair);
    pair.both(piped, "crystalsin no key configured", "GET", "/api/crystalsin-access", &refs(&with(&browser("10.61.2.2"), &[("Cookie", &c)])), b"", &mut out).await;
    assert!(out.is_empty(), "{}", out.join("\n"));
}

/* ------------------------------------------------------------ /api/pqc-actions ------------------------------------------------------------ */

/// Recomputes, with the Rust code, every derived value of a successful action answer (from either side) and checks the
/// ML-DSA-87 signature: equal values mean both sides compute the chain the same way.
fn check_receipt(who: &str, body: &Value, hmac_secret: &str, public_key_b64: &str) {
    use hmac::{Hmac, Mac};
    use sha2::{Digest, Sha256, Sha512};
    let key: [u8; 32] = Sha256::digest(format!("hashcod|pqc-actions|hmac|v1|{hmac_secret}").as_bytes()).into();
    let receipt = &body["receipt"];
    let event = &receipt["event"];
    let canonical_event = String::from_utf8(crate::core::phpjson::encode(event, crate::core::phpjson::UNICODE_SLASHES)).unwrap();
    let transition = &receipt["transition"];
    let canonical_transition = String::from_utf8(crate::core::phpjson::encode(transition, crate::core::phpjson::UNICODE_SLASHES)).unwrap();
    let mut m = <Hmac<Sha512> as Mac>::new_from_slice(&key).unwrap();
    m.update(format!("HC-PQC-ACTION-CHAIN-V2\n{}\n{canonical_event}\n{canonical_transition}", receipt["previous_hash"].as_str().unwrap()).as_bytes());
    let hash: String = m.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect();
    assert_eq!(receipt["event_hash"], json!(hash), "{who}: event hash");
    let canonical_receipt = crate::core::phpjson::encode(receipt, crate::core::phpjson::UNICODE_SLASHES);
    let rh: String = Sha256::digest(&canonical_receipt).iter().map(|b| format!("{b:02x}")).collect();
    assert_eq!(body["receipt_hash"], json!(rh), "{who}: receipt hash");
    let message = format!("HC-PQC-ACTION-V1.{}", pqc_actions::b64u(&canonical_receipt));
    assert!(mldsa::verify_b64(public_key_b64, &message, body["pqc"]["signature_b64"].as_str().unwrap()), "{who}: ML-DSA-87 receipt signature");
    let permit = pqc_actions::open(&key, body["permit_token"].as_str().unwrap());
    let Step::Go(Some(permit)) = permit else { panic!("{who}: permit does not open") };
    assert_eq!(permit["event_hash"], json!(hash), "{who}: permit");
}

fn collect(v: &Value, keys: &[&str], out: &mut Vec<String>) {
    match v {
        Value::Object(m) => {
            for (k, x) in m {
                match x {
                    Value::String(s) if keys.contains(&k.as_str()) => out.push(s.clone()),
                    _ => collect(x, keys, out),
                }
            }
        }
        Value::Array(a) => a.iter().for_each(|x| collect(x, keys, out)),
        _ => {}
    }
}

fn compare_masked(case: &str, php: &Resp, rust: &Option<Resp>, keys: &[&str], out: &mut Vec<String>) {
    let Some(rust) = rust else { return out.push(format!("[{case}] Rust handed the request to PHP")) };
    if php.status != rust.status {
        return out.push(format!("[{case}] status {} vs {}: {} | {}", php.status, rust.status, String::from_utf8_lossy(&php.body), String::from_utf8_lossy(&rust.body)));
    }
    let plain = |r: &Resp| r.headers.iter().filter(|(n, _)| n != "set-cookie").cloned().collect::<Vec<_>>();
    if plain(php) != plain(rust) {
        out.push(format!("[{case}] headers {:?} vs {:?}", plain(php), plain(rust)));
    }
    let cookie_shape = |r: &Resp| r.headers.iter().filter(|(n, _)| n == "set-cookie").map(|(_, v)| v.split("; ").skip(1).filter(|p| !p.starts_with("expires=")).collect::<Vec<_>>().join("; ")).collect::<Vec<_>>();
    if cookie_shape(php) != cookie_shape(rust) {
        out.push(format!("[{case}] cookies {:?} vs {:?}", cookie_shape(php), cookie_shape(rust)));
    }
    let (mut a, mut b) = (php.json(), rust.json());
    mask(&mut a, keys);
    mask(&mut b, keys);
    if a != b {
        out.push(format!("[{case}] body\nPHP  {a}\nRust {b}"));
    }
    let shape = |r: &Resp| {
        // The masked values replaced in the raw bytes, in both escapings (with and without `\/`).
        let mut values = Vec::new();
        collect(&r.json(), keys, &mut values);
        values.sort_by_key(|v| std::cmp::Reverse(v.len()));
        let mut body = String::from_utf8_lossy(&r.body).into_owned();
        for v in values {
            for flags in [crate::core::phpjson::UNICODE_SLASHES, crate::core::phpjson::UNICODE] {
                let e = String::from_utf8(crate::core::phpjson::encode(&Value::String(v.clone()), flags)).unwrap();
                body = body.replace(&e[1..e.len() - 1], "<MASK>");
            }
        }
        body.chars().filter(|c| !c.is_ascii_digit()).collect::<String>()
    };
    if !keys.is_empty() && shape(php) != shape(rust) {
        out.push(format!("[{case}] body punctuation differs:\nPHP  {}\nRust {}", String::from_utf8_lossy(&php.body), String::from_utf8_lossy(&rust.body)));
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn f1_parity_pqc_actions() {
    let Some(guard) = quiet_env().await else { return };
    let (pk, sk) = mldsa::keygen_b64().unwrap();
    let hmac = "pqc-hmac-secret-for-tests";
    let pair = Pair::new(&[("HASHCOD_PQC_ACTION_HMAC_SECRET", hmac), ("HASHCOD_ACTION_MLDSA87_PUBLIC_KEY_B64", &pk), ("HASHCOD_ACTION_MLDSA87_SECRET_KEY_B64", &sk)]).await;
    let python = python_ready(&pair);
    let mut out = Vec::new();
    let h = browser("10.62.0.1");
    let mask_session = ["expires_at", "chain_head"];
    let php = pair.php("GET", "/api/pqc-actions", &refs(&h), b"").await;
    let rust = pair.rust(piped, "GET", "/api/pqc-actions", &refs(&h), b"").await;
    compare_masked("bootstrap, new session", &php, &rust, &["expires_at"], &mut out);
    let session = php.cookie(pqc_actions::SESSION_COOKIE).unwrap();
    let rust_session = rust.as_ref().and_then(|r| r.cookie(pqc_actions::SESSION_COOKIE)).unwrap_or_default();
    let cookie = format!("{}={}", pqc_actions::SESSION_COOKIE, crate::core::auth::raw_url_encode(&session));
    let hc = with(&h, &[("Cookie", &cookie)]);
    pair.both(piped, "bootstrap with PHP's session", "GET", "/api/pqc-actions", &refs(&hc), b"", &mut out).await;
    let rc = format!("{}={}", pqc_actions::SESSION_COOKIE, crate::core::auth::raw_url_encode(&rust_session));
    pair.both(piped, "bootstrap with Rust's session", "GET", "/api/pqc-actions", &refs(&with(&h, &[("Cookie", &rc)])), b"", &mut out).await;
    pair.both(piped, "public key", "GET", "/api/pqc-actions?action=%20Public-Key", &refs(&hc), b"", &mut out).await;
    pair.both(piped, "PUT", "PUT", "/api/pqc-actions", &refs(&hc), b"", &mut out).await;
    pair.both(piped, "cross origin", "GET", "/api/pqc-actions", &refs(&with(&h, &[("Origin", "https://evil.example")])), b"", &mut out).await;
    pair.both(piped, "no XHR", "POST", "/api/pqc-actions", &refs(&hc), b"{}", &mut out).await;
    let hx = with(&hc, &[("X-Requested-With", "xmlhttprequest")]);
    pair.both(piped, "not JSON type", "POST", "/api/pqc-actions", &refs(&with(&hx, &[("Content-Type", "text/plain")])), b"{}", &mut out).await;
    pair.both(piped, "invalid JSON", "POST", "/api/pqc-actions", &refs(&hx), b"[1", &mut out).await;
    pair.both(piped, "sequence conflict", "POST", "/api/pqc-actions", &refs(&hx), br#"{"seq":4}"#, &mut out).await;
    pair.both(piped, "bad event id", "POST", "/api/pqc-actions", &refs(&hx), br#"{"seq":1,"event_id":"short"}"#, &mut out).await;
    pair.both(piped, "stale event", "POST", "/api/pqc-actions", &refs(&hx), br#"{"seq":1,"event_id":"evt-00000001","client_ts":5}"#, &mut out).await;
    if python {
        let now_ms = (crate::core::auth::now() * 1000).to_string();
        let action = |seq: u32, id: &str| format!(r#"{{"seq":{seq},"event_id":"{id}","client_ts":{now_ms},"kind":" API.Mutation ","target":"bot\u0001ón x","tool_id":"tool/1","request_path":"/api/x?y=1","method":"post"}}"#);
        let keys = ["server_ts", "event_hash", "previous_hash", "norm_scaled_1e6", "transit_scalar", "transition_product", "vector_commitment_sha256", "receipt_hash", "permit_token", "signature_b64", "chain_head"];
        let php = pair.php("POST", "/api/pqc-actions?from=test", &refs(&hx), action(1, "evt-00000001").as_bytes()).await;
        let rust = pair.rust(piped, "POST", "/api/pqc-actions?from=test", &refs(&hx), action(1, "evt-00000001").as_bytes()).await;
        compare_masked("action 1", &php, &rust, &keys, &mut out);
        check_receipt("PHP", &php.json(), hmac, &pk);
        if let Some(r) = &rust {
            check_receipt("Rust", &r.json(), hmac, &pk);
        }
        // Same state on both sides, then the next action on each, and the files they leave.
        let (pf, _) = pair.files("security/pqc-actions");
        let state = pf.iter().find(|(n, c)| n.starts_with("session-") && String::from_utf8_lossy(c).contains("\"last_seq\":1,")).unwrap();
        pair.put(&format!("data_storage/security/pqc-actions/{}", state.0), &state.1);
        let php = pair.php("POST", "/api/pqc-actions", &refs(&hx), action(2, "evt-00000002").as_bytes()).await;
        let rust = pair.rust(piped, "POST", "/api/pqc-actions", &refs(&hx), action(2, "evt-00000002").as_bytes()).await;
        compare_masked("action 2", &php, &rust, &keys, &mut out);
        assert_eq!(php.json()["receipt"]["previous_hash"], rust.as_ref().unwrap().json()["receipt"]["previous_hash"], "both continue the same chain");
        check_receipt("Rust 2", &rust.as_ref().unwrap().json(), hmac, &pk);
        pair.both(piped, "replayed event", "POST", "/api/pqc-actions", &refs(&hx), action(3, "evt-00000002").as_bytes(), &mut out).await;
        let (pf, rf) = pair.files("security/pqc-actions");
        let names = |f: &Vec<(String, Vec<u8>)>| f.iter().map(|(n, _)| n.clone()).collect::<Vec<_>>();
        assert_eq!(names(&pf), names(&rf), "files");
        for ((n, p), (_, r)) in pf.iter().zip(&rf) {
            let (mut a, mut b): (Value, Value) = if n.ends_with(".jsonl") {
                let last = |x: &[u8]| serde_json::from_str(String::from_utf8_lossy(x).lines().last().unwrap()).unwrap();
                (last(p), last(r))
            } else {
                (serde_json::from_slice(p).unwrap_or(Value::Null), serde_json::from_slice(r).unwrap_or(Value::Null))
            };
            mask(&mut a, &keys);
            mask(&mut b, &keys);
            mask(&mut a, &["rate_window", "updated_at"]);
            mask(&mut b, &["rate_window", "updated_at"]);
            assert_eq!(a, b, "{n}");
        }
        use std::os::unix::fs::PermissionsExt;
        for root in [&pair.php_app, &pair.rust_app] {
            let mode = std::fs::metadata(root.join("data_storage/security/pqc-actions").join(&state.0)).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600, "state file mode");
        }
    }
    let _ = mask_session;
    guard.finish(out);

    // No keypair and auto-generation off: inactive, and signing unavailable.
    let pair = Pair::new(&[("HASHCOD_PQC_ACTION_HMAC_SECRET", hmac), ("HASHCOD_ACTION_MLDSA87_AUTO_GENERATE", "off")]).await;
    let mut out = Vec::new();
    let php = pair.php("GET", "/api/pqc-actions?action=public-key", &refs(&h), b"").await;
    let rust = pair.rust(piped, "GET", "/api/pqc-actions?action=public-key", &refs(&h), b"").await;
    compare_masked("inactive key", &php, &rust, &[], &mut out);
    let session = php.cookie(pqc_actions::SESSION_COOKIE).unwrap();
    let cookie = format!("{}={}", pqc_actions::SESSION_COOKIE, crate::core::auth::raw_url_encode(&session));
    let hx = with(&h, &[("Cookie", &cookie), ("X-Requested-With", "XMLHttpRequest")]);
    pair.both(piped, "signing unavailable", "POST", "/api/pqc-actions", &refs(&hx), br#"{"seq":1,"event_id":"evt-00000001"}"#, &mut out).await;
    // Each side's first GET made its own session (a random id); the POST used PHP's on both.
    let (pf, rf) = pair.files("security/pqc-actions");
    for f in &pf {
        assert!(rf.iter().any(|r| r.0 == f.0), "{} on both sides without a keypair", f.0);
    }
    assert_eq!(rf.len(), pf.len() + 1, "files without a keypair: {:?}", rf.iter().map(|f| &f.0).collect::<Vec<_>>());
    assert!(out.is_empty(), "{}", out.join("\n"));
    // Auto-generation on and no keypair: PHP generates and stores it, so Rust leaves it to PHP.
    let pair = Pair::new(&[("HASHCOD_PQC_ACTION_HMAC_SECRET", hmac)]).await;
    assert!(pair.rust(piped, "GET", "/api/pqc-actions", &refs(&h), b"").await.is_none());
}

// ------------------------------------------------------------ /api/hin/ ------------------------------------------------------------

fn unzip(bytes: &[u8]) -> Vec<(String, Vec<u8>, u16)> {
    let mut out = Vec::new();
    let mut i = 0;
    while i + 30 <= bytes.len() && bytes[i..i + 4] == [0x50, 0x4b, 0x03, 0x04] {
        let u16_at = |o: usize| u16::from_le_bytes([bytes[o], bytes[o + 1]]);
        let u32_at = |o: usize| u32::from_le_bytes([bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]]);
        let method = u16_at(i + 8);
        let csize = u32_at(i + 18) as usize;
        let nlen = u16_at(i + 26) as usize;
        let elen = u16_at(i + 28) as usize;
        let name = String::from_utf8_lossy(&bytes[i + 30..i + 30 + nlen]).into_owned();
        let start = i + 30 + nlen + elen;
        let data = &bytes[start..start + csize];
        let content = if method == 8 {
            let mut d = Vec::new();
            flate2::read::DeflateDecoder::new(data).read_to_end(&mut d).unwrap();
            d
        } else {
            data.to_vec()
        };
        out.push((name, content, method));
        i = start + csize;
    }
    out
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn f1_parity_hin() {
    let Some(guard) = quiet_env().await else { return };
    let (pk, sk) = mldsa::keygen_b64().unwrap();
    let kp = json!({"public_key_b64": pk, "secret_key_b64": sk}).to_string();
    let pair = Pair::new(&[("L8_HIN_CARD_MLDSA87_KEYPAIR_JSON", &kp)]).await;
    let python = python_ready(&pair);
    let mut out = Vec::new();
    let c = member(&pair);
    let h = with(&browser("10.63.0.1"), &[("Cookie", &c)]);
    pair.both(piped, "no period", "POST", "/api/hin/train", &refs(&browser("10.63.0.2")), b"{}", &mut out).await;

    // Training and pruning: deterministic, so the answers must be byte for byte the same.
    for (case, body) in [
        ("train default", r#"{"mrn":5,"Ymrn":1}"#),
        ("train 200 steps", r#"{"mrn":6,"Ymrn":0.9,"steps":200}"#),
        ("train obd", r#"{"mrn":8,"y":1.3,"steps":400,"technique":"obd","sparsity":0.3}"#),
        ("train obs", r#"{"mrn":13,"Ymrn":2,"steps":1000,"technique":"obs","sparsity":0.85}"#),
        ("train obs small", r#"{"mrn":3,"Ymrn":0.1,"steps":5000,"technique":"obs","sparsity":0.5}"#),
        ("train sparsity cap", r#"{"mrn":7,"Ymrn":1.5,"steps":50,"technique":"obd","sparsity":3}"#),
        ("train bad technique", r#"{"mrn":5,"Ymrn":1,"technique":"magic"}"#),
        ("train out of range", r#"{"mrn":14,"Ymrn":1}"#),
        ("train not json", "nope"),
    ] {
        let (p, _) = pair.both(piped, case, "POST", "/api/hin/train", &refs(&h), body.as_bytes(), &mut out).await;
        if case == "train obs" {
            assert_eq!(p.json()["removedCount"], 30, "{}", String::from_utf8_lossy(&p.body));
        }
    }
    pair.both(piped, "train GET", "GET", "/api/hin/train", &refs(&h), b"", &mut out).await;
    pair.both(piped, "train cross-site", "POST", "/api/hin/train", &refs(&with(&h, &[("Sec-Fetch-Site", "cross-site")])), b"{}", &mut out).await;
    pair.both(piped, "train other origin", "POST", "/api/hin/train", &refs(&with(&h, &[("Origin", "https://example.com:8443")])), b"{}", &mut out).await;
    pair.both(piped, "train same origin", "POST", "/api/hin/train", &refs(&with(&h, &[("Origin", "https://EXAMPLE.com")])), br#"{"mrn":4,"Ymrn":0.5}"#, &mut out).await;
    pair.both(piped, "train too large", "POST", "/api/hin/train", &refs(&h), format!(r#"{{"x":"{}"}}"#, "a".repeat(2100)).as_bytes(), &mut out).await;
    let hr = with(&browser("10.63.0.3"), &[("Cookie", &c)]);
    for n in 0..16 {
        pair.both(piped, &format!("train {n} towards the limit"), "POST", "/api/hin/train", &refs(&hr), b"[]", &mut out).await;
    }
    // A string where a number goes: PHP's numeric-string rules.
    assert!(pair.rust(piped, "POST", "/api/hin/train", &refs(&h), br#"{"mrn":5,"Ymrn":"1"}"#).await.is_none());

    // The factory gate.
    let now = crate::core::auth::now();
    let code = hin::gate_code(&sk, now / 300 * 300);
    let dashed = format!("{}-{}", &code[..4], &code[4..]).to_ascii_lowercase();
    for (case, body) in [
        ("gate right code", json!({"code": dashed})),
        ("gate wrong code", json!({"code": "0000-0000"})),
        ("gate short", json!({"code": "12"})),
        ("gate no code", json!({})),
    ] {
        pair.both(piped, case, "POST", "/api/hin/gate-check", &refs(&h), body.to_string().as_bytes(), &mut out).await;
    }
    pair.both(piped, "gate too large", "POST", "/api/hin/gate-check", &refs(&h), "x".repeat(600).as_bytes(), &mut out).await;

    // Signed cards.
    pair.both(piped, "sign GET", "GET", "/api/hin/sign-card", &refs(&h), b"", &mut out).await;
    pair.both(piped, "sign invalid", "POST", "/api/hin/sign-card", &refs(&h), br#"{"mrn":5,"Ymrn":1,"steps":3,"status":"raro"}"#, &mut out).await;
    pair.both(piped, "sign not json", "POST", "/api/hin/sign-card", &refs(&h), b"{", &mut out).await;
    pair.both(piped, "activate bad id", "GET", "/api/hin/activate-card?id=xyz", &refs(&h), b"", &mut out).await;
    pair.both(piped, "activate unknown", "GET", "/api/hin/activate-card?id=0123456789abcdef01234567", &refs(&h), b"", &mut out).await;
    pair.both(piped, "activate POST", "POST", "/api/hin/activate-card", &refs(&h), b"", &mut out).await;
    if python {
        let body = br#"{"mrn":9,"Ymrn":1.25,"steps":1200,"status":"entrenando"}"#;
        let keys = ["id", "signature_b64", "signed_at", "created_at"];
        let php = pair.php("POST", "/api/hin/sign-card", &refs(&h), body).await;
        let rust = pair.rust(piped, "POST", "/api/hin/sign-card", &refs(&h), body).await;
        compare_masked("sign card", &php, &rust, &keys, &mut out);
        let (pid, rid) = (php.json()["id"].as_str().unwrap().to_string(), rust.as_ref().unwrap().json()["id"].as_str().unwrap().to_string());
        let (pf, rf) = pair.files("hin_cards");
        let read = |f: &Vec<(String, Vec<u8>)>, id: &str| f.iter().find(|(n, _)| *n == format!("{id}.json")).unwrap().1.clone();
        let (precord, rrecord) = (read(&pf, &pid), read(&rf, &rid));
        let (mut a, mut b): (Value, Value) = (serde_json::from_slice(&precord).unwrap(), serde_json::from_slice(&rrecord).unwrap());
        assert_eq!(a["canonical"], b["canonical"], "the signed bytes");
        mask(&mut a, &keys);
        mask(&mut b, &keys);
        mask(&mut a, &["created_at"]);
        mask(&mut b, &["created_at"]);
        assert_eq!(a, b, "stored records");
        // Each side's card, given to both: the other side verifies it and activates it.
        pair.put(&format!("data_storage/hin_cards/{rid}.json"), &rrecord);
        pair.put(&format!("data_storage/hin_cards/{pid}.json"), &precord);
        for (who, id) in [("PHP's", &pid), ("Rust's", &rid)] {
            let (p, _) = pair.both(piped, &format!("activate {who} card"), "GET", &format!("/api/hin/activate-card?id={id}"), &refs(&h), b"", &mut out).await;
            assert_eq!(p.status, 200, "{who}: {}", String::from_utf8_lossy(&p.body));
            pair.both(piped, &format!("activate {who} card again"), "GET", &format!("/api/hin/activate-card?id={id}"), &refs(&h), b"", &mut out).await;
        }
        let (pf, rf) = pair.files("hin_cards");
        assert_eq!(pf.len(), rf.len());
        for ((n, p), (_, r)) in pf.iter().zip(&rf) {
            let (mut a, mut b): (Value, Value) = (serde_json::from_slice(p).unwrap(), serde_json::from_slice(r).unwrap());
            mask(&mut a, &["activated_at"]);
            mask(&mut b, &["activated_at"]);
            assert_eq!(a, b, "{n} after activation");
        }
        // A tampered card is refused by both.
        let mut t: Value = serde_json::from_slice(&precord).unwrap();
        t["package"]["training"]["steps"] = json!(1);
        pair.put("data_storage/hin_cards/aaaaaaaaaaaaaaaaaaaaaaaa.json", t.to_string().as_bytes());
        pair.both(piped, "activate tampered card", "GET", "/api/hin/activate-card?id=aaaaaaaaaaaaaaaaaaaaaaaa", &refs(&h), b"", &mut out).await;

        // The export .zip, untrained and with a trained state from /api/hin/train.
        let trained = pair.php("POST", "/api/hin/train", &refs(&with(&browser("10.63.0.9"), &[("Cookie", &c)])), br#"{"mrn":6,"Ymrn":0.9,"steps":300,"technique":"obs","sparsity":0.2}"#).await;
        let state = trained.json()["state"].clone();
        for (case, body) in [
            ("export untrained", json!({"mrn": 5, "Ymrn": 1, "steps": 0})),
            ("export trained", json!({"mrn": 6, "Ymrn": 0.9, "steps": 300, "status": "activo", "state": state})),
            ("export odd status", json!({"mrn": 13, "y": 2, "steps": 99_999_999, "status": "<b>"})),
        ] {
            let bytes = body.to_string();
            let php = pair.php("POST", "/api/hin/export-package", &refs(&h), bytes.as_bytes()).await;
            let rust = pair.rust(piped, "POST", "/api/hin/export-package", &refs(&h), bytes.as_bytes()).await.unwrap();
            assert_eq!((php.status, &php.headers), (rust.status, &rust.headers), "{case}: status and headers");
            let (pz, rz) = (unzip(&php.body), unzip(&rust.body));
            assert_eq!(pz.iter().map(|e| (&e.0, e.2)).collect::<Vec<_>>(), rz.iter().map(|e| (&e.0, e.2)).collect::<Vec<_>>(), "{case}: zip entries");
            assert_eq!(String::from_utf8_lossy(&pz[0].1), String::from_utf8_lossy(&rz[0].1), "{case}: card.svg");
            let (pj, rj) = (String::from_utf8(pz[1].1.clone()).unwrap(), String::from_utf8(rz[1].1.clone()).unwrap());
            let strip = |s: &str| {
                let mut v: Value = serde_json::from_str(s).unwrap();
                mask(&mut v, &["signature_b64", "created_at", "signed_at", "value"]);
                v
            };
            assert_eq!(strip(&pj), strip(&rj), "{case}: hin-package.json");
            let lines = |s: &str| s.lines().map(|l| l.chars().take_while(|c| *c == ' ').count()).collect::<Vec<_>>();
            assert_eq!(lines(&pj), lines(&rj), "{case}: pretty-print layout");
            // Rust's signature and integrity hash hold, under the platform key.
            let mut pkg: Value = serde_json::from_str(&rj).unwrap();
            let sig = pkg["signature"]["signature_b64"].as_str().unwrap().to_string();
            let integrity = pkg["integrity_hash"]["value"].as_str().unwrap().to_string();
            pkg["integrity_hash"] = Value::Null;
            use sha2::Digest;
            let h2: String = sha2::Sha256::digest(crate::core::phpjson::encode(&pkg, crate::core::phpjson::UNICODE_SLASHES)).iter().map(|b| format!("{b:02x}")).collect();
            assert_eq!(h2, integrity, "{case}: integrity hash");
            pkg["signature"] = Value::Null;
            let canonical = String::from_utf8(crate::core::phpjson::encode(&pkg, crate::core::phpjson::UNICODE_SLASHES)).unwrap();
            assert!(mldsa::verify_b64(&pk, &canonical, &sig), "{case}: signature");
        }
    }
    pair.both(piped, "export GET", "GET", "/api/hin/export-package", &refs(&h), b"", &mut out).await;
    pair.both(piped, "export invalid", "POST", "/api/hin/export-package", &refs(&h), br#"{"mrn":2,"Ymrn":1}"#, &mut out).await;
    pair.both(piped, "export bad state", "POST", "/api/hin/export-package", &refs(&h), br#"{"mrn":5,"Ymrn":1,"state":{"w":[1],"v":[],"b":0}}"#, &mut out).await;
    pair.both(piped, "export not json", "POST", "/api/hin/export-package", &refs(&h), b"x", &mut out).await;
    pair.both(piped, "export too large", "POST", "/api/hin/export-package", &refs(&h), "x".repeat(9000).as_bytes(), &mut out).await;
    guard.finish(out);

    // No card keypair yet: PHP generates and stores it, so Rust leaves those requests to PHP (and only those).
    let pair = Pair::new(&[]).await;
    let c = member(&pair);
    let h = with(&browser("10.63.1.1"), &[("Cookie", &c)]);
    assert!(pair.rust(piped, "POST", "/api/hin/sign-card", &refs(&h), br#"{"mrn":5,"Ymrn":1,"steps":0,"status":"activo"}"#).await.is_none());
    assert!(pair.rust(piped, "POST", "/api/hin/gate-check", &refs(&h), br#"{"code":"ABCD-1234"}"#).await.is_none());
    let mut out = Vec::new();
    pair.both(piped, "gate short code without keypair", "POST", "/api/hin/gate-check", &refs(&h), br#"{"code":"AB"}"#, &mut out).await;
    pair.both(piped, "sign invalid without keypair", "POST", "/api/hin/sign-card", &refs(&h), br#"{"mrn":1}"#, &mut out).await;
    assert!(out.is_empty(), "{}", out.join("\n"));
}

/* ------------------------------------------------------------ unit ------------------------------------------------------------ */

#[test]
fn mt_rand_like_php() {
    if !php_available() {
        return;
    }
    let out = std::process::Command::new("php").args(["-r", "mt_srand(5000022); for($i=0;$i<700;$i++) echo mt_rand(0,1000),' '; mt_srand(7); echo mt_rand(0, 4294967295), ' ', mt_rand(-5, 5);"]).output().unwrap();
    let php = String::from_utf8_lossy(&out.stdout).into_owned();
    let mut mt = hin::Mt19937::new(5_000_022);
    let mut rust: Vec<String> = (0..700).map(|_| mt.range(0, 1000).to_string()).collect();
    let mut mt = hin::Mt19937::new(7);
    rust.push(mt.range(0, 4_294_967_295).to_string());
    rust.push(mt.range(-5, 5).to_string());
    assert_eq!(php.trim(), rust.join(" "));
}

#[test]
fn hin_names_and_validation() {
    assert_eq!(hin::name(6, 0.9), "HIN 6mrn 0.9Ymrn");
    assert_eq!(hin::name(13, 2.0), "HIN 13mrn 2Ymrn");
    assert_eq!(hin::file_name(5, 1.25), "HIN-5mrn-1.25Ymrn");
    let p = hin::package(9, 1.25, "activo", 4);
    assert!(hin::validate(&p));
    let mut bad = p.clone();
    bad["topology"]["edges"][0] = json!([0, 0]);
    assert!(!hin::validate(&bad));
    let mut bad = p.clone();
    bad["params"]["w"][0] = json!(7);
    assert!(!hin::validate(&bad));
    let mut bad = p.clone();
    bad["name"] = json!("HIN 9mrn 1.3Ymrn");
    assert!(!hin::validate(&bad));
}

#[test]
fn numeric_series_split_like_pcre() {
    // Exercised against PHP in f1_parity_entry_proofs; here the edge cases of the splitting.
    let line = "1\u{a0}2 3\t4  5\u{2003}6 7 8";
    assert_eq!(line.split(|c: char| c.is_whitespace()).filter(|s| !s.is_empty()).count(), 8);
}
