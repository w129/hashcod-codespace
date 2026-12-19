//! `/api/file/get/*` (api.php): a file of the platform's global index (`data_storage/global_database_index.json`,
//! `SuperGlobalDatabase::getAllFiles`), by the last segment of the path, sent inline with its own `Content-Length`
//! (so PHP does not compress it); a missing one answers `404 {"error":"Archivo no encontrado…"}` (through
//! `ob_gzhandler`, with PHP's default `text/html` type). Runs after `core::api_php::preamble`.
//!
//! PHP answers: Supabase configured (`getAllFiles` re-reads the index from Storage, and a missing file is downloaded
//! from there), the circuit breaker in a store only PHP reads, an index that is not a list of entries, and an entry
//! whose header values PHP and this server would send differently (not strings, control or non-ASCII characters, a
//! relative or directory `storage_path`).

use std::path::Path;

use serde_json::{json, Value};

use super::{Fut, Route};
use crate::core::api_php::{self, Output};
use crate::core::php_text::basename;
use crate::core::{gates, phpjson, security, supabase_cfg, Ctx, Reply, Step};
use crate::{step, State};

pub fn route_for(path: &str) -> Option<Route> {
    path.starts_with("/api/file/get/").then_some(Route { handler: handle, max_body: 1 << 20 })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx))
}

/// What the request will be answered with, decided before anything is counted.
enum Plan {
    Missing,
    Send { mime: String, filename: String, path: String },
}

fn header_safe(v: &str) -> bool {
    v.bytes().all(|b| (0x20..0x7f).contains(&b))
}

fn plan(ctx: &Ctx) -> Result<Plan, ()> {
    let file_id = String::from_utf8_lossy(basename(ctx.path.as_bytes())).into_owned();
    let index = ctx.env.app_dir.join("data_storage/global_database_index.json");
    let files: Vec<Value> = if index.exists() {
        let raw = std::fs::read(&index).map_err(|_| ())?;
        match phpjson::decode(&raw).map_err(|_| ())? {
            None => Vec::new(),
            Some(Value::Object(m)) => m.into_iter().map(|(_, v)| v).collect(),
            Some(Value::Array(a)) => a,
            Some(_) => return Err(()),
        }
    } else {
        Vec::new()
    };
    if files.iter().any(|f| !f.is_object()) {
        return Err(());
    }
    let Some(target) = files.iter().find(|f| f.get("id").and_then(Value::as_str) == Some(file_id.as_str())) else { return Ok(Plan::Missing) };
    let text = |k: &str| target.get(k).and_then(Value::as_str).map(str::to_string);
    let storage = text("storage_path").ok_or(())?;
    if !storage.starts_with('/') || storage.contains('\0') {
        return Err(());
    }
    if !Path::new(&storage).exists() {
        return Ok(Plan::Missing);
    }
    let (Some(mime), Some(filename)) = (text("mime_type"), text("filename")) else { return Err(()) };
    if Path::new(&storage).is_dir() || !header_safe(&mime) || !header_safe(&filename) {
        return Err(());
    }
    Ok(Plan::Send { mime, filename, path: storage })
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if api_php::needs_php(ctx) {
        return Step::Php;
    }
    if step!(supabase_cfg::configured(&ctx.env)) || security::shared_state_configured() || gates::l8_cache_file_get(ctx, "sb_circuit_breaker").is_some() {
        return Step::Php;
    }
    let Ok(plan) = plan(ctx) else { return Step::Php };
    step!(api_php::preamble(state, ctx).await);
    let reply = match plan {
        Plan::Missing => {
            let mut r = std::mem::take(&mut ctx.out);
            r.status = 404;
            r.body = phpjson::encode(&json!({"error": "Archivo no encontrado en el servidor ni en Supabase Storage"}), phpjson::DEFAULT);
            r
        }
        Plan::Send { mime, filename, path } => {
            let body = std::fs::read(&path).unwrap_or_default();
            let mut r = std::mem::take(&mut ctx.out);
            r.header("Content-Type", api_php::php_content_type(&mime));
            r.header("Content-Disposition", format!("inline; filename=\"{filename}\""));
            r.header("Content-Length", body.len().to_string());
            r.body = body;
            r
        }
    };
    Step::Go(api_php::finish(ctx, reply, Output::Buffered))
}
