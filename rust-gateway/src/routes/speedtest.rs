//! `/api/speedtest` (docs/INTERNET_SPEED.md): the internet-speed measurement of the side menu, moved from
//! `speedtest-api.php`.
//!
//! In PHP, every download (up to 25 MB) and upload (up to 16 MB) kept the single PHP process busy for the whole transfer,
//! so a measurement, which runs by itself when someone opens the platform, held up everybody else's pages. Here the bytes
//! move in Rust and PHP only answers a tiny check first.
//!
//! Who may measure stays decided by PHP, exactly as before: before each download or upload, the gateway sends PHP the same
//! request as `GET /api/speedtest?ping=1` (same headers, cookies and client IP), which runs the same origin, header, ban
//! and rate-limit checks (`speedtest-api.php`) and counts one request in the same 40-per-minute window. If PHP refuses,
//! its refusal goes back unchanged. If it accepts, Rust sends or reads the bytes with the headers PHP sends.
//! `?ping=1` itself, and any request whose size is not a plain valid number, still goes to PHP untouched.

use std::time::{SystemTime, UNIX_EPOCH};

use http_body_util::{BodyExt, Empty, StreamBody};
use hyper::body::{Bytes, Frame, Incoming};
use hyper::header::{self, HeaderValue};
use hyper::{Method, Request, Response, StatusCode, Uri};

use crate::{Body, State};

const MAX_DOWN: u64 = 25 * 1024 * 1024;
const MAX_UP: u64 = 16 * 1024 * 1024;
const CHUNK: usize = 262_144;

/// `bytes` exactly as PHP accepts it here: digits only, 1..=25 MB. Anything else is left to PHP, which answers it.
fn download_size(query: Option<&str>) -> Option<u64> {
    let query = query.unwrap_or("");
    let mut size = None;
    for pair in query.split('&').filter(|p| !p.is_empty()) {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        match key {
            "bytes" if size.is_none() && !value.is_empty() && value.len() <= 9 && value.bytes().all(|b| b.is_ascii_digit()) => {
                size = value.parse::<u64>().ok();
            }
            _ => return None, // ping, repeated or unknown parameters: PHP decides
        }
    }
    let size = size.unwrap_or(1_048_576);
    (1..=MAX_DOWN).contains(&size).then_some(size)
}

/// Asks PHP whether this request may measure: the same request, as `GET ?ping=1`. `Ok` carries PHP's accepting response.
async fn gate(state: &State, req: &Request<Incoming>) -> Result<Response<Incoming>, Response<Body>> {
    let uri: Uri = format!("http://{}/api/speedtest?ping=1", state.upstream).parse().expect("valid gate URI");
    let mut check = Request::builder().method(Method::GET).uri(uri).body(Empty::<Bytes>::new().map_err(|never| match never {}).boxed()).expect("gate request");
    let headers = check.headers_mut();
    for (name, value) in req.headers() {
        if name == header::CONTENT_LENGTH || name == header::CONTENT_TYPE || name == header::TRANSFER_ENCODING || name == header::EXPECT {
            continue;
        }
        headers.append(name.clone(), value.clone());
    }
    crate::strip_hop_by_hop(headers);
    match state.client.request(check).await {
        Ok(response) if response.status() == StatusCode::OK => Ok(response),
        Ok(refusal) => {
            let (mut parts, body) = refusal.into_parts();
            crate::strip_hop_by_hop(&mut parts.headers);
            Err(Response::from_parts(parts, body.boxed()))
        }
        Err(error) => {
            eprintln!("[gateway] speedtest gate: {error}");
            Err(crate::full(StatusCode::BAD_GATEWAY, "text/plain; charset=utf-8", "Bad Gateway"))
        }
    }
}

/// The headers of PHP's accepting answer (its security headers) without the ones that describe that small JSON body.
fn base_headers(accepted: &Response<Incoming>) -> hyper::HeaderMap {
    let mut headers = accepted.headers().clone();
    crate::strip_hop_by_hop(&mut headers);
    for name in [header::CONTENT_TYPE, header::CONTENT_LENGTH, header::CACHE_CONTROL, header::CONTENT_ENCODING] {
        headers.remove(name);
    }
    headers
}

/// Fast incompressible bytes (xoshiro256**); a speed sample needs bytes that no one can compress, not secret ones.
struct Noise([u64; 4]);

impl Noise {
    fn new() -> Self {
        let mut seed = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos() as u64).unwrap_or(0x9e37_79b9_7f4a_7c15);
        seed ^= (&seed as *const u64 as u64).rotate_left(17);
        let mut next = || {
            seed = seed.wrapping_add(0x9e37_79b9_7f4a_7c15);
            let mut z = seed;
            z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
            z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
            z ^ (z >> 31)
        };
        Noise([next(), next(), next(), next()])
    }

    fn fill(&mut self, out: &mut [u8]) {
        for chunk in out.chunks_mut(8) {
            let s = &mut self.0;
            let value = s[1].wrapping_mul(5).rotate_left(7).wrapping_mul(9);
            let t = s[1] << 17;
            s[2] ^= s[0];
            s[3] ^= s[1];
            s[1] ^= s[2];
            s[0] ^= s[3];
            s[2] ^= t;
            s[3] = s[3].rotate_left(45);
            chunk.copy_from_slice(&value.to_le_bytes()[..chunk.len()]);
        }
    }
}

