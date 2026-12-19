//! A curl-like HTTPS call for the routes that call other services themselves (the review backend, the Cloudflare API),
//! on the same TLS stack as core/hcs.rs (hyper + rustls/ring, Mozilla roots). It mirrors what those PHP routes ask of
//! curl: a method, headers, an optional body, `CURLOPT_CONNECTTIMEOUT` (DNS, TCP and TLS together), `CURLOPT_TIMEOUT`
//! (the whole exchange), no redirects followed, and a cap on the answer's size (a `CURLOPT_WRITEFUNCTION` that stops).

use std::error::Error as StdError;
use std::future::Future;
use std::pin::Pin;
use std::sync::OnceLock;
use std::task::{Context, Poll};
use std::time::Duration;

use http_body_util::{BodyExt, Full};
use hyper::body::Bytes;
use hyper::{Method, Request, Uri};
use hyper_util::client::legacy::connect::HttpConnector;
use hyper_util::client::legacy::Client;
use hyper_util::rt::TokioExecutor;

/// Why a call returned no answer.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Fail {
    /// No connection, a timeout, a broken answer (curl_exec false).
    Network,
    /// The answer grew past the cap (the write callback stopped the transfer).
    TooLarge,
}

/// One answer: status and body.
#[derive(Debug, Clone)]
pub struct Answer {
    pub status: u16,
    pub body: Vec<u8>,
}

/// One call, described the way the PHP code configures curl.
pub struct Call<'a> {
    pub method: &'a str,
    pub url: &'a str,
    pub headers: &'a [(&'a str, String)],
    pub body: Option<Vec<u8>>,
    pub connect_timeout: Duration,
    pub total_timeout: Duration,
    /// Largest answer kept; `None` for no limit.
    pub max_bytes: Option<usize>,
}

/// Bounds DNS, TCP and TLS together, like `CURLOPT_CONNECTTIMEOUT`.
#[derive(Clone)]
struct Timed<C> {
    inner: C,
    timeout: Duration,
}

impl<C> tower_service::Service<Uri> for Timed<C>
where
    C: tower_service::Service<Uri> + Clone + Send + 'static,
    C::Future: Send + 'static,
    C::Error: Into<Box<dyn StdError + Send + Sync>>,
{
    type Response = C::Response;
    type Error = Box<dyn StdError + Send + Sync>;
    type Future = Pin<Box<dyn Future<Output = Result<C::Response, Self::Error>> + Send>>;

    fn poll_ready(&mut self, cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        self.inner.poll_ready(cx).map_err(Into::into)
    }

    fn call(&mut self, uri: Uri) -> Self::Future {
        let connecting = self.inner.call(uri);
        let timeout = self.timeout;
        Box::pin(async move {
            match tokio::time::timeout(timeout, connecting).await {
                Ok(result) => result.map_err(Into::into),
                Err(_) => Err("connection timed out".into()),
            }
        })
    }
}

type Https = hyper_rustls::HttpsConnector<HttpConnector>;
type TimedClient = Client<Timed<Https>, Full<Bytes>>;

fn https() -> Https {
    let mut http = HttpConnector::new();
    http.enforce_http(false);
    http.set_nodelay(true);
    #[allow(deprecated)]
    let provider = rustls::crypto::ring::default_provider();
    hyper_rustls::HttpsConnectorBuilder::new()
        .with_provider_and_webpki_roots(provider)
        .expect("ring supports the default TLS versions")
        .https_or_http()
        .enable_http1()
        .wrap_connector(http)
}

/// One client per connect timeout the routes use (connections are pooled per client).
fn client(connect: Duration) -> &'static TimedClient {
    static CLIENTS: OnceLock<std::sync::Mutex<Vec<(Duration, &'static TimedClient)>>> = OnceLock::new();
    let clients = CLIENTS.get_or_init(Default::default);
    let mut list = clients.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((_, c)) = list.iter().find(|(d, _)| *d == connect) {
        return c;
    }
    let built: &'static TimedClient = Box::leak(Box::new(
        Client::builder(TokioExecutor::new()).pool_idle_timeout(Duration::from_secs(30)).build(Timed { inner: https(), timeout: connect }),
    ));
    list.push((connect, built));
    built
}

/// Makes the call. curl sends `Content-Type: application/x-www-form-urlencoded` for a POST body only when the caller
/// gave no Content-Type; every caller here sets its own, so nothing is added.
pub async fn send(call: Call<'_>) -> Result<Answer, Fail> {
    let method = Method::from_bytes(call.method.as_bytes()).map_err(|_| Fail::Network)?;
    let mut req = Request::builder().method(method).uri(call.url);
    for (n, v) in call.headers {
        req = req.header(*n, v.as_str());
    }
    let has_body = call.body.is_some();
    let body = call.body.unwrap_or_default();
    if has_body {
        req = req.header("content-length", body.len().to_string());
    }
    let req = req.body(Full::new(Bytes::from(body))).map_err(|_| Fail::Network)?;
    let max = call.max_bytes;
    let exchange = async move {
        let resp = client(call.connect_timeout).request(req).await.map_err(|_| Fail::Network)?;
        let status = resp.status().as_u16();
        let mut body = resp.into_body();
        let mut out = Vec::new();
        while let Some(frame) = body.frame().await {
            let frame = frame.map_err(|_| Fail::Network)?;
            if let Some(data) = frame.data_ref() {
                if max.is_some_and(|m| out.len() + data.len() > m) {
                    return Err(Fail::TooLarge);
                }
                out.extend_from_slice(data);
            }
        }
        Ok(Answer { status, body: out })
    };
    match tokio::time::timeout(call.total_timeout, exchange).await {
        Ok(r) => r,
        Err(_) => Err(Fail::Network),
    }
}

