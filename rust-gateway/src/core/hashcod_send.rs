//! Hashcod Send's packages (hashcod-send-lib.php): codes, the meta record, chunk storage, notes, deletion and the reads
//! of stored parts, on the same files (`data_storage/hashcod-send/`) and Storage objects (`hashcod-send/<hash>/<index>/
//! <part>`) PHP uses, so packages started by either side are finished and read by the other.
//!
//! The meta record lives in the shared Redis state when it is configured (the route hands those requests to PHP), else
//! in `<sha256("meta:"+code)>.json`, written as PHP's `json_encode(…, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)`.

use std::io::Write;
use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};

use super::gates::sha256_hex;
use super::phpjson;
use super::router_steps::php_intval;
use super::supabase_rest::{Body, Opts, Supabase};

pub const TTL: i64 = 86400;
pub const CHUNK: i64 = 8 * 1_048_576;
pub const MAX_NOTE: usize = 4000;
pub const CODE_VIEW_MAX: i64 = 5 * 1_048_576;
pub const ALPHABET: &str = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
pub const CODE_LEN: usize = 6;

pub const INLINE_TYPES: [&str; 19] = [
    "image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "application/pdf", "audio/mpeg", "audio/ogg", "audio/wav", "audio/webm",
    "audio/mp4", "audio/x-wav", "audio/flac", "audio/x-flac", "video/mp4", "video/webm", "video/ogg", "video/quicktime", "text/plain",
];

const CODE_EXTENSIONS: &[&str] = &[
    "json", "jsonc", "json5", "geojson", "ndjson", "js", "mjs", "cjs", "jsx", "ts", "tsx", "mts", "cts", "vue", "svelte", "py", "pyi", "rb", "go", "rs",
    "java", "kt", "kts", "swift", "c", "h", "cc", "cpp", "cxx", "hpp", "cs", "fs", "php", "pl", "lua", "r", "dart", "scala", "groovy", "gradle", "ex",
    "exs", "erl", "hs", "clj", "zig", "nim", "sol", "sh", "bash", "zsh", "fish", "ps1", "bat", "cmd", "sql", "graphql", "gql", "proto", "yaml", "yml",
    "toml", "ini", "cfg", "conf", "env", "properties", "xml", "html", "htm", "svg", "css", "scss", "sass", "less", "md", "mdx", "markdown", "txt", "csv",
    "tsv", "log", "diff", "patch", "tex",
];
const CODE_NAMES: &[&str] = &["dockerfile", "makefile", "gemfile", "procfile", "rakefile", "jenkinsfile", ".gitignore", ".env", ".editorconfig", "license", "readme"];

/// `hsendNormalizeCode($raw)`.
pub fn normalize_code(raw: &str) -> String {
    let code: String = raw.bytes().filter(u8::is_ascii_alphanumeric).map(|b| (b as char).to_ascii_uppercase()).collect();
    if code.len() != CODE_LEN || !code.chars().all(|c| ALPHABET.contains(c)) {
        return String::new();
    }
    code
}

/// `hsendFormatCode($code)`.
pub fn format_code(code: &str) -> String {
    format!("{}-{}", &code[..3.min(code.len())], &code[3.min(code.len())..])
}

/// `hsendLocalDir()` (created 0700 when missing).
pub fn local_dir(app: &Path) -> PathBuf {
    let dir = app.join("data_storage/hashcod-send");
    super::state_files::mkdir_0700(&dir);
    dir
}

pub fn meta_file(app: &Path, code: &str) -> PathBuf {
    local_dir(app).join(format!("{}.json", sha256_hex(format!("meta:{code}").as_bytes())))
}

fn blob_hash(code: &str) -> String {
    sha256_hex(format!("blob:{code}").as_bytes())
}

pub fn blob_file(app: &Path, code: &str, index: i64) -> PathBuf {
    local_dir(app).join(format!("{}-{index}.bin", blob_hash(code)))
}

pub fn part_file(app: &Path, code: &str, index: i64, part: i64) -> PathBuf {
    local_dir(app).join(format!("{}-{index}-{part}.part", blob_hash(code)))
}

pub fn object_path(code: &str, index: i64) -> String {
    format!("hashcod-send/{}/{index}", blob_hash(code))
}

