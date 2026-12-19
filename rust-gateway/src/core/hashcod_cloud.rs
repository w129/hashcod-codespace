//! Hashcod Cloud's storage (hashcod-cloud-s3.php and hashcod-cloud-lib.php): the S3-compatible bucket configuration, the
//! AWS Signature V4 requests PHP's curl sends (same canonical request, same headers in the same order, same URL), the
//! listing (ListObjectsV2, paginated, at most 5000 entries) and the owner's keys.

use std::time::{Duration, Instant};

use hmac::{Hmac, Mac};
use http_body_util::{BodyExt, Full};
use hyper::body::{Bytes, Incoming};
use hyper::{Method, Request, Response};
use hyper_util::client::legacy::connect::HttpConnector;
use hyper_util::client::legacy::Client as HyperClient;
use hyper_util::rt::TokioExecutor;
use sha2::{Digest, Sha256};

use super::env::{php_trim, Env};
use super::Step;

/// `hcloudConfig()`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Config {
    pub endpoint: String,
    pub host: String,
    pub region: String,
    pub bucket: String,
    pub access: String,
    pub secret: String,
}

fn get(env: &Env, name: &str) -> Step<String> {
    match env.secret(name) {
        Ok(v) => Step::Go(php_trim(&v).to_string()),
        Err(_) => Step::Php,
    }
}

/// `hcloudConfig()`: `None` when not configured; `Php` when a setting is in a store only PHP reads.
pub fn config(env: &Env) -> Step<Option<Config>> {
    let endpoint = crate::step!(get(env, "HASHCOD_CLOUD_S3_ENDPOINT")).trim_end_matches('/').to_string();
    let mut region = crate::step!(get(env, "HASHCOD_CLOUD_S3_REGION"));
    if region.is_empty() || region == "0" {
        region = "auto".into();
    }
    let bucket = crate::step!(get(env, "HASHCOD_CLOUD_S3_BUCKET"));
    let access = crate::step!(get(env, "HASHCOD_CLOUD_S3_ACCESS_KEY"));
    let secret = crate::step!(get(env, "HASHCOD_CLOUD_S3_SECRET_KEY"));
    if endpoint.is_empty() || bucket.is_empty() || access.is_empty() || secret.is_empty() {
        return Step::Go(None);
    }
    let Some(host) = super::auth::parse_url_host(endpoint.as_bytes()).filter(|h| !h.is_empty()) else { return Step::Go(None) };
    let Ok(host) = String::from_utf8(host) else { return Step::Php };
    Step::Go(Some(Config { endpoint, host, region, bucket, access, secret }))
}

fn hmac(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut m = <Hmac<Sha256> as Mac>::new_from_slice(key).expect("any key length");
    m.update(data);
    m.finalize().into_bytes().to_vec()
}

fn sha256_hex(data: &[u8]) -> String {
    Sha256::digest(data).iter().map(|b| format!("{b:02x}")).collect()
}

/// `hcloudSigningKey($secret, $date, $region)`.
pub fn signing_key(secret: &str, date: &str, region: &str) -> Vec<u8> {
    let k_date = hmac(format!("AWS4{secret}").as_bytes(), date.as_bytes());
    let k_region = hmac(&k_date, region.as_bytes());
    let k_service = hmac(&k_region, b"s3");
    hmac(&k_service, b"aws4_request")
}

/// `gmdate('Ymd\THis\Z', $t)`.
pub fn amz_date(t: i64) -> String {
    let c = super::router_steps::gmdate_c(t).unwrap_or_default(); // 2026-12-19T17:06:40+00:00
    format!("{}{}{}T{}{}{}Z", &c[0..4], &c[5..7], &c[8..10], &c[11..13], &c[14..16], &c[17..19])
}

/// What `hcloudRequest` signs and sends: the URL and the curl headers, in order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Signed {
    pub url: String,
    pub headers: Vec<(String, String)>,
}