fn download(accepted: &Response<Incoming>, size: u64) -> Response<Body> {
    let mut noise = Noise::new();
    let mut left = size;
    let stream = futures_lite_stream(move || {
        if left == 0 {
            return None;
        }
        let n = left.min(CHUNK as u64) as usize;
        let mut buf = vec![0u8; n];
        noise.fill(&mut buf);
        left -= n as u64;
        Some(Ok::<_, hyper::Error>(Frame::data(Bytes::from(buf))))
    });
    let mut response = Response::new(StreamBody::new(stream).boxed());
    let headers = response.headers_mut();
    *headers = base_headers(accepted);
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/octet-stream"));
    headers.insert(header::CONTENT_LENGTH, HeaderValue::from(size));
    // «identity»: ni Caddy ni nadie la comprime (los bytes ya son aleatorios), y sin caché: cada medición viaja entera.
    headers.insert(header::CONTENT_ENCODING, HeaderValue::from_static("identity"));
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store, no-transform, max-age=0"));
    headers.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    headers.insert("x-accel-buffering", HeaderValue::from_static("no"));
    response
}

/// The same JSON PHP's `hcsJson` writes, with PHP's headers.
fn json(accepted: &Response<Incoming>, status: StatusCode, body: String) -> Response<Body> {
    let mut response = crate::full(status, "application/json; charset=utf-8", body);
    let mut headers = base_headers(accepted);
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json; charset=utf-8"));
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store, max-age=0, must-revalidate"));
    headers.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    *response.headers_mut() = headers;
    response
}

async fn upload(accepted: &Response<Incoming>, mut body: Incoming) -> Response<Body> {
    let mut bytes: u64 = 0;
    while bytes <= MAX_UP {
        match body.frame().await {
            Some(Ok(frame)) => {
                if let Some(data) = frame.data_ref() {
                    bytes += data.len() as u64;
                }
            }
            Some(Err(_)) | None => break,
        }
    }
    if bytes > MAX_UP {
        return json(accepted, StatusCode::PAYLOAD_TOO_LARGE, r#"{"ok":false,"error":"La muestra de subida es demasiado grande."}"#.to_string());
    }
    json(accepted, StatusCode::OK, format!(r#"{{"ok":true,"bytes":{bytes}}}"#))
}

pub async fn answer(state: &State, req: Request<Incoming>) -> Result<Response<Body>, Request<Body>> {
    if req.method() == Method::GET {
        let Some(size) = download_size(req.uri().query()) else { return Err(req.map(|b| b.boxed())) };
        return Ok(match gate(state, &req).await {
            Ok(accepted) => download(&accepted, size),
            Err(refusal) => refusal,
        });
    }
    if req.method() == Method::POST {
        let accepted = match gate(state, &req).await {
            Ok(accepted) => accepted,
            Err(refusal) => return Ok(refusal),
        };
        return Ok(upload(&accepted, req.into_body()).await);
    }
    Err(req.map(|b| b.boxed())) // other methods: PHP answers 405
}

/// A tiny stream adapter: calls `next` until it returns `None`.
fn futures_lite_stream<T, F: FnMut() -> Option<T> + Unpin>(next: F) -> impl futures_core::Stream<Item = T> + Unpin + Send + 'static
where
    F: Send + 'static,
    T: Send + 'static,
{
    struct S<F>(F);
    impl<T, F: FnMut() -> Option<T> + Unpin> futures_core::Stream for S<F> {
        type Item = T;
        fn poll_next(mut self: std::pin::Pin<&mut Self>, _cx: &mut std::task::Context<'_>) -> std::task::Poll<Option<T>> {
            std::task::Poll::Ready((self.0)())
        }
    }
    S(next)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_match_php() {
        assert_eq!(download_size(None), Some(1_048_576));
        assert_eq!(download_size(Some("bytes=1")), Some(1));
        assert_eq!(download_size(Some("bytes=26214400")), Some(26_214_400));
        assert_eq!(download_size(Some("bytes=26214401")), None);
        assert_eq!(download_size(Some("bytes=0")), None);
        assert_eq!(download_size(Some("bytes=10abc")), None);
        assert_eq!(download_size(Some("ping=1")), None);
        assert_eq!(download_size(Some("bytes=5&ping=1")), None);
        assert_eq!(download_size(Some("bytes=5&bytes=6")), None);
    }

    #[test]
    fn noise_is_incompressible_enough() {
        let mut buf = vec![0u8; 1 << 16];
        Noise::new().fill(&mut buf);
        let mut counts = [0u32; 256];
        buf.iter().for_each(|b| counts[*b as usize] += 1);
        let expected = buf.len() as f64 / 256.0;
        assert!(counts.iter().all(|c| (*c as f64) > expected * 0.7 && (*c as f64) < expected * 1.3));
    }
}
