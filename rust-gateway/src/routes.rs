//! Routes answered in Rust. Each route migrated from PHP is added here, with tests that compare its responses with the
//! ones PHP gave for the same requests (docs/RUST_GATEWAY.md). Anything not matched here goes to PHP unchanged.

use hyper::body::Incoming;
use hyper::{Request, Response};

use crate::{Body, State};

mod speedtest;

/// `Ok` when Rust answered the request; `Err` hands the untouched request back, to be passed to PHP.
pub async fn answer(state: &State, req: Request<Incoming>) -> Result<Response<Body>, Request<Incoming>> {
    if req.uri().path() == "/api/speedtest" {
        return speedtest::answer(state, req).await;
    }
    Err(req)
}
