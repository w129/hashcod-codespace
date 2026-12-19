//! A fake HTTP service for parity tests (GoTrue, Cloudflare): records every request and answers through a handler, so
//! PHP and Rust can be pointed at the same one and their calls compared.

use std::sync::{Arc, Mutex};

use serde_json::Value;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

#[derive(Debug, Clone, PartialEq)]
pub struct Call {
    pub method: String,
    pub target: String,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl Call {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(n, _)| n == name).map(|(_, v)| v.as_str())
    }
    pub fn json(&self) -> Value {
        serde_json::from_slice(&self.body).unwrap_or(Value::Null)
    }
}

pub type Handler = Arc<dyn Fn(&Call) -> (u16, String) + Send + Sync>;

#[derive(Clone)]
pub struct Fake {
    pub url: String,
    handler: Arc<Mutex<Handler>>,
    seen: Arc<Mutex<Vec<Call>>>,
}

impl Fake {
    pub async fn start() -> Fake {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let handler: Handler = Arc::new(|_| (404, r#"{"msg":"no handler"}"#.to_string()));
        let fake = Fake { url, handler: Arc::new(Mutex::new(handler)), seen: Arc::default() };
        let (handler, seen) = (fake.handler.clone(), fake.seen.clone());
        tokio::spawn(async move {
            loop {
                let Ok((mut stream, _)) = listener.accept().await else { return };
                let (handler, seen) = (handler.clone(), seen.clone());
                tokio::spawn(async move {
                    {
                        let mut raw = Vec::new();
                        let mut buf = [0u8; 8192];
                        let (head, mut body) = loop {
                            if let Some(end) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
                                let body = raw.split_off(end + 4);
                                break (String::from_utf8_lossy(&raw).into_owned(), body);
                            }
                            match stream.read(&mut buf).await {
                                Ok(0) | Err(_) => return,
                                Ok(n) => raw.extend_from_slice(&buf[..n]),
                            }
                        };
                        let mut lines = head.split("\r\n");
                        let mut first = lines.next().unwrap_or("").split(' ');
                        let method = first.next().unwrap_or("").to_string();
                        let target = first.next().unwrap_or("").to_string();
                        let headers: Vec<(String, String)> =
                            lines.filter_map(|l| l.split_once(':')).map(|(n, v)| (n.trim().to_ascii_lowercase(), v.trim().to_string())).collect();
                        let length = headers.iter().find(|(n, _)| n == "content-length").and_then(|(_, v)| v.parse::<usize>().ok()).unwrap_or(0);
                        if headers.iter().any(|(n, v)| n == "expect" && v.eq_ignore_ascii_case("100-continue")) {
                            let _ = stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n").await;
                        }
                        while body.len() < length {
                            match stream.read(&mut buf).await {
                                Ok(0) | Err(_) => break,
                                Ok(n) => body.extend_from_slice(&buf[..n]),
                            }
                        }
                        let call = Call { method, target, headers, body };
                        let h = handler.lock().unwrap().clone();
                        let (status, answer) = h(&call);
                        seen.lock().unwrap().push(call);
                        let reply = format!("HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{answer}", answer.len());
                        let _ = stream.write_all(reply.as_bytes()).await;
                        let _ = stream.shutdown().await;
                    }
                });
            }
        });
        fake
    }

    pub fn on(&self, f: impl Fn(&Call) -> (u16, String) + Send + Sync + 'static) {
        *self.handler.lock().unwrap() = Arc::new(f);
    }

    pub fn take(&self) -> Vec<Call> {
        std::mem::take(&mut *self.seen.lock().unwrap())
    }
}

/// A call as both sides must make it: method, target, the headers PHP sets, and the body with clock and random parts
/// replaced (`masks` are JSON string fields whose values are random).
pub fn shape(c: &Call, masks: &[&str]) -> String {
    let mut body = String::from_utf8_lossy(&c.body).into_owned();
    if let Ok(v) = serde_json::from_slice::<Value>(&c.body) {
        let mut v = v;
        mask(&mut v, masks);
        body = v.to_string();
    }
    // Ten-digit numbers are clock readings.
    let mut out = String::new();
    let mut digits = String::new();
    for ch in body.chars().chain(std::iter::once('\0')) {
        if ch.is_ascii_digit() {
            digits.push(ch);
            continue;
        }
        out.push_str(if digits.len() == 10 { "<T>" } else { &digits });
        digits.clear();
        if ch != '\0' {
            out.push(ch);
        }
    }
    let pick = |n: &str| c.header(n).unwrap_or("-").to_string();
    format!("{} {} apikey={} auth={} ct={} accept={} body={out}", c.method, c.target, pick("apikey"), pick("authorization"), pick("content-type"), pick("accept"))
}

fn mask(v: &mut Value, keys: &[&str]) {
    match v {
        Value::Object(m) => {
            for (k, x) in m.iter_mut() {
                if keys.contains(&k.as_str()) && x.is_string() {
                    *x = Value::String("<MASK>".into());
                } else {
                    mask(x, keys);
                }
            }
        }
        Value::Array(a) => a.iter_mut().for_each(|x| mask(x, keys)),
        _ => {}
    }
}