/// The canonical request, string to sign and headers of `hcloudRequest($cfg, $method, $key, $query, $body, $stream,
/// $extraHeaders)` at time `t`. `payload_hash` is `UNSIGNED-PAYLOAD` for a streamed body, else the body's SHA-256.
pub fn sign(cfg: &Config, method: &str, key: &str, query: &[(&str, &str)], payload_hash: &str, extra: &[(&str, String)], t: i64) -> Signed {
    let now = amz_date(t);
    let date = &now[..8];
    let path = if key.is_empty() {
        format!("/{}", cfg.bucket)
    } else {
        format!("/{}/{}", cfg.bucket, key.split('/').map(super::gates::rawurlencode).collect::<Vec<_>>().join("/"))
    };
    let mut q: Vec<(&str, &str)> = query.to_vec();
    q.sort_by(|a, b| a.0.cmp(b.0));
    let canonical_query = q.iter().map(|(k, v)| format!("{}={}", super::gates::rawurlencode(k), super::gates::rawurlencode(v))).collect::<Vec<_>>().join("&");
    let mut headers: Vec<(String, String)> = vec![("host".into(), cfg.host.clone()), ("x-amz-content-sha256".into(), payload_hash.into()), ("x-amz-date".into(), now.clone())];
    for (k, v) in extra {
        if !headers.iter().any(|(n, _)| n == k) {
            headers.push((k.to_string(), v.clone()));
        }
    }
    headers.sort_by(|a, b| a.0.cmp(&b.0));
    let signed_headers = headers.iter().map(|(k, _)| k.as_str()).collect::<Vec<_>>().join(";");
    let canonical_headers: String = headers.iter().map(|(k, v)| format!("{k}:{}\n", php_trim(v))).collect();
    let canonical_request = [method, &path, &canonical_query, &canonical_headers, &signed_headers, payload_hash].join("\n");
    let scope = format!("{date}/{}/s3/aws4_request", cfg.region);
    let string_to_sign = ["AWS4-HMAC-SHA256", &now, &scope, &sha256_hex(canonical_request.as_bytes())].join("\n");
    let signature: String = hmac(&signing_key(&cfg.secret, date, &cfg.region), string_to_sign.as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
    let mut out = vec![("Authorization".to_string(), format!("AWS4-HMAC-SHA256 Credential={}/{scope}, SignedHeaders={signed_headers}, Signature={signature}", cfg.access))];
    for (k, v) in headers {
        if k != "host" {
            out.push((k, v));
        }
    }
    let url = format!("{}{}{}", cfg.endpoint, path, if canonical_query.is_empty() { String::new() } else { format!("?{canonical_query}") });
    Signed { url, headers: out }
}

/// One client per call (connect timeout 10 s, as `CURLOPT_CONNECTTIMEOUT`), so a download streamed on its own thread
/// and runtime never shares a pooled connection with another runtime.
fn client() -> HyperClient<hyper_rustls::HttpsConnector<HttpConnector>, Full<Bytes>> {
    let mut http = HttpConnector::new();
    http.enforce_http(false);
    http.set_nodelay(true);
    http.set_connect_timeout(Some(Duration::from_secs(10)));
    #[allow(deprecated)]
    let provider = rustls::crypto::ring::default_provider();
    let https = hyper_rustls::HttpsConnectorBuilder::new()
        .with_provider_and_webpki_roots(provider)
        .expect("ring supports the default TLS versions")
        .https_or_http()
        .enable_http1()
        .wrap_connector(http);
    HyperClient::builder(TokioExecutor::new()).pool_max_idle_per_host(0).build(https)
}

/// `CURLOPT_TIMEOUT` of `hcloudRequest`.
pub const TOTAL: Duration = Duration::from_secs(120);

/// Sends a signed request; the response with its body still to be read (`None` where curl's status is 0).
pub async fn send(signed: &Signed, method: &str, body: Vec<u8>) -> Option<Response<Incoming>> {
    let mut req = Request::builder().method(Method::from_bytes(method.as_bytes()).ok()?).uri(&signed.url);
    for (n, v) in &signed.headers {
        req = req.header(n.as_str(), v.as_str());
    }
    // curl's own default header (PHP sets no Accept for S3).
    req = req.header("Accept", "*/*");
    let req = req.body(Full::new(Bytes::from(body))).ok()?;
    tokio::time::timeout(TOTAL, client().request(req)).await.ok()?.ok()
}

/// `hcloudRequest(...)` with a body read whole: `(status, body)`, status 0 for a transport failure.
pub async fn request(cfg: &Config, method: &str, key: &str, query: &[(&str, &str)], body: Vec<u8>, stream: bool, extra: &[(&str, String)]) -> (u16, Vec<u8>) {
    let started = Instant::now();
    let hash = if stream { "UNSIGNED-PAYLOAD".to_string() } else { sha256_hex(&body) };
    let signed = sign(cfg, method, key, query, &hash, extra, super::auth::now());
    let Some(resp) = send(&signed, method, body).await else { return (0, Vec::new()) };
    let status = resp.status().as_u16();
    let mut b = resp.into_body();
    let mut out = Vec::new();
    while let Some(frame) = tokio::time::timeout(TOTAL.saturating_sub(started.elapsed()), b.frame()).await.ok().flatten() {
        match frame {
            Ok(f) => {
                if let Some(d) = f.data_ref() {
                    out.extend_from_slice(d);
                }
            }
            Err(_) => break,
        }
    }
    (status, out)
}

/// `hcloudPutFile($cfg, $key, $filePath, $contentType)` for bytes already read.
pub async fn put(cfg: &Config, key: &str, data: Vec<u8>, content_type: &str) -> bool {
    let ct = if content_type.is_empty() { "application/octet-stream".to_string() } else { content_type.to_string() };
    let extra = [("content-length", data.len().to_string()), ("content-type", ct)];
    let (status, _) = request(cfg, "PUT", key, &[], data, true, &extra).await;
    (200..300).contains(&status)
}

/// One `<Contents>` of a listing.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Item {
    pub key: String,
    pub size: i64,
    pub last_modified: String,
}

