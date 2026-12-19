//! OpencriptG › Consigna, public link side (hashcod-consigna-lib.php, docs/OPENCRIPTG_CONSIGNA.md): the 80-bit
//! HMAC-SHA-256 signature of a FileCodeBox pickup code (`consignaSign`), keyed from the platform's data key, the 404 page
//! of a link that does not check out (`consignaNotFound`), and the download itself (`consignaServe`'s curl call).
//!
//! The download goes to FileCodeBox over HTTPS on 127.0.0.1 only, and curl trusts nothing but FileCodeBox's own
//! certificate (`data_storage/consigna-tls/cert.pem`, self-signed, `CA:TRUE`, `IP:127.0.0.1`), pinned by its public key.
//! Here the server must present exactly that certificate, and its handshake signature is checked with it. Before that
//! is relied on, `tls_check` makes sure curl would accept the same certificate for the same address (the URL host is
//! 127.0.0.1, the certificate names that address, it is within its validity, and no key-usage extension restricts it);
//! when it cannot tell, the caller hands the request to PHP before any step runs.

use std::sync::Arc;
use std::time::Duration;

use http_body_util::{BodyExt, Full};
use hyper::body::Bytes;
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{DigitallySignedStruct, SignatureScheme};

use super::raas_php as php;

/// `consignaKey($purpose)`: `hash_hmac('sha256', "consigna|$purpose|v1", secretsDataKey(), true)`.
pub fn key(data_key: &[u8; 32], purpose: &str) -> [u8; 32] {
    php::hmac_sha256(data_key, format!("consigna|{purpose}|v1").as_bytes())
}

/// `consignaB32($bin)`: base32 (a–z, 2–7), the last group padded with zero bits, no `=`.
pub fn b32(bin: &[u8]) -> String {
    const ALPHA: &[u8] = b"abcdefghijklmnopqrstuvwxyz234567";
    let bits: String = bin.iter().map(|b| format!("{b:08b}")).collect();
    bits.as_bytes()
        .chunks(5)
        .map(|chunk| {
            let mut v = 0usize;
            for i in 0..5 {
                v = v * 2 + usize::from(chunk.get(i) == Some(&b'1'));
            }
            ALPHA[v] as char
        })
        .collect()
}

/// `consignaSign($code)`: 16 base32 characters of the first 10 bytes of the HMAC.
pub fn sign(data_key: &[u8; 32], code: &str) -> String {
    let mac = php::hmac_sha256(&key(data_key, "link"), format!("consigna-link|{code}").as_bytes());
    b32(&mac[..10])
}

/// `/c/<código>.<firma>` (router.php's pattern): the code and the signature.
pub fn parse_link(uri: &str) -> Option<(&str, &str)> {
    let rest = uri.strip_prefix("/c/")?;
    let (code, sig) = rest.split_once('.')?;
    let code_ok = (4..=12).contains(&code.len()) && code.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit());
    let sig_ok = sig.len() == 16 && sig.bytes().all(|b| b.is_ascii_lowercase() || (b'2'..=b'7').contains(&b));
    (code_ok && sig_ok).then_some((code, sig))
}

/// The body of `consignaNotFound()`.
pub const NOT_FOUND_PAGE: &str = concat!(
    r#"<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>No encontrado · Hashcod</title>"#,
    r#"<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#fafafa;color:#171717;font:15px/1.5 system-ui,sans-serif">"#,
    r#"<main style="max-width:420px;padding:28px;border:1px solid #e5e5e5;border-radius:16px;background:#fff;text-align:center">"#,
    r#"<h1 style="font-size:19px;margin:0 0 8px">Este enlace no existe</h1><p style="margin:0;color:#525252">Revisa que el QR o el enlace estén completos. "#,
    r#"Lo guardado en la consigna de OpencriptG no caduca: si el enlace es correcto, vuelve a intentarlo.</p></main></body></html>"#,
);

/* ------------------------------------------------------------ the download ------------------------------------------------------------ */

/// `consignaBase()`: `HASHCOD_CONSIGNA_URL` (or `https://127.0.0.1:8097`) without its final slashes; `None` when it is not
/// https (PHP throws: 503).
pub fn base() -> Option<String> {
    let v = super::ussd_webhook::trim(&php::getenv("HASHCOD_CONSIGNA_URL")).to_string();
    let v = if v.is_empty() || v == "0" { "https://127.0.0.1:8097".to_string() } else { v };
    let v = v.trim_end_matches('/').to_string();
    v.to_ascii_lowercase().starts_with("https://").then_some(v)
}

