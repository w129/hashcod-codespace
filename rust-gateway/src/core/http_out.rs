//! One outbound HTTP(S) request as PHP's curl makes it for the webhooks and the cédula check: a method, a URL, headers,
//! an optional body, `CURLOPT_CONNECTTIMEOUT` (DNS + TCP + TLS) and `CURLOPT_TIMEOUT` (the whole exchange), no redirects
//! followed, and an answer bounded like `CURLOPT_MAXFILESIZE`. Same TLS stack as core/hcs.rs and core/toolbook.rs
//! (rustls + ring, Mozilla roots).

use std::time::Duration;

use http_body_util::{BodyExt, Full};
use hyper::body::Bytes;
use hyper::{Method, Request};
use hyper_rustls::HttpsConnector;
use hyper_util::client::legacy::connect::HttpConnector;
use hyper_util::client::legacy::Client;
use hyper_util::rt::TokioExecutor;

/// What curl gave back: `None` where `curl_exec` returned false (no connection, TLS failure, timeout, a body over the
/// limit, a URL curl would refuse).
#[derive(Debug, Clone, PartialEq)]
pub struct Answer {
    pub status: u16,
    pub body: Vec<u8>,
}

fn client(connect: Duration, https_only: bool) -> Client<HttpsConnector<HttpConnector>, Full<Bytes>> {
    let mut http = HttpConnector::new();
    http.enforce_http(false);
    http.set_nodelay(true);
    http.set_connect_timeout(Some(connect));
    #[allow(deprecated)]
    let provider = rustls::crypto::ring::default_provider();
    let builder = hyper_rustls::HttpsConnectorBuilder::new().with_provider_and_webpki_roots(provider).expect("ring supports the default TLS versions");
    let https = if https_only { builder.https_only().enable_http1().wrap_connector(http) } else { builder.https_or_http().enable_http1().wrap_connector(http) };
    Client::builder(TokioExecutor::new()).pool_max_idle_per_host(0).build(https)
}

/// The request. `https_only`: `CURLOPT_PROTOCOLS => CURLPROTO_HTTPS` (an `http://` URL fails like curl's refusal).
#[allow(clippy::too_many_arguments)]
pub async fn request(method: Method, url: &str, headers: &[(&str, String)], body: Option<Vec<u8>>, connect: Duration, total: Duration, max: usize, https_only: bool) -> Option<Answer> {
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("https://") || (!https_only && lower.starts_with("http://"))) {
        return None;
    }
    let mut req = Request::builder().method(method).uri(url);
    for (n, v) in headers {
        req = req.header(*n, v.as_str());
    }
    let req = req.body(Full::new(Bytes::from(body.unwrap_or_default()))).ok()?;
    let call = async {
        let resp = client(connect, https_only).request(req).await.ok()?;
        let status = resp.status().as_u16();
        let declared = resp.headers().get(hyper::header::CONTENT_LENGTH).and_then(|v| v.to_str().ok()).and_then(|v| v.parse::<u64>().ok());
        if declared.is_some_and(|n| n > max as u64) {
            return None;
        }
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
        Some(Answer { status, body: out })
    };
    tokio::time::timeout(total, call).await.ok().flatten()
}

/// `Authorization: Basic …` for `CURLOPT_HTTPAUTH => CURLAUTH_BASIC, CURLOPT_USERPWD => "user:pass"`.
pub fn basic_auth(user: &str, pass: &str) -> String {
    use base64::Engine;
    format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(format!("{user}:{pass}")))
}
