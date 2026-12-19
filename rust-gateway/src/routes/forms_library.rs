//! `/api/forms-library/{ID}` (forms-library.php, reached through api.php): the bundled PSOT fillable PDFs from
//! `assets/forms/`, inline or (`?download=1`) as an attachment, which RaaS debt blocks (`raasDebtNoDownload`).
//!
//! Errors (405 for any method but GET, 404 for an unknown code) go out through `ob_gzhandler`; the PDF itself is sent
//! after the route empties the output buffers, so it is never compressed and has no `Vary` (`api_php::Output::Raw`).
//! Runs after `core::api_php::preamble`. PHP answers when the query uses array syntax and where the RaaS debt check is
//! PHP's (`raas_debt::no_download` says so on a copy of the request, before anything is counted).

use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};

use serde_json::json;

use super::{Fut, Route};
use crate::core::api_php::{self, Output};
use crate::core::{platform_access, raas_debt, Ctx, Reply, Step};
use crate::{step, State};

pub fn route_for(path: &str) -> Option<Route> {
    path.starts_with("/api/forms-library/").then_some(Route { handler: handle, max_body: 1 << 20 })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx))
}

/// `formsLibraryFind($id)`: `^[A-HU]\d{2,3}$`, then exactly one `assets/forms/<ID>_*.pdf` that is a file.
fn find(app: &Path, id: &str) -> Option<PathBuf> {
    let b = id.as_bytes();
    let valid = (3..=4).contains(&b.len()) && matches!(b[0], b'A'..=b'H' | b'U') && b[1..].iter().all(u8::is_ascii_digit);
    if !valid {
        return None;
    }
    let dir = app.join("assets/forms");
    let prefix = format!("{id}_");
    let matches: Vec<PathBuf> = std::fs::read_dir(&dir)
        .map(|rd| {
            rd.flatten()
                .filter(|e| {
                    let n = e.file_name();
                    let n = n.as_bytes();
                    n.starts_with(prefix.as_bytes()) && n.ends_with(b".pdf") && n.len() >= prefix.len() + 4
                })
                .map(|e| e.path())
                .collect()
        })
        .unwrap_or_default();
    (matches.len() == 1 && matches[0].is_file()).then(|| matches[0].clone())
}

/// `formsLibraryError($code, $message)`.
fn error(ctx: &mut Ctx, status: u16, message: &str) -> Reply {
    let mut reply = std::mem::take(&mut ctx.out);
    reply.status = status;
    reply.header("Content-Type", "application/json; charset=utf-8");
    reply.header("Cache-Control", "no-store");
    reply.body = crate::seal::php_json_unicode(&json!({"ok": false, "error": message}));
    reply
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if api_php::needs_php(ctx) {
        return Step::Php;
    }
    let Some(get) = api_php::query_bytes(&ctx.query) else { return Step::Php };
    let get_method = ctx.method.as_str() == "GET";
    let id = ctx.path["/api/forms-library/".len()..].to_string();
    let found = if get_method { find(&ctx.env.app_dir, &id) } else { None };
    if found.as_ref().is_some_and(|p| p.file_name().is_some_and(|n| std::str::from_utf8(n.as_bytes()).is_err())) {
        return Step::Php;
    }
    let attachment = get.get("download").is_some_and(|v| v == b"1");
    if found.is_some() && attachment {
        let mut probe = platform_access::probe_copy(ctx);
        if matches!(raas_debt::no_download(&mut probe, None), Step::Php) {
            return Step::Php;
        }
    }
    step!(api_php::preamble(state, ctx).await);
    if !get_method {
        let reply = error(ctx, 405, "Método no permitido");
        return Step::Go(api_php::finish(ctx, reply, Output::Buffered));
    }
    let Some(path) = found else {
        let reply = error(ctx, 404, "Formulario no encontrado");
        return Step::Go(api_php::finish(ctx, reply, Output::Buffered));
    };
    if attachment {
        if let Step::Halt(reply) = raas_debt::no_download(ctx, None) {
            return Step::Go(api_php::finish(ctx, reply, Output::Buffered));
        }
    }
    let body = std::fs::read(&path).unwrap_or_default();
    let name = String::from_utf8_lossy(path.file_name().map(|n| n.as_bytes()).unwrap_or_default()).into_owned();
    let mut reply = std::mem::take(&mut ctx.out);
    reply.status = 200;
    reply.header("Content-Type", "application/pdf");
    reply.header("Content-Length", body.len().to_string());
    reply.header("Content-Disposition", format!("{}; filename=\"{name}\"", if attachment { "attachment" } else { "inline" }));
    reply.header("Cache-Control", "private, max-age=3600");
    reply.header("X-Content-Type-Options", "nosniff");
    reply.body = body;
    Step::Go(api_php::finish(ctx, reply, Output::Raw))
}