/// `consignaTlsDir() . '/cert.pem'`.
pub fn cert_path(app: &std::path::Path) -> std::path::PathBuf {
    let d = super::ussd_webhook::trim(&php::getenv("HASHCOD_CONSIGNA_TLS_DIR")).to_string();
    let dir = if d.is_empty() { app.join("data_storage/consigna-tls").to_string_lossy().into_owned() } else { d };
    std::path::PathBuf::from(dir.trim_end_matches('/')).join("cert.pem")
}

/// What `consignaTlsOptions()` and the address allow.
#[derive(Debug, PartialEq)]
pub enum Tls {
    /// PHP throws before the call (no https URL, no readable certificate): «La consigna no está disponible ahora.»
    Refused,
    /// The certificate (DER) the server must present.
    Pinned(Vec<u8>),
    /// A case only curl and OpenSSL decide.
    Php,
}

/// A minimal DER reader: `(tag, content, rest)`.
fn der(b: &[u8]) -> Option<(u8, &[u8], &[u8])> {
    let (&tag, rest) = b.split_first()?;
    let (&l0, rest) = rest.split_first()?;
    let (len, rest) = if l0 < 0x80 {
        (l0 as usize, rest)
    } else {
        let n = (l0 & 0x7f) as usize;
        if n == 0 || n > 4 || rest.len() < n {
            return None;
        }
        (rest[..n].iter().fold(0usize, |a, &x| (a << 8) | x as usize), &rest[n..])
    };
    (rest.len() >= len).then(|| (tag, &rest[..len], &rest[len..]))
}

/// A UTCTime / GeneralizedTime (`YYMMDDHHMMSSZ` / `YYYYMMDDHHMMSSZ`) as Unix seconds.
fn der_time(tag: u8, v: &[u8]) -> Option<i64> {
    let s = std::str::from_utf8(v).ok()?;
    let s = s.strip_suffix('Z')?;
    let (year, rest) = match tag {
        0x17 if s.len() == 12 => {
            let y: i64 = s[..2].parse().ok()?;
            (if y >= 50 { 1900 + y } else { 2000 + y }, &s[2..])
        }
        0x18 if s.len() == 14 => (s[..4].parse().ok()?, &s[4..]),
        _ => return None,
    };
    if !rest.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let n = |i: usize| rest[i..i + 2].parse::<i64>().ok();
    let date = chrono::NaiveDate::from_ymd_opt(year as i32, n(0)? as u32, n(2)? as u32)?;
    let t = date.and_hms_opt(n(4)? as u32, n(6)? as u32, n(8)? as u32)?;
    Some(t.and_utc().timestamp())
}

/// What curl would check of FileCodeBox's certificate, read from its DER: `(not_before, not_after, names 127.0.0.1,
/// restricted)`. `None` where the structure is not read here.
fn cert_facts(cert: &[u8]) -> Option<(i64, i64, bool, bool)> {
    let (_, c, _) = der(cert).filter(|t| t.0 == 0x30)?;
    let (_, tbs, _) = der(c).filter(|t| t.0 == 0x30)?;
    let mut rest = tbs;
    let (tag, _, r) = der(rest)?;
    if tag == 0xa0 {
        rest = r;
    }
    let (_, _, r) = der(rest)?; // serial
    let (_, _, r) = der(r)?; // signature algorithm
    let (_, _, r) = der(r)?; // issuer
    let (vt, validity, r) = der(r)?;
    if vt != 0x30 {
        return None;
    }
    let (t1, nb, vr) = der(validity)?;
    let (t2, na, _) = der(vr)?;
    let (not_before, not_after) = (der_time(t1, nb)?, der_time(t2, na)?);
    let (_, _, r) = der(r)?; // subject
    let (_, _, mut r) = der(r)?; // subject public key info
    let (mut names, mut restricted) = (false, false);
    while !r.is_empty() {
        let (tag, v, next) = der(r)?;
        r = next;
        if tag != 0xa3 {
            continue;
        }
        let (_, mut exts, _) = der(v).filter(|t| t.0 == 0x30)?;
        while !exts.is_empty() {
            let (_, ext, next) = der(exts)?;
            exts = next;
            let (_, oid, er) = der(ext)?;
            let (tag, val, er2) = der(er)?;
            let value = if tag == 0x01 { der(er2)?.1 } else { val };
            match oid {
                [0x55, 0x1d, 0x11] => {
                    let (_, mut gns, _) = der(value)?;
                    while !gns.is_empty() {
                        let (tag, v, next) = der(gns)?;
                        gns = next;
                        names |= tag == 0x87 && v == [127, 0, 0, 1];
                    }
                }
                [0x55, 0x1d, 0x0f] | [0x55, 0x1d, 0x25] | [0x60, 0x86, 0x48, 0x01, 0x86, 0xf8, 0x42, 0x01, 0x01] => restricted = true,
                _ => {}
            }
        }
    }
    Some((not_before, not_after, names, restricted))
}

