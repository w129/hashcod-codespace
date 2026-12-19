//! `pqaRequirePermitForMutation($path)` (pqc-actions-lib.php), which router.php runs before the controllers dispatched
//! after it (text editor, neural network, device usage…). Off by default; when `HASHCOD_PQC_ACTION_ENFORCE` is on, a
//! state-changing request needs a signed ML-DSA-87 permit, which only PHP validates: `Php`.

use super::{Ctx, Step};

pub fn require_for_mutation(ctx: &Ctx, path: &str) -> Step<()> {
    let Ok(value) = ctx.env.secret("HASHCOD_PQC_ACTION_ENFORCE") else { return Step::Php };
    let value = if value.is_empty() { "0".to_string() } else { value };
    let enforced = ["1", "true", "yes", "on"].contains(&super::env::php_trim(&value).to_ascii_lowercase().as_str());
    if !enforced {
        return Step::Go(());
    }
    let mutating = ["POST", "PUT", "PATCH", "DELETE"].contains(&ctx.method.as_str().to_ascii_uppercase().as_str());
    if !mutating || path == "/api/pqc-actions" || path == "/api/twindesk" {
        return Step::Go(());
    }
    Step::Php
}
