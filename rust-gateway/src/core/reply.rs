//! A response built the way PHP builds one: `header()` calls in order (a later call with the same name replaces the
//! earlier one unless it is `Set-Cookie`), `http_response_code()`, then the body.

use http_body_util::{BodyExt, Full};
use hyper::body::Bytes;
use hyper::header::{HeaderName, HeaderValue};
use hyper::{Response, StatusCode};
use serde_json::Value;

use crate::Body;

#[derive(Debug, Clone, Default)]
pub struct Reply {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl Reply {
    pub fn new() -> Self {
        Reply { status: 200, headers: Vec::new(), body: Vec::new() }
    }
    /// PHP `header("Name: value")` (replace = true).
    pub fn header(&mut self, name: &str, value: impl Into<String>) {
        let value = value.into();
        if !name.eq_ignore_ascii_case("set-cookie") {
            self.headers.retain(|(n, _)| !n.eq_ignore_ascii_case(name));
        }
        self.headers.push((name.to_string(), value));
    }
    /// PHP `header("Name: value", false)`.
    pub fn add_header(&mut self, name: &str, value: impl Into<String>) {
        self.headers.push((name.to_string(), value.into()));
    }
    pub fn remove_header(&mut self, name: &str) {
        self.headers.retain(|(n, _)| !n.eq_ignore_ascii_case(name));
    }
    pub fn get_header(&self, name: &str) -> Option<&str> {
        self.headers.iter().rev().find(|(n, _)| n.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }

    /// `hcsJson($payload, $status)` from hashcod-shared-cloud.php, applied on top of the headers sent so far.
    pub fn hcs_json(mut self, payload: &Value, status: u16) -> Reply {
        self.status = status;
        self.header("Content-Type", "application/json; charset=utf-8");
        self.header("Cache-Control", "no-store, max-age=0, must-revalidate");
        self.header("X-Content-Type-Options", "nosniff");
        self.body = crate::seal::php_json_unicode(payload);
        self
    }

    pub fn into_response(mut self) -> Response<Body> {
        // A file named by `file_body::stream` is sent from disk as it is read (the marker header is never sent).
        let body = match super::file_body::take(&mut self) {
            Some(path) => super::file_body::body(path),
            None => Full::new(Bytes::from(self.body)).map_err(|never| match never {}).boxed(),
        };
        let mut response = Response::new(body);
        *response.status_mut() = StatusCode::from_u16(self.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
        let headers = response.headers_mut();
        for (name, value) in self.headers {
            if let (Ok(n), Ok(v)) = (HeaderName::from_bytes(name.as_bytes()), HeaderValue::from_str(&value)) {
                headers.append(n, v);
            }
        }
        response
    }
}
