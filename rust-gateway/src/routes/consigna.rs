//! `/c/<código>.<firma>` (hashcod-consigna-lib.php `consignaServe`, docs/OPENCRIPTG_CONSIGNA.md): the public, signed
//! link of something kept in OpencriptG's consigna (the one its QR carries).
//!
//! router.php reaches it after the web security bootstrap and its OPTIONS answer: the handler runs those steps itself
//! (`routes::self_prelude`, through `browser_apps::page_prelude`). A signature that does not check out is a 404 page
//! without asking FileCodeBox; a right signature with a method other than GET/HEAD is a 405.
//!
//! Left to PHP, decided before any step runs: a right signature with GET or HEAD. The download is streamed from
//! FileCodeBox over the internal HTTPS hop that curl pins to FileCodeBox's own self-signed certificate (used as the only
//! CA, with a public-key pin), and checks the RaaS debt first; that hop is not reproduced here. So is the data key when
//! only PHP can read it.

use super::{Fut, Route};
use crate::core::router_steps::with_default_content_type;
use crate::core::{consigna, gates, secrets_data, Ctx, Reply, Step};
use crate::{step, State};

pub fn route_for(path: &str) -> Option<Route> {
    if path.starts_with("//") {
        return None;
    }
    consigna::parse_link(&gates::sync_path(path)).map(|_| Route { handler, max_body: 65536 })
}

pub fn self_prelude(path: &str) -> bool {
    route_for(path).is_some()
}

fn handler<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        let head = ctx.method.as_str() == "HEAD";
        let cut = |mut r: Reply| {
            // PHP's built-in server sends its default Content-type when the script set none, and no body to HEAD.
            r = with_default_content_type(r);
            if head {
                r.body.clear();
            }
            r
        };
        match serve(state, ctx).await {
            Step::Go(r) => Step::Go(cut(r)),
            Step::Halt(r) => Step::Halt(cut(r)),
            Step::Php => Step::Php,
        }
    })
}

pub(crate) async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    let uri = gates::sync_path(&ctx.path);
    let Some((code, sig)) = consigna::parse_link(&uri) else { return Step::Php };
    let key = step!(secrets_data::data_key(&ctx.env));
    let valid = crate::core::raas_php::hash_equals(&consigna::sign(&key, code), sig);
    let get_or_head = matches!(ctx.method.as_str(), "GET" | "HEAD");
    if valid && get_or_head {
        return Step::Php;
    }
    step!(super::browser_apps::page_prelude(state, ctx).await);
    ctx.out.header("X-Content-Type-Options", "nosniff");
    ctx.out.header("Referrer-Policy", "no-referrer");
    ctx.out.header("Cache-Control", "private, no-store");
    let mut r = std::mem::take(&mut ctx.out);
    if !valid {
        r.status = 404;
        r.header("Content-Type", "text/html; charset=utf-8");
        r.header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'");
        r.body = consigna::NOT_FOUND_PAGE.as_bytes().to_vec();
        return Step::Go(r);
    }
    r.status = 405;
    r.header("Allow", "GET, HEAD");
    Step::Go(r)
}
