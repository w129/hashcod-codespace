//! Routes answered in Rust. Each route migrated from PHP is added here, with tests that compare its responses with the
//! ones PHP gave for the same requests (docs/RUST_GATEWAY.md). Anything not matched here goes to PHP unchanged.
//!
//! A ported route runs as PHP ran it: `gates::router_prelude` (everything router.php does before reaching the route),
//! then the route's own handler. Any step that answers `Step::Php` sends the original request, with its body, to PHP.
//! `HASHCOD_RUST_ROUTES_OFF` turns routes off without a deploy of new code: `all`, or a comma-separated list of paths.

use std::future::Future;
use std::pin::Pin;

use http_body_util::{BodyExt, Full, Limited};
use hyper::body::{Bytes, Incoming};
use hyper::header::CONTENT_LENGTH;
use hyper::{Method, Request, Response};

use crate::core::{self, Ctx, Reply, Step};
use crate::{Body, Peer, State};

mod speedtest;
mod pdf_extract;
mod legacy_auth;
mod file_vault;
mod file_text;
mod hashcod_send;
mod pdf_launch;
mod hashcod_cloud;
mod hashcod_sync;
mod hashcod_comments;
#[cfg(test)]
mod d3_parity;
mod ussd_webhook;
mod pro_cedula;
mod nodes_install;
mod consigna;
mod issue_tickets;
#[cfg(test)]
mod d4_parity;
mod opencrypt;
mod cloudflare;
mod durable_objects;
mod gateway;
mod upload;
mod admin_dashboard;
mod admin_ops;
mod constancia;
mod constancia_public;
mod public_paths;
mod browser_apps;
mod jupyter;
mod platform_subscription;
mod hfm_qr;
mod file_code;
mod hatch_share;
mod files_cli;
mod toolbook;
mod gitdock;
mod twindesk;
mod ai_access;
mod admin_device_status;
mod markdown_tools;
mod turnstile_config;
mod platform_activity;
mod raas;
mod ussd;
mod platform_period;
mod policy_consent;
mod platform_requests;
mod platform_auth;
mod ai_chat_gate;
mod account_qr;
mod platform_invite;
mod shared_cloud;
mod entry_product_editor;
mod health;
mod tokens;
mod coupon;
#[cfg(test)]
mod parity_r4;
#[cfg(test)]
mod b4_parity;
mod device_usage;
mod text_editor;
mod inbox;
mod neural;
mod vpn_gate;
mod api_agents;
mod forms_library;
mod drawdb_share;
mod hashcod_craft;
mod api_prs;
mod backend_runtime;
mod api_platform_state;
mod api_file_get;
mod api_repo;
#[cfg(test)]
mod api_php_parity;
#[cfg(test)]
mod d5_parity;

pub type Fut<'a> = Pin<Box<dyn Future<Output = Step<Reply>> + Send + 'a>>;

/// One ported route: its handler, and the largest body it reads (larger requests go to PHP unread).
pub struct Route {
    pub handler: for<'a> fn(&'a State, &'a mut Ctx) -> Fut<'a>,
    pub max_body: usize,
}

