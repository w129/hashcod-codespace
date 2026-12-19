//! Hashcod gateway (docs/RUST_GATEWAY.md).
//!
//! Caddy sends every dynamic request here instead of straight to PHP. Routes that have been migrated to Rust are
//! answered in `routes`; everything else is passed to the PHP server unchanged: same method, path, query, headers and
//! body, streamed both ways, so PHP sees exactly the request Caddy used to send it. If this process is down, Caddy falls
//! back to PHP by itself (lb_policy first), so a failure here never takes the platform offline.

use std::convert::Infallible;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use http_body_util::{combinators::BoxBody, BodyExt, Full};
use hyper::body::{Bytes, Incoming};
use hyper::header::{self, HeaderMap, HeaderName, HeaderValue};
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper::{Request, Response, StatusCode, Uri};
use hyper_util::client::legacy::{connect::HttpConnector, Client};
use hyper_util::rt::{TokioExecutor, TokioIo};
use tokio::net::TcpListener;

type Body = BoxBody<Bytes, hyper::Error>;

mod core;
mod https;
mod jobs;
mod notes;
mod routes;
#[allow(dead_code)] // used by the routes that read the platform's signed cookies (next steps)
mod seal;

pub struct State {
    pub upstream: String,
    pub client: Client<HttpConnector, Body>,
    /// Reusable HTTPS client for the Supabase edge function (core/hcs.rs).
    pub edge: core::hcs::Edge,
    pub env: Arc<core::env::Env>,
}

/// TCP peer of the connection a request came on (Caddy), PHP's `REMOTE_ADDR`; set as a request extension.
#[derive(Clone, Copy)]
pub struct Peer(pub std::net::IpAddr);

fn env_or(name: &str, default: &str) -> String {
    std::env::var(name).ok().filter(|v| !v.trim().is_empty()).unwrap_or_else(|| default.to_string())
}

pub fn full(status: StatusCode, content_type: &'static str, body: impl Into<Bytes>) -> Response<Body> {
    let mut response = Response::new(Full::new(body.into()).map_err(|never| match never {}).boxed());
    *response.status_mut() = status;
    response.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type));
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

/// Hop-by-hop headers (RFC 9110 §7.6.1) belong to one connection and are not forwarded.
pub fn strip_hop_by_hop(headers: &mut HeaderMap) {
    let named: Vec<HeaderName> = headers
        .get_all(header::CONNECTION)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(','))
        .filter_map(|name| HeaderName::from_bytes(name.trim().as_bytes()).ok())
        .collect();
    for name in named {
        headers.remove(name);
    }
    for name in [
        header::CONNECTION,
        header::TE,
        header::TRAILER,
        header::TRANSFER_ENCODING,
        header::UPGRADE,
        header::PROXY_AUTHORIZATION,
        header::PROXY_AUTHENTICATE,
    ] {
        headers.remove(name);
    }
    headers.remove("keep-alive");
}

pub async fn proxy(state: &State, req: Request<Body>) -> Response<Body> {
    let (mut parts, body) = req.into_parts();
    let path_and_query = parts.uri.path_and_query().map(|p| p.as_str()).unwrap_or("/");
    let uri: Uri = match format!("http://{}{}", state.upstream, path_and_query).parse() {
        Ok(uri) => uri,
        Err(_) => return full(StatusCode::BAD_REQUEST, "text/plain; charset=utf-8", "Bad Request"),
    };
    parts.uri = uri;
    strip_hop_by_hop(&mut parts.headers);
    match state.client.request(Request::from_parts(parts, body)).await {
        Ok(response) => {
            let (mut parts, body) = response.into_parts();
            strip_hop_by_hop(&mut parts.headers);
            Response::from_parts(parts, body.boxed())
        }
        Err(error) => {
            eprintln!("[gateway] upstream error: {error}");
            full(StatusCode::BAD_GATEWAY, "text/plain; charset=utf-8", "Bad Gateway")
        }
    }
}

async fn handle(state: Arc<State>, peer: std::net::IpAddr, mut req: Request<Incoming>) -> Result<Response<Body>, Infallible> {
    req.extensions_mut().insert(Peer(peer));
    jobs::tick();   // C# background jobs, at most once per slot, never in the way of this request
    // Notas (src/notes.rs): la puerta de Caddy y el guardado de los códigos de Hashcod Send, sin PHP.
    if req.uri().path() == "/api/notes-gate" {
        return Ok(notes::gate(&req).await);
    }
    if req.uri().path() == "/api/hashcod-send" && notes::is_send_json(&req) {
        return Ok(notes::send(&state, req).await);
    }
    match routes::answer(&state, req).await {
        Ok(response) => Ok(response),
        Err(req) => Ok(proxy(&state, req).await),
    }
}

