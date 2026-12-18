//! Routes answered in Rust. Each route migrated from PHP is added here, with a test in `tests/` that compares its
//! response with the one PHP gave for the same request (docs/RUST_GATEWAY.md). Anything not matched here goes to PHP.

use hyper::body::Incoming;
use hyper::{Request, Response};

use crate::Body;

pub async fn answer(_req: &Request<Incoming>, _php_upstream: &str) -> Option<Response<Body>> {
    // No route has moved yet: this first step only puts the gateway in front of PHP.
    None
}