/// `consignaBase()` + `consignaTlsOptions()` for this request (see the module notes).
pub fn tls_check(app: &std::path::Path, now: i64) -> Tls {
    let Some(base) = base() else { return Tls::Refused };
    let Ok(pem) = std::fs::read(cert_path(app)) else { return Tls::Refused };
    let text = String::from_utf8_lossy(&pem);
    let Some(start) = text.find("-----BEGIN CERTIFICATE-----") else { return Tls::Php };
    let body = &text[start + 27..];
    let Some(end) = body.find("-----END CERTIFICATE-----") else { return Tls::Php };
    let b64: String = body[..end].chars().filter(|c| !c.is_whitespace()).collect();
    use base64::Engine;
    let Ok(cert) = base64::engine::general_purpose::STANDARD.decode(b64) else { return Tls::Php };
    let host = base[8..].split(['/', '?', '#']).next().unwrap_or("");
    let host = host.rsplit_once(':').filter(|(_, p)| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit())).map_or(host, |(h, _)| h);
    match cert_facts(&cert) {
        Some((nb, na, true, false)) if host == "127.0.0.1" && nb <= now && now <= na => Tls::Pinned(cert),
        _ => Tls::Php,
    }
}

/// Accepts exactly the pinned certificate, and checks the handshake signature with it.
#[derive(Debug)]
struct Pinned {
    cert: Vec<u8>,
    provider: Arc<rustls::crypto::CryptoProvider>,
}

impl ServerCertVerifier for Pinned {
    fn verify_server_cert(&self, end_entity: &CertificateDer<'_>, _: &[CertificateDer<'_>], _: &ServerName<'_>, _: &[u8], _: UnixTime) -> Result<ServerCertVerified, rustls::Error> {
        if end_entity.as_ref() == self.cert.as_slice() {
            Ok(ServerCertVerified::assertion())
        } else {
            Err(rustls::Error::InvalidCertificate(rustls::CertificateError::UnknownIssuer))
        }
    }
    fn verify_tls12_signature(&self, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(message, cert, dss, &self.provider.signature_verification_algorithms)
    }
    fn verify_tls13_signature(&self, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(message, cert, dss, &self.provider.signature_verification_algorithms)
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.provider.signature_verification_algorithms.supported_schemes()
    }
}

/// How the download ended.
#[derive(Debug, PartialEq)]
pub enum Fetch {
    /// No answer at all (`curl_exec` false with no status): 503.
    Unreachable,
    /// FileCodeBox answered, but not with a file (`{"code":404}`, an error, an empty body): the 404 page.
    NotFound,
    /// A file: the headers PHP copies, then its bytes (none for HEAD; what arrived, if the transfer broke).
    File { content_type: String, disposition: String, length: Option<String>, body: Vec<u8> },
}

/// `preg_match('#^[\w.+-]+/[\w.+-]+(;\s*charset=[\w-]+)?$#i', $type)`.
fn plain_type(t: &str) -> bool {
    let word = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"_.+-".contains(&b));
    let (main, param) = match t.split_once(';') {
        Some((m, p)) => (m, Some(p)),
        None => (t, None),
    };
    let Some((a, b)) = main.split_once('/') else { return false };
    if !word(a) || !word(b) {
        return false;
    }
    match param {
        None => true,
        Some(p) => {
            let p = p.trim_start_matches([' ', '\t', '\n', '\x0B', '\x0C', '\r']);
            p.len() > 8 && p[..8].eq_ignore_ascii_case("charset=") && p[8..].bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        }
    }
}