pub fn part_object(code: &str, index: i64, part: i64) -> String {
    format!("{}/{part}", object_path(code, index))
}

fn now() -> i64 {
    super::auth::now()
}

/// `$meta[$key]` as `(int)`.
pub fn int(meta: &Value, key: &str) -> i64 {
    meta.get(key).map(php_intval).unwrap_or(0)
}

/// `hsendChunkOf($meta)`.
pub fn chunk_of(meta: &Value) -> i64 {
    match meta.get("chunkSize") {
        None | Some(Value::Null) => CHUNK,
        Some(v) => php_intval(v).max(1),
    }
}

/// `hsendPartCount($size, $chunk)`: `(int)ceil($size / $chunk)`.
pub fn part_count(size: i64, chunk: i64) -> i64 {
    if size <= 0 {
        return 0;
    }
    (size as f64 / chunk as f64).ceil() as i64
}

pub fn is_cloud(meta: &Value) -> bool {
    meta.get("storage").and_then(Value::as_str).unwrap_or("local") == "cloud"
}

pub fn files(meta: &Value) -> &[Value] {
    meta.get("files").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

/// Whether a meta record has the shape PHP writes (so every read of it here is PHP's): an object with a list of file
/// objects whose index, size and received are integers and name and type strings.
pub fn well_formed(meta: &Value) -> bool {
    let Some(m) = meta.as_object() else { return false };
    let ints = |v: Option<&Value>| v.is_some_and(Value::is_i64);
    if !ints(m.get("expiresAt")) || !ints(m.get("createdAt")) || !m.get("status").is_some_and(Value::is_string) {
        return false;
    }
    for k in ["chunkSize", "downloads", "noteRevision", "noteUpdatedAt", "v", "totalBytes"] {
        if m.get(k).is_some_and(|v| !v.is_i64()) {
            return false;
        }
    }
    if m.get("note").is_some_and(|v| !v.is_string()) || m.get("storage").is_some_and(|v| !v.is_string()) || m.get("ownerHash").is_some_and(|v| !v.is_string()) {
        return false;
    }
    let Some(list) = m.get("files").and_then(Value::as_array) else { return false };
    list.iter().enumerate().all(|(i, f)| {
        f.as_object().is_some_and(|f| {
            f.get("index").and_then(Value::as_i64) == Some(i as i64)
                && ints(f.get("size"))
                && f.get("received").is_none_or(Value::is_i64)
                && f.get("uploaded").is_some_and(Value::is_boolean)
                && f.get("name").is_some_and(Value::is_string)
                && f.get("type").is_some_and(Value::is_string)
                && f.get("path").is_none_or(Value::is_string)
        })
    })
}

/// What `hsendMetaRead` finds before the expiry check: `Ok(None)` for no package, `Err(())` for a record whose shape
/// is not PHP's (the route hands the request to PHP).
pub fn meta_peek(app: &Path, code: &str) -> Result<Option<Value>, ()> {
    if code.is_empty() {
        return Ok(None);
    }
    let Ok(raw) = std::fs::read(meta_file(app, code)) else { return Ok(None) };
    match phpjson::decode(&raw) {
        Ok(Some(v)) if v.is_object() || v.is_array() => {
            if well_formed(&v) {
                Ok(Some(v))
            } else {
                Err(())
            }
        }
        Ok(_) => Ok(None),
        Err(_) => Err(()),
    }
}

/// `hsendMetaWrite($code, $meta)` (local file, `LOCK_EX`).
pub fn meta_write(app: &Path, code: &str, meta: &Value) -> bool {
    let json = phpjson::encode(meta, phpjson::UNICODE_SLASHES);
    let path = meta_file(app, code);
    let Ok(mut f) = std::fs::OpenOptions::new().write(true).create(true).truncate(false).open(&path) else { return false };
    if f.lock().is_err() {
        return false;
    }
    let ok = f.set_len(0).is_ok() && f.write_all(&json).is_ok();
    let _ = f.unlock();
    ok
}

/// `hsendOwnerValid($meta, $ownerToken)`.
pub fn owner_valid(meta: &Value, owner_token: &str) -> bool {
    !owner_token.is_empty() && meta.get("ownerHash").map(super::gates::php_str).unwrap_or_default() == sha256_hex(owner_token.as_bytes())
}

/// `hsendDelete($code, $meta)`.
pub async fn delete(app: &Path, sb: &mut Option<Supabase>, code: &str, meta: Option<&Value>) {
    let empty = Value::Null;
    let meta = meta.unwrap_or(&empty);
    let list = files(meta);
    let chunk = chunk_of(meta);
    if meta.is_object() && is_cloud(meta) {
        let mut prefixes = Vec::new();
        for f in list {
            let index = int(f, "index");
            prefixes.push(json!(object_path(code, index)));
            for p in 0..part_count(int(f, "size"), chunk) {
                prefixes.push(json!(part_object(code, index, p)));
            }
        }
        if let Some(sb) = sb.as_mut() {
            for batch in prefixes.chunks(900) {
                let mut opts = Opts::new("DELETE");
                opts.content_type = Some("application/json".into());
                opts.body = Some(Body::Json(json!({"prefixes": batch})));
                opts.timeout = 60;
                let path = format!("storage/v1/object/{}", super::supabase_rest::rawurlencode(sb.bucket()));
                sb.request(&path, opts).await;
            }
        }
    }
    for f in list {
        let index = int(f, "index");
        let _ = std::fs::remove_file(blob_file(app, code, index));
        for p in 0..part_count(int(f, "size"), chunk) {
            let _ = std::fs::remove_file(part_file(app, code, index, p));
        }
    }
    let _ = std::fs::remove_file(meta_file(app, code));
}

/// `hsendSweepLocal()`.
pub fn sweep_local(app: &Path) {
    let dir = local_dir(app);
    let Ok(entries) = std::fs::read_dir(&dir) else { return };
    let t = now();
    for e in entries.flatten() {
        let p = e.path();
        let name = e.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue; // glob('*') skips dot files
        }
        if name.ends_with(".json") {
            let meta = std::fs::read(&p).ok().and_then(|r| phpjson::decode(&r).ok().flatten());
            let expired = match &meta {
                Some(m) if m.is_object() || m.is_array() => m.get("expiresAt").map(php_intval).unwrap_or(0) <= t,
                _ => true,
            };
            if expired {
                let _ = std::fs::remove_file(&p);
            }
        } else if name.ends_with(".bin") || name.ends_with(".part") {
            let mtime = e.metadata().ok().and_then(|m| m.modified().ok()).and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_secs() as i64);
            if mtime < t - TTL - 3600 {
                let _ = std::fs::remove_file(&p);
            }
        }
    }
}