/// The table of ported routes, by exact path. Route modules register themselves here.
fn route_for(path: &str) -> Option<Route> {
    if let Some(r) = public_paths::route_for(path) { return Some(r); }
    if let Some(r) = file_vault::route_for(path) { return Some(r); }
    if let Some(r) = file_text::route_for(path) { return Some(r); }
    if let Some(r) = ussd_webhook::route_for(path) { return Some(r); }
    if let Some(r) = pro_cedula::route_for(path) { return Some(r); }
    if let Some(r) = nodes_install::route_for(path) { return Some(r); }
    if let Some(r) = consigna::route_for(path) { return Some(r); }
    if let Some(r) = issue_tickets::route_for(path) { return Some(r); }
    if let Some(r) = opencrypt::route_for(path) { return Some(r); }
    if let Some(r) = cloudflare::route_for(path) { return Some(r); }
    if let Some(r) = durable_objects::route_for(path) { return Some(r); }
    if let Some(r) = gateway::route_for(path) { return Some(r); }
    if let Some(r) = upload::route_for(path) { return Some(r); }
    if let Some(r) = admin_dashboard::route_for(path) { return Some(r); }
    if let Some(r) = admin_ops::route_for(path) { return Some(r); }
    if let Some(r) = platform_activity::route_for(path) { return Some(r); }
    if let Some(r) = constancia::route_for(path) { return Some(r); }
    if let Some(r) = constancia_public::route_for(path) { return Some(r); }
    if let Some(r) = browser_apps::route_for(path) { return Some(r); }
    if let Some(r) = jupyter::route_for(path) { return Some(r); }
    if let Some(r) = raas::route_for(path) { return Some(r); }
    if let Some(r) = ussd::route_for(path) { return Some(r); }
    if let Some(r) = platform_period::route_for(path) { return Some(r); }
    if let Some(r) = policy_consent::route_for(path) { return Some(r); }
    if let Some(r) = platform_requests::route_for(path) { return Some(r); }
    if let Some(r) = platform_auth::route_for(path) { return Some(r); }
    if let Some(r) = ai_chat_gate::route_for(path) { return Some(r); }
    if let Some(r) = account_qr::route_for(path) { return Some(r); }
    if let Some(r) = platform_invite::route_for(path) { return Some(r); }
    if let Some(r) = shared_cloud::route_for(path) { return Some(r); }
    if let Some(r) = entry_product_editor::route_for(path) { return Some(r); }
    if let Some(r) = health::route_for(path) { return Some(r); }
    if let Some(r) = tokens::route_for(path) { return Some(r); }
    if let Some(r) = coupon::route_for(path) { return Some(r); }
    if let Some(r) = device_usage::route_for(path) { return Some(r); }
    if let Some(r) = text_editor::route_for(path) { return Some(r); }
    if let Some(r) = inbox::route_for(path) { return Some(r); }
    if let Some(r) = neural::route_for(path) { return Some(r); }
    if let Some(r) = vpn_gate::route_for(path) { return Some(r); }
    if let Some(r) = platform_subscription::route_for(path) { return Some(r); }
    if let Some(r) = hfm_qr::route_for(path) { return Some(r); }
    if let Some(r) = file_code::route_for(path) { return Some(r); }
    if let Some(r) = hatch_share::route_for(path) { return Some(r); }
    if let Some(r) = files_cli::route_for(path) { return Some(r); }
    if let Some(r) = toolbook::route_for(path) { return Some(r); }
    if let Some(r) = gitdock::route_for(path) { return Some(r); }
    if let Some(r) = gitdock::protocol_route_for(path) { return Some(r); }
    if let Some(r) = twindesk::route_for(path) { return Some(r); }
    if let Some(r) = api_agents::route_for(path) { return Some(r); }
    if let Some(r) = forms_library::route_for(path) { return Some(r); }
    if let Some(r) = drawdb_share::route_for(path) { return Some(r); }
    if let Some(r) = hashcod_craft::route_for(path) { return Some(r); }
    if let Some(r) = api_prs::route_for(path) { return Some(r); }
    if let Some(r) = backend_runtime::route_for(path) { return Some(r); }
    if let Some(r) = api_platform_state::route_for(path) { return Some(r); }
    if let Some(r) = api_file_get::route_for(path) { return Some(r); }
    if let Some(r) = api_repo::route_for(path) { return Some(r); }
    if let Some(r) = ai_access::route_for(path) { return Some(r); }
    if let Some(r) = admin_device_status::route_for(path) { return Some(r); }
    if let Some(r) = markdown_tools::route_for(path) { return Some(r); }
    if let Some(r) = turnstile_config::route_for(path) { return Some(r); }
    if let Some(r) = legacy_auth::route_for(path) { return Some(r); }
    if let Some(r) = hashcod_send::route_for(path) { return Some(r); }
    if let Some(r) = pdf_launch::route_for(path) { return Some(r); }
    if let Some(r) = hashcod_cloud::route_for(path) { return Some(r); }
    if let Some(r) = hashcod_sync::route_for(path) { return Some(r); }
    if let Some(r) = hashcod_comments::route_for(path) { return Some(r); }
    None
}

/// Routes whose handlers run router.php's steps after the gates themselves (period guard, permit check, web
/// bootstrap), each verified against PHP; for these the pipeline runs only `gates::router_prelude_gates_only`.
const GATES_ONLY: &[&str] = &[
    "/api/hashcod-shared-state", "/api/hashcod-shared-files", "/api/hashcod-shared-text-editor", "/api/hashcod-shared-storage",
    "/api/hashcod-builder", "/api/hashcod-builder-review", "/api/hashcod-coupon", "/api/entry-product-editor", "/health/live", "/health/ready", "/health/startup",
    "/api/tokens/status", "/api/tokens/consume", "/api/tokens/unlock", "/api/device-usage", "/api/hashcod-text-editor",
    "/api/neural/estado", "/api/neural/sesion", "/api/neural/webhook", "/npm/hashcod-files.tgz", "/npm/hashcod-files-1.0.0.tgz",
];