/// The curl call of `consignaServe`: GET `{base}/share/select/?code=…`, 5 s to connect, 600 s in all.
pub async fn fetch(base: &str, cert: Vec<u8>, code: &str, head: bool) -> Fetch {
    #[allow(deprecated)]
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let config = match rustls::ClientConfig::builder_with_provider(provider.clone()).with_protocol_versions(&[&rustls::version::TLS12, &rustls::version::TLS13]) {
        Ok(b) => b.dangerous().with_custom_certificate_verifier(Arc::new(Pinned { cert, provider })).with_no_client_auth(),
        Err(_) => return Fetch::Unreachable,
    };
    let mut http = hyper_util::client::legacy::connect::HttpConnector::new();
    http.enforce_http(false);
    http.set_connect_timeout(Some(Duration::from_secs(5)));
    let https = hyper_rustls::HttpsConnectorBuilder::new().with_tls_config(config).https_only().enable_http1().wrap_connector(http);
    let client = hyper_util::client::legacy::Client::builder(hyper_util::rt::TokioExecutor::new()).pool_max_idle_per_host(0).build::<_, Full<Bytes>>(https);
    let url = format!("{base}/share/select/?code={}", super::gates::rawurlencode(code));
    let Ok(req) = hyper::Request::get(url).body(Full::new(Bytes::new())) else { return Fetch::Unreachable };
    // CURLOPT_TIMEOUT: the whole transfer. Running out is a failed transfer: what arrived stays.
    let deadline = tokio::time::Instant::now() + Duration::from_secs(600);
    let Ok(Ok(resp)) = tokio::time::timeout_at(deadline, client.request(req)).await else { return Fetch::Unreachable };
    let status = resp.status().as_u16();
    let last = |n: &str| resp.headers().get_all(n).iter().last().map(|v| String::from_utf8_lossy(v.as_bytes()).trim().to_string());
    let disposition = last("content-disposition");
    let is_file = status == 200 && disposition.as_deref().is_some_and(|d| d.to_ascii_lowercase().contains("attachment"));
    let content_type = last("content-type").filter(|t| plain_type(t)).unwrap_or_else(|| "application/octet-stream".into());
    let length = last("content-length").filter(|l| !l.is_empty() && l.bytes().all(|b| b.is_ascii_digit()));
    let mut body = resp.into_body();
    let mut out = Vec::new();
    let mut started = false;
    while let Ok(Some(frame)) = tokio::time::timeout_at(deadline, body.frame()).await {
        let Ok(frame) = frame else { break };
        let Some(data) = frame.data_ref() else { continue };
        if data.is_empty() {
            continue;
        }
        if !started {
            if !is_file {
                continue; // read and dropped (PHP's buffer)
            }
            started = true;
            if head {
                break;
            }
        }
        out.extend_from_slice(data);
    }
    if !started {
        return Fetch::NotFound;
    }
    Fetch::File { content_type, disposition: disposition.unwrap_or_default().replace(['\r', '\n'], ""), length, body: out }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn links() {
        assert_eq!(b32(b"\xff\x00"), "74aa");
        assert_eq!(b32(&[0u8; 10]).len(), 16);
        assert_eq!(parse_link("/c/ABCD1.abcdefghijklmnop"), Some(("ABCD1", "abcdefghijklmnop")));
        assert_eq!(parse_link("/c/abcd1.abcdefghijklmnop"), None);
        assert_eq!(parse_link("/c/ABCD1.abcdefghijklmno1"), None);
        assert_eq!(parse_link("/c/ABC.abcdefghijklmnop"), None);
        assert_eq!(sign(&[1u8; 32], "ABCDE").len(), 16);
    }

    #[test]
    fn certificate_facts_and_types() {
        assert_eq!(der_time(0x17, b"260101000000Z"), Some(1_767_225_600));
        assert_eq!(der_time(0x18, b"20360101000000Z"), Some(2_082_758_400));
        assert_eq!(der_time(0x17, b"2601010000Z"), None);
        assert!(plain_type("text/plain; charset=utf-8") && plain_type("application/x.y+z") && !plain_type("weird type") && !plain_type("text/plain; q=1"));
        let dir = tempfile::tempdir().unwrap();
        let made = std::process::Command::new("openssl")
            .args(["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "3650", "-subj", "/CN=127.0.0.1"])
            .args(["-addext", "subjectAltName=IP:127.0.0.1", "-addext", "basicConstraints=critical,CA:TRUE", "-keyout"])
            .arg(dir.path().join("key.pem"))
            .arg("-out")
            .arg(dir.path().join("cert.pem"))
            .output();
        if !made.is_ok_and(|o| o.status.success()) {
            return; // no openssl here
        }
        std::env::set_var("HASHCOD_CONSIGNA_TLS_DIR", dir.path());
        let now = crate::core::auth::now();
        assert!(matches!(tls_check(dir.path(), now), Tls::Pinned(_)));
        assert_eq!(tls_check(dir.path(), now + 11 * 365 * 86400), Tls::Php);
        std::env::remove_var("HASHCOD_CONSIGNA_TLS_DIR");
    }
}