/// The checks of `hsendStoreChunk` before anything is stored: `Ok(part)`, or PHP's error answer.
pub fn chunk_check(meta: &Value, index: i64, offset: i64, length: i64) -> Result<i64, Value> {
    let Some(slot) = usize::try_from(index).ok().and_then(|i| files(meta).get(i)) else {
        return Err(json!({"ok": false, "error": "Archivo no declarado en el paquete."}));
    };
    if meta.get("status").and_then(Value::as_str) != Some("uploading") {
        return Err(json!({"ok": false, "error": "El paquete ya está cerrado."}));
    }
    let size = int(slot, "size");
    let chunk = chunk_of(meta);
    let received = int(slot, "received");
    if offset < 0 || offset % chunk != 0 || offset >= size.max(1) {
        return Err(json!({"ok": false, "error": "Posición de subida inválida.", "received": received}));
    }
    if offset > received {
        return Err(json!({"ok": false, "error": format!("Falta un trozo anterior; reanuda desde {received}."), "received": received, "code": "offset_mismatch"}));
    }
    let expected = chunk.min(size - offset);
    if length != expected {
        return Err(json!({"ok": false, "error": "El trozo no tiene el tamaño esperado.", "received": received}));
    }
    Ok(offset / chunk)
}

/// The rest of `hsendStoreChunk` for a part other than the first (the first one sniffs the type, PHP's finfo): stores
/// the bytes and updates the meta. `Ok((meta, received))` or PHP's error answer.
pub async fn store_chunk(app: &Path, sb: &mut Option<Supabase>, code: &str, mut meta: Value, index: i64, offset: i64, part: i64, data: Vec<u8>) -> Result<(Value, i64), Value> {
    let i = index as usize;
    let slot = files(&meta)[i].clone();
    let mut received = int(&slot, "received");
    let length = data.len() as i64;
    if is_cloud(&meta) {
        let ok = match sb.as_mut() {
            Some(sb) => sb.storage_upload(&part_object(code, index, part), data, "application/octet-stream").await.0,
            None => false,
        };
        if !ok {
            return Err(json!({"ok": false, "error": "El almacenamiento rechazó el trozo. Se reintentará.", "received": received}));
        }
    } else if std::fs::write(part_file(app, code, index, part), &data).is_err() {
        return Err(json!({"ok": false, "error": "No se pudo guardar el trozo.", "received": received}));
    }
    received = received.max(offset + length);
    let size = int(&slot, "size");
    if let Some(f) = meta.get_mut("files").and_then(|f| f.get_mut(i)).and_then(Value::as_object_mut) {
        f.insert("received".into(), json!(received));
        f.insert("uploaded".into(), json!(received >= size));
    }
    if !meta_write(app, code, &meta) {
        return Err(json!({"ok": false, "error": "No se pudo actualizar el paquete.", "received": received}));
    }
    Ok((meta, received))
}