/// Routes (mostly pages outside /api/) whose handlers run every router.php step before their dispatch point themselves,
/// with the core::gates / core::security functions, because neither prelude stops at the right place for them.
/// Each route module adds its own test here, one line each.
fn self_prelude(path: &str) -> bool {
    if constancia_public::self_prelude(path) { return true; }
    if public_paths::self_prelude(path) { return true; }
    let _ = path;
    if browser_apps::self_prelude(path) { return true; }
    if jupyter::self_prelude(path) { return true; }
    if legacy_auth::self_prelude(path) { return true; }
    if file_vault::self_prelude(path) { return true; }
    if file_text::self_prelude(path) { return true; }
    if ussd_webhook::self_prelude(path) { return true; }
    if nodes_install::self_prelude(path) { return true; }
    if consigna::self_prelude(path) { return true; }
    if opencrypt::self_prelude(path) { return true; }
    if cloudflare::self_prelude(path) { return true; }
    if durable_objects::self_prelude(path) { return true; }
    if gateway::self_prelude(path) { return true; }
    if upload::self_prelude(path) { return true; }
    if admin_dashboard::self_prelude(path) { return true; }
    if admin_ops::self_prelude(path) { return true; }
    false
}

fn route_off(path: &str) -> bool {
    let off = std::env::var("HASHCOD_RUST_ROUTES_OFF").unwrap_or_default();
    off.split(',').map(str::trim).any(|p| p.eq_ignore_ascii_case("all") || p == path)
}

/// `Ok` when Rust answered the request; `Err` hands the request back (body intact), to be passed to PHP.
pub async fn answer(state: &State, req: Request<Incoming>) -> Result<Response<Body>, Request<Body>> {
    if req.uri().path() == "/api/speedtest" {
        return speedtest::answer(state, req).await;
    }
    if matches!(req.uri().path(), "/api/pdf-extract" | "/api/pdf-extract/status") && !route_off(req.uri().path()) {
        return pdf_extract::answer(state, req).await;
    }
    dispatch(state, req.map(|b| b.boxed())).await
}

/// The routes table for a request whose body is already a `Body` (also used by src/notes.rs, which reads Hashcod Send's
/// JSON first). `Err` hands the request back (body intact), to be passed to PHP.
pub async fn dispatch(state: &State, req: Request<Body>) -> Result<Response<Body>, Request<Body>> {
    let path = req.uri().path().to_string();
    let Some(route) = route_for(&path).filter(|_| !route_off(&path)) else { return Err(req) };

    // Read the body only when its size is declared and within the route's limit; otherwise PHP reads it.
    let declared = req.headers().get(CONTENT_LENGTH).and_then(|v| v.to_str().ok()).and_then(|v| v.trim().parse::<usize>().ok());
    let has_body = !matches!(*req.method(), Method::GET | Method::HEAD | Method::OPTIONS) || declared.unwrap_or(0) > 0;
    if has_body && declared.map_or(true, |n| n > route.max_body) {
        return Err(req);
    }
    let (parts, body) = req.into_parts();
    let bytes = if has_body {
        match Limited::new(body, route.max_body).collect().await {
            Ok(collected) => collected.to_bytes(),
            Err(_) => {
                // The connection failed mid-body; PHP would have seen the same broken request.
                return Ok(Reply { status: 400, headers: vec![], body: Vec::new() }.into_response());
            }
        }
    } else {
        Bytes::new()
    };
    let replay = |parts: hyper::http::request::Parts, bytes: Bytes| Request::from_parts(parts, Full::new(bytes).map_err(|never| match never {}).boxed());

    let peer = parts.extensions.get::<Peer>().map(|p| p.0).unwrap_or(std::net::IpAddr::from([127, 0, 0, 1]));
    let mut ctx = Ctx {
        method: parts.method.clone(),
        path: path.clone(),
        query: parts.uri.query().unwrap_or("").to_string(),
        headers: parts.headers.clone(),
        remote_addr: peer,
        cookies: core::parse_cookies(&parts.headers),
        body: bytes.to_vec(),
        out: Reply::new(),
        env: state.env.clone(),
    };
    // GitDock's desktop protocol (/gitdock/*) is answered by router.php right after TRACE and the project hosts, before
    // every gate: its handler runs those first steps itself.
    let prelude = if core::gates::sync_path(&path).starts_with("/gitdock/") || self_prelude(&path) {
        Step::Go(())
    } else if GATES_ONLY.contains(&path.as_str()) || core::api_php::runs_router_steps(&path) {
        core::gates::router_prelude_gates_only(state, &mut ctx).await
    } else {
        core::gates::router_prelude(state, &mut ctx).await
    };
    let outcome = match prelude {
        Step::Go(()) => (route.handler)(state, &mut ctx).await,
        Step::Halt(reply) => Step::Halt(reply),
        Step::Php => Step::Php,
    };
    match outcome {
        Step::Go(reply) | Step::Halt(reply) => Ok(reply.into_response()),
        Step::Php => Err(replay(parts, bytes)),
    }
}