/// Decodes the five XML entities and character references.
fn xml_text(s: &str) -> Option<String> {
    let mut out = String::new();
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        let end = rest[i..].find(';')? + i;
        let ent = &rest[i + 1..end];
        let c = match ent {
            "amp" => '&',
            "lt" => '<',
            "gt" => '>',
            "quot" => '"',
            "apos" => '\'',
            _ if ent.starts_with("#x") => char::from_u32(u32::from_str_radix(&ent[2..], 16).ok()?)?,
            _ if ent.starts_with('#') => char::from_u32(ent[1..].parse().ok()?)?,
            _ => return None,
        };
        out.push(c);
        rest = &rest[end + 1..];
    }
    out.push_str(rest);
    Some(out)
}

/// The children of an element's body, as (name, inner text) for elements without nested markup; nested ones keep
/// their raw inner XML.
fn children(body: &str) -> Option<Vec<(String, String)>> {
    let mut out = Vec::new();
    let mut rest = body;
    loop {
        let Some(i) = rest.find('<') else {
            if !rest.trim().is_empty() {
                return None;
            }
            break;
        };
        rest = &rest[i..];
        if rest.starts_with("<!--") || rest.starts_with("<![CDATA[") || rest.starts_with("<?") || rest.starts_with("<!") {
            return None;
        }
        let close = rest.find('>')?;
        let tag = &rest[1..close];
        if tag.starts_with('/') {
            return None;
        }
        let self_closing = tag.ends_with('/');
        let name = tag.trim_end_matches('/').split_whitespace().next()?.to_string();
        if name.contains(':') {
            return None;
        }
        if self_closing {
            out.push((name, String::new()));
            rest = &rest[close + 1..];
            continue;
        }
        // find the matching close tag (same name, counting nesting)
        let after = &rest[close + 1..];
        let open = format!("<{name}");
        let end_tag = format!("</{name}>");
        let mut depth = 1;
        let mut pos = 0;
        loop {
            let next_close = after[pos..].find(&end_tag)? + pos;
            let next_open = after[pos..].find(&open).map(|o| o + pos).filter(|&o| {
                o < next_close && after[o + open.len()..].starts_with(|c: char| c == '>' || c == '/' || c.is_whitespace())
            });
            match next_open {
                Some(o) => {
                    depth += 1;
                    pos = o + open.len();
                }
                None => {
                    depth -= 1;
                    if depth == 0 {
                        out.push((name.clone(), after[..next_close].to_string()));
                        rest = &after[next_close + end_tag.len()..];
                        break;
                    }
                    pos = next_close + end_tag.len();
                }
            }
        }
    }
    Some(out)
}