/// `hsendFinish($code, $meta)`.
pub fn finish(app: &Path, code: &str, mut meta: Value) -> Result<Value, Value> {
    for f in files(&meta) {
        if super::router_steps::php_empty(f.get("uploaded")) {
            return Err(json!({"ok": false, "error": format!("Falta subir «{}».", super::gates::php_str(f.get("name").unwrap_or(&Value::Null)))}));
        }
    }
    if let Some(m) = meta.as_object_mut() {
        m.insert("status".into(), json!("ready"));
        m.insert("readyAt".into(), json!(now()));
    }
    if !meta_write(app, code, &meta) {
        return Err(json!({"ok": false, "error": "No se pudo cerrar el paquete."}));
    }
    Ok(meta)
}

/// `mb_strlen($s)`.
fn mb_len(s: &str) -> usize {
    s.chars().count()
}

/// `mb_substr($s, 0, $n)`.
fn mb_prefix(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

/// `hsendCleanNote($note)` for valid UTF-8 text.
pub fn clean_note(note: &str) -> String {
    let note = note.replace("\r\n", "\n").replace('\r', "\n");
    let note: String = note.chars().filter(|&c| !(matches!(c as u32, 0x00..=0x08 | 0x0B..=0x1F | 0x7F))).collect();
    // preg_replace("/\n{4,}/", "\n\n\n")
    let mut out = String::with_capacity(note.len());
    let mut run = 0;
    for c in note.chars() {
        if c == '\n' {
            run += 1;
            if run <= 3 {
                out.push(c);
            }
        } else {
            run = 0;
            out.push(c);
        }
    }
    mb_prefix(super::env::php_trim(&out), MAX_NOTE)
}

fn note_revision(meta: &Value) -> i64 {
    match meta.get("noteRevision") {
        Some(v) if !v.is_null() => php_intval(v),
        _ => {
            if meta.get("note").map(super::gates::php_str).unwrap_or_default().is_empty() {
                0
            } else {
                1
            }
        }
    }
}

/// `hsendSetNote($code, $meta, $note, $baseRevision)`.
pub fn set_note(app: &Path, code: &str, mut meta: Value, note: &str, base_revision: i64) -> Result<Value, Value> {
    let current = note_revision(&meta);
    if base_revision != current {
        return Err(json!({"ok": false, "code": "stale_note", "error": "La nota cambió en otra pestaña. Revisa la versión actual antes de guardar.",
            "note": meta.get("note").map(super::gates::php_str).unwrap_or_default(), "noteRevision": current}));
    }
    if mb_len(note) > MAX_NOTE + 200 {
        return Err(json!({"ok": false, "error": format!("La nota supera {MAX_NOTE} caracteres.")}));
    }
    if let Some(m) = meta.as_object_mut() {
        m.insert("note".into(), json!(clean_note(note)));
        m.insert("noteRevision".into(), json!(current + 1));
        m.insert("noteUpdatedAt".into(), json!(now()));
    }
    if !meta_write(app, code, &meta) {
        return Err(json!({"ok": false, "error": "No se pudo guardar la nota."}));
    }
    Ok(meta)
}

/// `pathinfo($name, PATHINFO_EXTENSION)` of a lower-cased name.
fn extension(name: &str) -> &str {
    let base = name.rsplit('/').next().unwrap_or(name);
    match base.rfind('.') {
        Some(i) => &base[i + 1..],
        None => "",
    }
}

/// `hsendViewer($file)`.
pub fn viewer(file: &Value) -> Option<&'static str> {
    let ty = file.get("type").map(super::gates::php_str).unwrap_or_default();
    let name = file.get("name").map(super::gates::php_str).unwrap_or_default().to_ascii_lowercase();
    let ext = extension(&name);
    let size = int(file, "size");
    if ty == "application/pdf" || ext == "pdf" {
        return Some("pdf");
    }
    if INLINE_TYPES.contains(&ty.as_str()) {
        for kind in ["image", "video", "audio"] {
            if ty.starts_with(&format!("{kind}/")) {
                return Some(kind);
            }
        }
    }
    if size <= CODE_VIEW_MAX && (CODE_EXTENSIONS.contains(&ext) || CODE_NAMES.contains(&name.as_str())) {
        return Some("code");
    }
    if ty == "text/plain" && size <= CODE_VIEW_MAX {
        return Some("code");
    }
    None
}