async fn serve(listener: TcpListener, upstream: String) {
    let mut connector = HttpConnector::new();
    connector.set_connect_timeout(Some(Duration::from_secs(3)));
    connector.set_nodelay(true);
    let client = Client::builder(TokioExecutor::new())
        .pool_idle_timeout(Duration::from_secs(30))
        .build(connector);
    let state = Arc::new(State { upstream, client, edge: core::hcs::Edge::new(), env: Arc::new(core::env::Env::from_process()) });

    loop {
        let (stream, peer) = match listener.accept().await {
            Ok(pair) => pair,
            Err(error) => {
                eprintln!("[gateway] accept error: {error}");
                tokio::time::sleep(Duration::from_millis(50)).await;
                continue;
            }
        };
        let _ = stream.set_nodelay(true);
        let state = state.clone();
        tokio::spawn(async move {
            let peer_ip = peer.ip();
            let service = service_fn(move |req| handle(state.clone(), peer_ip, req));
            if let Err(error) = http1::Builder::new()
                .keep_alive(true)
                .serve_connection(TokioIo::new(stream), service)
                .await
            {
                if !error.is_incomplete_message() {
                    eprintln!("[gateway] connection error: {error}");
                }
            }
        });
    }
}

#[tokio::main]
async fn main() {
    let listen: SocketAddr = env_or("HASHCOD_GATEWAY_LISTEN", "127.0.0.1:8002").parse().expect("HASHCOD_GATEWAY_LISTEN must be host:port");
    let upstream = env_or("HASHCOD_GATEWAY_UPSTREAM", "127.0.0.1:8001");
    let listener = TcpListener::bind(listen).await.expect("cannot bind the gateway address");
    eprintln!("[gateway] listening on {listen}, PHP upstream {upstream}");
    serve(listener, upstream).await;
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    /// A fake PHP server: records the raw request it got and answers like `php -S` (Connection: close, no length).
    async fn fake_php() -> (String, tokio::sync::oneshot::Receiver<Vec<u8>>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap().to_string();
        let (tx, rx) = tokio::sync::oneshot::channel();
        tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut seen = Vec::new();
            let mut buf = [0u8; 4096];
            loop {
                let n = stream.read(&mut buf).await.unwrap();
                seen.extend_from_slice(&buf[..n]);
                if let Some(end) = seen.windows(4).position(|w| w == b"\r\n\r\n") {
                    let head = String::from_utf8_lossy(&seen[..end]).to_lowercase();
                    let length = head.lines().find_map(|l| l.strip_prefix("content-length: ").map(|v| v.trim().parse::<usize>().unwrap())).unwrap_or(0);
                    if seen.len() >= end + 4 + length { break; }
                }
                if n == 0 { break; }
            }
            stream.write_all(b"HTTP/1.1 201 Created\r\nConnection: close\r\nX-Test: php\r\nSet-Cookie: a=1\r\nSet-Cookie: b=2\r\nContent-Type: text/plain\r\n\r\nhola desde php").await.unwrap();
            stream.shutdown().await.unwrap();
            let _ = tx.send(seen);
        });
        (addr, rx)
    }

    #[tokio::test]
    async fn passes_requests_to_php_unchanged() {
        let (php, seen) = fake_php().await;
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let gateway = listener.local_addr().unwrap();
        tokio::spawn(serve(listener, php));

        let mut client = tokio::net::TcpStream::connect(gateway).await.unwrap();
        client.write_all(b"POST /api/x.php?a=1&b=%20 HTTP/1.1\r\nHost: hashcodcodespace.dev\r\nX-L8-Railway-Real-Ip: 203.0.113.7\r\nCookie: s=abc\r\nConnection: keep-alive, X-Drop\r\nX-Drop: hop\r\nContent-Type: application/json\r\nContent-Length: 11\r\n\r\n{\"ok\":true}").await.unwrap();
        let mut response = Vec::new();
        let mut buf = [0u8; 4096];
        loop {
            let n = tokio::time::timeout(Duration::from_secs(5), client.read(&mut buf)).await.unwrap().unwrap();
            response.extend_from_slice(&buf[..n]);
            if n == 0 || response.ends_with(b"0\r\n\r\n") { break; }
        }
        let response = String::from_utf8_lossy(&response).to_lowercase();
        assert!(response.starts_with("http/1.1 201 created"), "{response}");
        assert!(response.contains("x-test: php"));
        assert!(response.contains("set-cookie: a=1") && response.contains("set-cookie: b=2"), "both cookies kept");
        assert!(response.contains("hola desde php"));

        let request = String::from_utf8(seen.await.unwrap()).unwrap();
        let lower = request.to_lowercase();
        assert!(request.starts_with("POST /api/x.php?a=1&b=%20 HTTP/1.1\r\n"), "{request}");
        assert!(lower.contains("host: hashcodcodespace.dev"), "the visitor's Host is kept");
        assert!(lower.contains("x-l8-railway-real-ip: 203.0.113.7"));
        assert!(lower.contains("cookie: s=abc"));
        assert!(!lower.contains("x-drop"), "headers named in Connection are not forwarded");
        assert!(request.ends_with("{\"ok\":true}"), "the body arrives whole");
    }

    #[tokio::test]
    async fn answers_502_when_php_is_down() {
        let closed = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let dead = closed.local_addr().unwrap().to_string();
        drop(closed);
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let gateway = listener.local_addr().unwrap();
        tokio::spawn(serve(listener, dead));
        let mut client = tokio::net::TcpStream::connect(gateway).await.unwrap();
        client.write_all(b"GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n").await.unwrap();
        let mut response = String::new();
        client.read_to_string(&mut response).await.unwrap();
        assert!(response.starts_with("HTTP/1.1 502"), "{response}");
    }
}