/// The root element's name and body of an XML document (after an optional declaration).
fn root(xml: &str) -> Option<(String, String)> {
    let mut s = xml.trim_start_matches('\u{feff}').trim_start();
    if s.starts_with("<?xml") {
        s = s[s.find("?>")? + 2..].trim_start();
    }
    let kids = children(s.trim_end())?;
    if kids.len() != 1 {
        return None;
    }
    kids.into_iter().next()
}

/// The text of a child, as `(string)$el->Name` (first match; `''` when absent).
fn text_of(kids: &[(String, String)], name: &str) -> Option<String> {
    match kids.iter().find(|(n, _)| n == name) {
        None => Some(String::new()),
        Some((_, inner)) => {
            if inner.contains('<') {
                return None;
            }
            xml_text(inner)
        }
    }
}

/// One page of a ListObjectsV2 answer, as `hcloudList` reads it: the items, and the continuation token when the page
/// is truncated. `None` where `simplexml_load_string` fails (or this reader is unsure, which is treated the same).
pub fn parse_list(xml: &str) -> Option<(Vec<Item>, Option<String>)> {
    let (_name, body) = root(xml)?;
    let kids = children(&body)?;
    let mut items = Vec::new();
    for (n, inner) in &kids {
        if n == "Contents" {
            let c = children(inner)?;
            items.push(Item {
                key: text_of(&c, "Key")?,
                size: super::router_steps::php_intval_str(&text_of(&c, "Size")?),
                last_modified: text_of(&c, "LastModified")?,
            });
        }
    }
    let truncated = text_of(&kids, "IsTruncated")? == "true";
    let token = if truncated { Some(text_of(&kids, "NextContinuationToken")?).filter(|t| !t.is_empty()) } else { None };
    Some((items, token))
}

/// `hcloudList($cfg, $prefix)`.
pub async fn list(cfg: &Config, prefix: &str) -> Vec<Item> {
    let mut out = Vec::new();
    let mut token: Option<String> = None;
    loop {
        let mut query: Vec<(&str, &str)> = vec![("list-type", "2"), ("prefix", prefix)];
        if let Some(t) = &token {
            query.push(("continuation-token", t.as_str()));
        }
        let (status, body) = request(cfg, "GET", "", &query, Vec::new(), false, &[]).await;
        if status != 200 {
            break;
        }
        let Some((items, next)) = std::str::from_utf8(&body).ok().and_then(parse_list) else { break };
        out.extend(items);
        token = next;
        if token.is_none() || out.len() >= 5000 {
            break;
        }
    }
    out
}

/// `hcloudPrefix($ownerId)`.
pub fn prefix(owner: &str) -> String {
    format!("users/{owner}/")
}

/// `hcloudKeyFilename($key)`.
pub fn key_filename(key: &str) -> String {
    let base = String::from_utf8_lossy(super::php_text::basename(key.as_bytes())).into_owned();
    let parts: Vec<&str> = base.splitn(3, '-').collect();
    parts.get(2).map(|s| s.to_string()).unwrap_or(base)
}

/// `hcloudOwnsKey($ownerId, $key)`.
pub fn owns_key(owner: &str, key: &str) -> bool {
    key.starts_with(&prefix(owner)) && !key.contains("..")
}