/// `hsendPublicView($code, $meta)`.
pub fn public_view(code: &str, meta: &Value) -> Value {
    let note = meta.get("note").map(super::gates::php_str).unwrap_or_default();
    let created = meta.get("createdAt").cloned().unwrap_or(Value::Null);
    let note_updated = match meta.get("noteUpdatedAt") {
        Some(v) if !v.is_null() => json!(php_intval(v)),
        _ => {
            if note.is_empty() {
                json!(0)
            } else {
                json!(php_intval(&created))
            }
        }
    };
    let list: Vec<Value> = files(meta)
        .iter()
        .map(|f| {
            let ty = f.get("type").cloned().unwrap_or(Value::Null);
            let uploaded = f.get("uploaded").and_then(Value::as_bool).unwrap_or(false);
            let received = match f.get("received") {
                Some(v) if !v.is_null() => php_intval(v),
                _ => {
                    if uploaded {
                        int(f, "size")
                    } else {
                        0
                    }
                }
            };
            let mut o = Map::new();
            o.insert("index".into(), f.get("index").cloned().unwrap_or(Value::Null));
            o.insert("name".into(), f.get("name").cloned().unwrap_or(Value::Null));
            o.insert("path".into(), json!(f.get("path").map(super::gates::php_str).unwrap_or_default()));
            o.insert("size".into(), f.get("size").cloned().unwrap_or(Value::Null));
            o.insert("type".into(), ty.clone());
            o.insert("uploaded".into(), json!(uploaded));
            o.insert("received".into(), json!(received));
            o.insert("previewable".into(), json!(INLINE_TYPES.contains(&ty.as_str().unwrap_or(""))));
            o.insert("viewer".into(), viewer(f).map_or(Value::Null, |v| json!(v)));
            Value::Object(o)
        })
        .collect();
    let mut o = Map::new();
    o.insert("code".into(), json!(format_code(code)));
    o.insert("status".into(), meta.get("status").cloned().unwrap_or(Value::Null));
    o.insert("createdAt".into(), created);
    o.insert("expiresAt".into(), meta.get("expiresAt").cloned().unwrap_or(Value::Null));
    o.insert("note".into(), json!(note));
    o.insert("noteRevision".into(), json!(note_revision(meta)));
    o.insert("noteUpdatedAt".into(), note_updated);
    o.insert("device".into(), meta.get("device").cloned().unwrap_or(Value::Null));
    o.insert("totalBytes".into(), meta.get("totalBytes").cloned().unwrap_or(Value::Null));
    o.insert("files".into(), Value::Array(list));
    Value::Object(o)
}

/// Where the bytes of one stored part (or of a whole pre-chunking file, v1) are.
#[derive(Debug, Clone)]
pub enum PartSource {
    Local(PathBuf),
    Cloud(String),
}

/// `hsendReadPart`'s source for part `part` of file `index`.
pub fn part_source(app: &Path, code: &str, meta: &Value, index: i64, part: i64) -> PartSource {
    let legacy = meta.get("v").map(php_intval).unwrap_or(1) < 2;
    if is_cloud(meta) {
        PartSource::Cloud(if legacy { object_path(code, index) } else { part_object(code, index, part) })
    } else {
        PartSource::Local(if legacy { blob_file(app, code, index) } else { part_file(app, code, index, part) })
    }
}