#[cfg(test)]
pub mod fake {
    //! A local HTTP server that records each request and answers from a queue (tests of outbound calls).

    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};

    #[derive(Debug, Clone)]
    pub struct Seen {
        pub method: String,
        pub target: String,
        /// Lower-cased names, in order; `host`, `connection`, `user-agent` left out (they differ between clients).
        pub headers: Vec<(String, String)>,
        pub body: Vec<u8>,
    }

    pub struct Fake {
        pub port: u16,
        pub seen: Arc<Mutex<Vec<Seen>>>,
        answers: Arc<Mutex<Vec<(u16, String)>>>,
    }

    impl Fake {
        /// Starts the server; each request gets the next queued answer (or 500 when none is left).
        pub fn start() -> Fake {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let port = listener.local_addr().unwrap().port();
            let seen = Arc::new(Mutex::new(Vec::new()));
            let answers: Arc<Mutex<Vec<(u16, String)>>> = Arc::new(Mutex::new(Vec::new()));
            let (s, a) = (seen.clone(), answers.clone());
            std::thread::spawn(move || {
                for stream in listener.incoming() {
                    let Ok(mut stream) = stream else { continue };
                    let mut raw = Vec::new();
                    let mut buf = [0u8; 8192];
                    let (head_end, length) = loop {
                        let n = match stream.read(&mut buf) {
                            Ok(0) | Err(_) => break (None, 0),
                            Ok(n) => n,
                        };
                        raw.extend_from_slice(&buf[..n]);
                        if let Some(p) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
                            let head = String::from_utf8_lossy(&raw[..p]).to_ascii_lowercase();
                            let len = head
                                .lines()
                                .find_map(|l| l.strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0)))
                                .unwrap_or(0);
                            break (Some(p), len);
                        }
                    };
                    let Some(p) = head_end else { continue };
                    while raw.len() < p + 4 + length {
                        match stream.read(&mut buf) {
                            Ok(0) | Err(_) => break,
                            Ok(n) => raw.extend_from_slice(&buf[..n]),
                        }
                    }
                    let head = String::from_utf8_lossy(&raw[..p]).into_owned();
                    let mut lines = head.split("\r\n");
                    let first = lines.next().unwrap_or("").to_string();
                    let mut parts = first.split(' ');
                    let method = parts.next().unwrap_or("").to_string();
                    let target = parts.next().unwrap_or("").to_string();
                    let headers = lines
                        .filter_map(|l| l.split_once(':').map(|(n, v)| (n.trim().to_ascii_lowercase(), v.trim().to_string())))
                        .filter(|(n, _)| !["host", "connection", "user-agent"].contains(&n.as_str()))
                        .collect();
                    let body = raw[p + 4..].to_vec();
                    s.lock().unwrap().push(Seen { method, target, headers, body });
                    let (status, text) = {
                        let mut q = a.lock().unwrap();
                        if q.is_empty() { (500, String::new()) } else { q.remove(0) }
                    };
                    let resp = format!("HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}", text.len());
                    let _ = stream.write_all(resp.as_bytes());
                }
            });
            Fake { port, seen, answers }
        }

        pub fn push(&self, status: u16, body: &str) {
            self.answers.lock().unwrap().push((status, body.to_string()));
        }

        pub fn take(&self) -> Vec<Seen> {
            std::mem::take(&mut *self.seen.lock().unwrap())
        }

        pub fn url(&self) -> String {
            format!("http://127.0.0.1:{}", self.port)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn sends_and_caps() {
        let f = fake::Fake::start();
        f.push(200, r#"{"ok":true}"#);
        f.push(200, &"x".repeat(100));
        let url = format!("{}/v1/x", f.url());
        let h = [("Content-Type", "application/json".to_string())];
        let a = send(Call { method: "POST", url: &url, headers: &h, body: Some(b"{}".to_vec()), connect_timeout: Duration::from_secs(2), total_timeout: Duration::from_secs(5), max_bytes: None })
            .await
            .unwrap();
        assert_eq!((a.status, a.body.as_slice()), (200, &br#"{"ok":true}"#[..]));
        let r = send(Call { method: "GET", url: &url, headers: &[], body: None, connect_timeout: Duration::from_secs(2), total_timeout: Duration::from_secs(5), max_bytes: Some(10) }).await;
        assert_eq!(r.unwrap_err(), Fail::TooLarge);
        let seen = f.take();
        assert_eq!(seen[0].method, "POST");
        assert_eq!(seen[0].target, "/v1/x");
        assert_eq!(seen[0].body, b"{}");
        let closed = send(Call { method: "GET", url: "http://127.0.0.1:9/", headers: &[], body: None, connect_timeout: Duration::from_secs(1), total_timeout: Duration::from_secs(2), max_bytes: None }).await;
        assert_eq!(closed.unwrap_err(), Fail::Network);
    }
}