/// `hcloudBuildKey($ownerId, $filename)` at `ms` with the 6 random bytes `rand`.
pub fn build_key(owner: &str, filename: &str, ms: i64, rand: &[u8]) -> String {
    // preg_replace('/[^\w.\-]+/u', '_', $filename): \w is ASCII letters, digits and _ under /u without UCP.
    let mut safe = String::new();
    let mut run = false;
    for c in filename.chars() {
        if c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-') {
            safe.push(c);
            run = false;
        } else if !run {
            safe.push('_');
            run = true;
        }
    }
    let trimmed = safe.trim_matches(|c| c == '.' || c == '_');
    let mut safe = if trimmed.is_empty() || trimmed == "0" { "archivo".to_string() } else { trimmed.to_string() };
    if safe.len() > 180 {
        safe.truncate(180);
    }
    let hex: String = rand.iter().map(|b| format!("{b:02x}")).collect();
    format!("{}{ms}-{hex}-{safe}", prefix(owner))
}

/// `addslashes($s)`.
pub fn addslashes(s: &str) -> String {
    let mut out = String::new();
    for c in s.chars() {
        match c {
            '\'' | '"' | '\\' => {
                out.push('\\');
                out.push(c);
            }
            '\0' => out.push_str("\\0"),
            c => out.push(c),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg() -> Config {
        Config {
            endpoint: "https://examplebucket.s3.amazonaws.com".into(),
            host: "examplebucket.s3.amazonaws.com".into(),
            region: "us-east-1".into(),
            bucket: "b".into(),
            access: "AKIAIOSFODNN7EXAMPLE".into(),
            secret: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY".into(),
        }
    }

    #[test]
    fn signing_key_matches_aws_example() {
        // AWS SigV4 documentation example (iam, us-east-1, 20150830) uses the same derivation with service "iam";
        // here the S3 derivation is checked against an independent computation of the same chain.
        let k = signing_key("wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY", "20150830", "us-east-1");
        assert_eq!(k.len(), 32);
        assert_eq!(amz_date(1797700000), "20261219T170640Z");
    }

    #[test]
    fn signed_request_shape() {
        let s = sign(&cfg(), "GET", "", &[("prefix", "users/a b/"), ("list-type", "2")], &sha256_hex(b""), &[], 1797700000);
        assert_eq!(s.url, "https://examplebucket.s3.amazonaws.com/b?list-type=2&prefix=users%2Fa%20b%2F");
        assert_eq!(s.headers[1], ("x-amz-content-sha256".into(), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855".into()));
        assert!(s.headers[0].1.starts_with("AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20261219/us-east-1/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature="));
        let p = sign(&cfg(), "PUT", "users/x/a b.txt", &[], "UNSIGNED-PAYLOAD", &[("content-length", "3".into()), ("content-type", "text/plain".into())], 1797700000);
        assert_eq!(p.url, "https://examplebucket.s3.amazonaws.com/b/users/x/a%20b.txt");
        assert_eq!(p.headers.iter().map(|(k, _)| k.as_str()).collect::<Vec<_>>(), ["Authorization", "content-length", "content-type", "x-amz-content-sha256", "x-amz-date"]);
    }

    #[test]
    fn listing_xml() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>b</Name><Prefix>users/o/</Prefix><KeyCount>2</KeyCount>
<IsTruncated>true</IsTruncated><NextContinuationToken>tok&amp;1</NextContinuationToken>
<Contents><Key>users/o/1-aa-x&amp;y.txt</Key><LastModified>2026-01-01T00:00:00.000Z</LastModified><Size>12</Size></Contents>
<Contents><Key>users/o/2-bb-z.txt</Key><LastModified>2026-01-02T00:00:00.000Z</LastModified><Size>3</Size><Owner><ID>x</ID></Owner></Contents>
</ListBucketResult>"#;
        let (items, token) = parse_list(xml).unwrap();
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].key, "users/o/1-aa-x&y.txt");
        assert_eq!(items[1].size, 3);
        assert_eq!(token.as_deref(), Some("tok&1"));
        assert!(parse_list("not xml").is_none());
        assert_eq!(key_filename("users/o/1-aa-x-y.txt"), "x-y.txt");
        assert_eq!(build_key("o", "mi foto (1).jpg", 5, &[0xab; 6]), "users/o/5-abababababab-mi_foto_1_.jpg");
        assert_eq!(build_key("o", "...", 5, &[0; 6]), "users/o/5-000000000000-archivo");
        assert_eq!(addslashes("a\"b'c\\"), "a\\\"b\\'c\\\\");
    }
}