/// The pieces `hsendStream` emits for bytes `[start, end]`: each part's source and the byte range of it to send
/// (`None` = the part's whole length minus what lies past `end`, computed once its bytes are read).
pub fn stream_plan(app: &Path, code: &str, meta: &Value, index: i64, start: i64, end: i64) -> Vec<(PartSource, i64, i64, i64)> {
    let size = int(&files(meta)[index as usize], "size");
    if size == 0 || end < start {
        return Vec::new();
    }
    if meta.get("v").map(php_intval).unwrap_or(1) < 2 {
        return vec![(part_source(app, code, meta, index, 0), 0, start, end)];
    }
    let chunk = chunk_of(meta);
    (start / chunk..=end / chunk).map(|part| (part_source(app, code, meta, index, part), part * chunk, start, end)).collect()
}

/// What `hsendStream` emits of one part's bytes `data` (starting at byte `part_start` of the file).
pub fn emit_slice(data: &[u8], part_start: i64, start: i64, end: i64, legacy: bool) -> Vec<u8> {
    if legacy {
        // substr($data, $start, $end - $start + 1)
        let len = data.len() as i64;
        if start >= len {
            return Vec::new();
        }
        let to = (start + (end - start + 1)).min(len);
        return data[start as usize..to as usize].to_vec();
    }
    let from = start.max(part_start) - part_start;
    let to = end.min(part_start + data.len() as i64 - 1) - part_start;
    let len = to - from + 1;
    if from < 0 || len <= 0 || from as usize >= data.len() {
        return Vec::new();
    }
    data[from as usize..(from + len) as usize].to_vec()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes() {
        assert_eq!(normalize_code("k7q-4mp"), "K7Q4MP");
        assert_eq!(normalize_code("K7Q 4M0"), ""); // 0 is not in the alphabet
        assert_eq!(normalize_code("K7Q4M"), "");
        assert_eq!(format_code("K7Q4MP"), "K7Q-4MP");
    }

    #[test]
    fn notes_are_cleaned_like_php() {
        assert_eq!(clean_note("  a\r\nb\rc\x01\x7f\n\n\n\n\nd \t"), "a\nb\nc\n\n\nd");
        assert_eq!(clean_note(&"é".repeat(5000)).chars().count(), MAX_NOTE);
    }

    #[test]
    fn viewers() {
        assert_eq!(viewer(&json!({"type": "application/octet-stream", "name": "a.PDF", "size": 1})), Some("pdf"));
        assert_eq!(viewer(&json!({"type": "image/png", "name": "x", "size": 1})), Some("image"));
        assert_eq!(viewer(&json!({"type": "image/svg+xml", "name": "x.svg", "size": 1})), Some("code"));
        assert_eq!(viewer(&json!({"type": "application/octet-stream", "name": "Dockerfile", "size": 1})), Some("code"));
        assert_eq!(viewer(&json!({"type": "application/octet-stream", "name": "big.json", "size": CODE_VIEW_MAX + 1})), None);
    }

    #[test]
    fn chunk_rules() {
        let meta = json!({"status": "uploading", "chunkSize": 4, "files": [{"index": 0, "size": 10, "received": 4, "uploaded": false, "name": "a", "type": "t"}]});
        assert_eq!(chunk_check(&meta, 0, 4, 4), Ok(1));
        assert_eq!(chunk_check(&meta, 0, 0, 4), Ok(0));
        assert!(chunk_check(&meta, 0, 8, 2).unwrap_err()["code"] == "offset_mismatch");
        assert!(chunk_check(&meta, 0, 4, 3).is_err());
        assert!(chunk_check(&meta, 1, 0, 4).is_err());
        assert!(chunk_check(&meta, 0, 2, 4).is_err());
        assert_eq!(emit_slice(b"abcd", 4, 5, 6, false), b"bc");
        assert_eq!(emit_slice(b"abcdef", 0, 2, 3, true), b"cd");
        assert_eq!(part_count(0, 4), 0);
        assert_eq!(part_count(9, 4), 3);
    }
}
