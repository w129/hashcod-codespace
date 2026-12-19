//! `/c/<código>.<firma>` (hashcod-consigna-lib.php `consignaServe`, docs/OPENCRIPTG_CONSIGNA.md): the public, signed
//! link of something kept in OpencriptG's consigna (the one its QR carries).
//!
//! router.php reaches it after the web security bootstrap and its OPTIONS answer: the handler runs those steps itself
//! (`routes::self_prelude`, through `browser_apps::page_prelude`). A signature that does not check out is a 404 page
//! without asking FileCodeBox; a right signature with a method other than GET/HEAD is a 405.
//!
//! With a right signature, GET and HEAD check the RaaS debt (`raasDebtNoDownload`) and fetch the file from FileCodeBox
//! (core/consigna.rs `fetch`), copying its type, disposition and length, under a sandboxing CSP. The file is held in
//! memory and sent whole once it has arrived (PHP streams it as it arrives: same bytes).
//!
//! Left to PHP, decided before any step runs: a FileCodeBox certificate or address whose acceptance by curl
//! core/consigna.rs cannot vouch for (`tls_check`), a RaaS-debt check only PHP can make, and a data key only PHP reads.

use super::{Fut, Route};
use crate::core::router_steps::with_default_content_type;
use crate::core::{auth, consigna, gates, platform_access, raas_debt, secrets_data, Ctx, Reply, Step};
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
    let mut tls = consigna::Tls::Refused;
    if valid && get_or_head {
        tls = consigna::tls_check(&ctx.env.app_dir, auth::now());
        if tls == consigna::Tls::Php {
            return Step::Php;
        }
        // raasDebtNoDownload(), asked on a copy before the bootstrap counts the request.
        let mut probe = platform_access::probe_copy(ctx);
        if let Step::Php = raas_debt::no_download(&mut probe, None) {
            return Step::Php;
        }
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
    if !get_or_head {
        r.status = 405;
        r.header("Allow", "GET, HEAD");
        return Step::Go(r);
    }
    ctx.out = r;
    step!(raas_debt::no_download(ctx, None));
    let mut r = std::mem::take(&mut ctx.out);
    let unavailable = |mut r: Reply, text: &str| {
        r.status = 503;
        r.header("Content-Type", "text/plain; charset=utf-8");
        r.body = text.as_bytes().to_vec();
        r
    };
    let cert = match tls {
        consigna::Tls::Pinned(cert) => cert,
        _ => return Step::Go(unavailable(r, "La consigna no está disponible ahora.\n")),
    };
    let Some(base) = consigna::base() else { return Step::Go(unavailable(r, "La consigna no está disponible ahora.\n")) };
    match consigna::fetch(&base, cert, code, ctx.method.as_str() == "HEAD").await {
        consigna::Fetch::Unreachable => Step::Go(unavailable(r, "La consigna no está disponible ahora. Intenta de nuevo en un momento.\n")),
        consigna::Fetch::NotFound => {
            r.status = 404;
            r.header("Content-Type", "text/html; charset=utf-8");
            r.header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'");
            r.body = consigna::NOT_FOUND_PAGE.as_bytes().to_vec();
            Step::Go(r)
        }
        consigna::Fetch::File { content_type, disposition, length, body } => {
            r.header("Content-Type", content_type);
            r.header("Content-Disposition", disposition);
            if let Some(l) = length {
                r.header("Content-Length", l);
            }
            r.header("Content-Security-Policy", "default-src 'none'; sandbox");
            r.body = body;
            Step::Go(r)
        }
    }
}
