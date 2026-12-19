//! Routes answered in Rust. Each route migrated from PHP is added here, with tests that compare its responses with the
//! ones PHP gave for the same requests (docs/RUST_GATEWAY.md). Anything not matched here goes to PHP unchanged.

use hyper::body::Incoming;
use hyper::{Request, Response};

use crate::{Body, State};

mod speedtest;

/// `Ok` when Rust answered the request; `Err` hands the untouched request back, to be passed to PHP.
pub async fn answer(state: &State, req: Request<Incoming>) -> Result<Response<Body>, Request<Incoming>> {
    let path = req.uri().path();
    if path == "/api/speedtest" {
        return speedtest::answer(state, req).await;
    }
    // Notas (src/notes.rs): la puerta de Caddy y el aviso de Hashcod Send, sin PHP.
    if path == "/api/notes-gate" {
        return Ok(crate::notes::gate(state, &req).await);
    }
    if path == "/api/hashcod-send" && crate::notes::is_send_json(&req) {
        return Ok(crate::notes::send(state, req).await);
    }
    Err(req)
}
