//! `/api/agents`, `/api/agents/get` (and every `/api/agents/…` path, which api.php answers with the list): the Agency
//! Agents catalogue of api.php (`agencyGetAgentsList`), read from `toolkit/agency-agents/engineering/*.md`.
//!
//! Any method. `/api/agents/get?file=NAME` answers that file's content; a missing file answers
//! `{"ok":false,"error":"Agent file not found"}` with status 200 (api.php passes 404 as `json_encode`'s flags, which
//! only pretty-prints it). Otherwise the list, filtered by `q`, `query` or `search` (the first one present). As in
//! PHP, a response that would hold invalid UTF-8 (a preview cut in the middle of a character at 240 bytes) is empty:
//! `json_encode` fails and `echo false` prints nothing.
//!
//! Runs after `core::api_php::preamble`, then through `ob_gzhandler` (`api_php::finish`). PHP answers when the query
//! uses array syntax (see `api_php::query_bytes`).

use std::os::unix::ffi::OsStrExt;
use std::path::Path;

use serde_json::{json, Map, Value};

use super::{Fut, Route};
use crate::core::api_php::{self, Output};
use crate::core::php_text::{basename, labelled_line, markdown_heading, str_replace, strip_tags, trim, ucwords};
use crate::core::{phpjson, Ctx, Reply, Step};
use crate::{step, State};

pub fn route_for(path: &str) -> Option<Route> {
    (path == "/api/agents" || path.starts_with("/api/agents/")).then_some(Route { handler: handle, max_body: 1 << 20 })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx))
}

/// PHP `empty()` of a `$_GET` string.
fn empty(v: Option<&Vec<u8>>) -> bool {
    v.map_or(true, |v| v.is_empty() || v == b"0")
}

fn text(bytes: Vec<u8>) -> Option<Value> {
    String::from_utf8(bytes).ok().map(Value::String)
}

/// The fields of one entry as PHP computes them (bytes): id, name, role, preview.
fn fields(dir: &Path, f: &[u8]) -> [Vec<u8>; 4] {
    let id = f[..f.len() - 3].to_vec();
    let mut name = ucwords(&str_replace(&str_replace(&id, b"engineering-", b""), b"-", b" "));
    let full = dir.join(std::ffi::OsStr::from_bytes(f));
    let mut role: Vec<u8> = b"Specialized Autonomous AI Engineer".to_vec();
    let mut preview: Vec<u8> = Vec::new();
    if full.is_file() {
        let content = std::fs::read(&full).unwrap_or_default();
        if let Some(m) = markdown_heading(&content) {
            name = trim(m).to_vec();
        }
        let alternatives: &[&[u8]] = &[b"Role", b"Rol", b"Description", "Propósito".as_bytes()];
        if let Some(m) = labelled_line(&content, alternatives) {
            role = trim(m).to_vec();
        }
        let stripped = strip_tags(&content);
        let t = trim(&stripped);
        preview = t[..t.len().min(240)].to_vec();
    }
    [id, name, role, preview]
}

/// `agencyGetAgentsList($query)`, or `None` when `json_encode` would fail on it.
fn list(app: &Path, query: &[u8]) -> Option<Value> {
    let dir = app.join("toolkit/agency-agents/engineering");
    if !dir.is_dir() {
        return Some(json!({"ok": true, "total": 0, "agents": []}));
    }
    let mut files: Vec<Vec<u8>> = std::fs::read_dir(&dir).map(|r| r.flatten().map(|e| e.file_name().as_bytes().to_vec()).collect()).unwrap_or_default();
    files.sort();
    let query = trim(query).to_ascii_lowercase();
    let mut agents = Vec::new();
    for f in files {
        if f.len() < 3 || !f.ends_with(b".md") {
            continue;
        }
        let [id, name, role, preview] = fields(&dir, &f);
        if !query.is_empty() {
            let hay = [id.clone(), name.clone(), role.clone(), preview.clone()].join(&b' ').to_ascii_lowercase();
            if !contains(&hay, &query) {
                continue;
            }
        }
        let mut entry = Map::new();
        entry.insert("id".into(), text(id)?);
        entry.insert("name".into(), text(name)?);
        entry.insert("role".into(), text(role)?);
        entry.insert("file".into(), text(f)?);
        entry.insert("preview".into(), text(preview)?);
        entry.insert("category".into(), json!("Engineering"));
        agents.push(Value::Object(entry));
    }
    Some(json!({"ok": true, "total": agents.len(), "agents": agents}))
}

fn contains(hay: &[u8], needle: &[u8]) -> bool {
    needle.is_empty() || hay.windows(needle.len()).any(|w| w == needle)
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if api_php::needs_php(ctx) {
        return Step::Php;
    }
    let Some(get) = api_php::query_bytes(&ctx.query) else { return Step::Php };
    step!(api_php::preamble(state, ctx).await);
    let app = ctx.env.app_dir.clone();
    let body = if ctx.path == "/api/agents/get" && !empty(get.get("file")) {
        let file = basename(get.get("file").map(Vec::as_slice).unwrap_or_default()).to_vec();
        let full = app.join("toolkit/agency-agents/engineering/").join(std::ffi::OsStr::from_bytes(&file));
        let is_file = !file.is_empty() && !file.contains(&0) && full.is_file();
        if is_file {
            let content = std::fs::read(&full).unwrap_or_default();
            match (String::from_utf8(file), String::from_utf8(content)) {
                (Ok(f), Ok(c)) => api_php::encode_pretty(&json!({"ok": true, "file": f, "content": c}), phpjson::UNICODE),
                _ => Vec::new(),
            }
        } else {
            api_php::encode_pretty(&json!({"ok": false, "error": "Agent file not found"}), phpjson::UNICODE)
        }
    } else {
        let q = ["q", "query", "search"].iter().find_map(|k| get.get(*k)).cloned().unwrap_or_default();
        list(&app, &q).map(|v| api_php::encode_pretty(&v, phpjson::UNICODE)).unwrap_or_default()
    };
    let reply = api_php::json_reply(ctx, 200, body);
    Step::Go(api_php::finish(ctx, reply, Output::Buffered))
}
