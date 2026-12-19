//! `/api/pqc-actions` (pqc-actions.php over pqc-actions-lib.php, `core::pqc_actions`): GET reads the session's chain
//! (and the action public key), POST records one signed action and returns its receipt and permit.
//!
//! router.php dispatches it right after the background controllers, before `pqaRequirePermitForMutation` and without
//! the web bootstrap (`gates::router_prelude` stops there for it).
//!
//! Handed to PHP before anything is written: Supabase configured (PHP mirrors each chain into `l8_app_states`), the
//! HMAC secret or the action keypair in the shared store or about to be generated, JSON or stored state PHP would cast
//! with rules not reproduced here.

use serde_json::{json, Value};

use super::{Fut, Route};
use crate::core::pqc_actions::{self as pqa, Outcome};
use crate::core::{phpjson, router_steps, supabase_cfg, Ctx, Reply, Step};
use crate::{step, State};

pub fn route_for(path: &str) -> Option<Route> {
    (path == "/api/pqc-actions").then_some(Route { handler: handle, max_body: 16_384 })
}

fn handle<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move { serve(ctx) })
}

fn reply(ctx: &mut Ctx, status: u16, payload: &Value) -> Step<Reply> {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.body = phpjson::encode(payload, phpjson::UNICODE_SLASHES);
    Step::Go(r)
}

fn serve(ctx: &mut Ctx) -> Step<Reply> {
    ctx.out.header("Content-Type", "application/json; charset=utf-8");
    ctx.out.header("Cache-Control", "no-store, no-cache, must-revalidate");
    ctx.out.header("Pragma", "no-cache");
    ctx.out.header("X-Content-Type-Options", "nosniff");
    if !step!(pqa::same_origin(ctx)) {
        return reply(ctx, 403, &json!({"ok": false, "error": "origin_mismatch"}));
    }
    let method = ctx.method.as_str().to_ascii_uppercase();
    if method != "GET" && method != "POST" {
        ctx.out.header("Allow", "GET, POST");
        return reply(ctx, 405, &json!({"ok": false, "error": "method_not_allowed"}));
    }
    if method == "POST" {
        if !ctx.header("x-requested-with").unwrap_or_default().eq_ignore_ascii_case("XMLHttpRequest") {
            return reply(ctx, 403, &json!({"ok": false, "error": "xhr_required"}));
        }
        let content_type = ctx.header("content-type").unwrap_or_default().to_ascii_lowercase();
        if !content_type.is_empty() && !content_type.contains("application/json") {
            return reply(ctx, 415, &json!({"ok": false, "error": "json_required"}));
        }
        if ctx.body.len() > 16_384 {
            return reply(ctx, 413, &json!({"ok": false, "error": "payload_too_large"}));
        }
    }
    // Everything that would send this request to PHP, decided before any file is touched.
    if step!(supabase_cfg::configured(&ctx.env)) {
        return Step::Php;
    }
    let key = step!(pqa::secret(ctx));
    let keypair = step!(pqa::keypair(ctx));

    if method == "GET" {
        let session = step!(pqa::current_session(ctx, &key));
        let state = step!(pqa::read_state(ctx, &session));
        let action = ctx.get("action").map(|a| phpjson::trim(&a).to_ascii_lowercase()).unwrap_or_else(|| "bootstrap".into());
        if keypair.is_none() {
            pqa::keypair_none_effects(ctx);
        }
        let active = keypair.is_some();
        let fingerprint = keypair.as_ref().map(|k| pqa::fingerprint(&k.public_key_b64)).unwrap_or_default();
        if action == "public-key" {
            let public = keypair.as_ref().map(|k| k.public_key_b64.clone()).unwrap_or_default();
            return reply(
                ctx,
                200,
                &json!({"ok": true, "algorithm": pqa::ALGORITHM, "standard": pqa::STANDARD_NAME, "active": active, "public_key_b64": public, "key_fingerprint": fingerprint}),
            );
        }
        let enforcement = step!(router_steps::pqa_enforcement_enabled(ctx));
        let expires = phpjson::intval(phpjson::get(&session, "exp")).unwrap_or(0);
        return reply(
            ctx,
            200,
            &json!({
                "ok": true, "protocol": "HASHCOD-PQC-ACTION-V1", "algorithm": pqa::ALGORITHM, "standard": pqa::STANDARD_NAME, "pqc_active": active,
                "key_fingerprint": fingerprint,
                "session": {"expires_at": expires, "next_seq": state.last_seq + 1, "chain_head": state.chain_head},
                "enforcement": enforcement, "permit_ttl_seconds": pqa::PERMIT_TTL,
            }),
        );
    }

    let body = match phpjson::decode(&ctx.body) {
        Ok(v) => v.filter(phpjson::is_array),
        Err(_) => return Step::Php,
    };
    let Some(body) = body else { return reply(ctx, 400, &json!({"ok": false, "error": "invalid_json"})) };
    let Ok(input) = pqa::input(&body) else { return Step::Php };
    let session = step!(pqa::current_session(ctx, &key));
    let uri = if ctx.query.is_empty() { ctx.path.clone() } else { format!("{}?{}", ctx.path, ctx.query) };
    match step!(pqa::process(ctx, &key, &session, &input, &uri, keypair.as_ref())) {
        Outcome::Done(status, payload) => reply(ctx, status, &payload),
        Outcome::Error(status, code) => reply(ctx, status, &json!({"ok": false, "error": code})),
    }
}
