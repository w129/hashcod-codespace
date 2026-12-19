//! What router.php does before it reaches a route, and the period guard (platform-period-lib.php). (in progress)
//! Until ported, every function answers `Step::Php`, so no request is answered in Rust without these checks.

use super::{Ctx, Step};
use crate::State;

/// Everything router.php runs before dispatching an `/api/` route.
pub async fn router_prelude(_state: &State, _ctx: &mut Ctx) -> Step<()> {
    Step::Php
}

/// `platformPeriodGuard($requirePro, $peak)`.
pub async fn platform_period_guard(_state: &State, _ctx: &mut Ctx, _require_pro: bool, _peak: bool) -> Step<()> {
    Step::Php
}
