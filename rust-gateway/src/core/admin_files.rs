//! The administrator's access to the documents uploaded to Files (admin-files-lib.php) and the uploader's contact
//! details stored with each one (hashcod-uploader-contact-lib.php `hucForFile`): the list the edge function gives
//! every device, and one document read straight from Supabase Storage with the service key, without its file code.
//!
//! `Err(NeedsPhp)` / `Step::Php` where PHP reads a store Rust does not (the shared PostgreSQL or Redis state holding
//! the uploader details) or where its reading is not reproduced (a name whose extension PHP's `pathinfo` may read
//! differently, a float size).

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use hmac::{Hmac, Mac};
use serde_json::{json, Map, Value};
use sha2::Sha256;

use super::phpjson::{self, NeedsPhp};
use super::{Ctx, Step};

type R<T> = Result<T, NeedsPhp>;

pub const BUCKET: &str = "hashcod-shared-cloud";
pub const MAX_BYTES: usize = 52_428_800;
const TEXT_MAX: i64 = 5 * 1_048_576;
pub const INLINE: &[&str] = &[
    "image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "application/pdf", "audio/mpeg", "audio/ogg", "audio/wav", "audio/webm", "audio/mp4",
    "video/mp4", "video/webm", "video/ogg",
];
const CODE_EXT: &[&str] = &[
    "json", "js", "mjs", "cjs", "jsx", "ts", "tsx", "py", "rb", "go", "rs", "java", "kt", "swift", "c", "h", "cpp", "hpp", "cs", "php", "sh", "sql", "yaml",
    "yml", "toml", "ini", "env", "xml", "html", "htm", "svg", "css", "scss", "md", "txt", "csv", "log", "graphql",
];

/// `pathinfo($name, PATHINFO_EXTENSION)` for names without directory separators (others: `Err`).
fn extension(name: &str) -> R<String> {
    if name.contains('/') || name.contains('\\') || name.contains('\0') {
        return Err(NeedsPhp);
    }
    Ok(match name.rfind('.') {
        Some(i) => name[i + 1..].to_string(),
        None => String::new(),
    })
}

/// `adminFilesViewer($file)`: pdf | image | video | audio | code | null.
fn viewer(f: &Value) -> R<Value> {
    let ty = phpjson::strval(phpjson::get(f, "type"))?.to_ascii_lowercase();
    let ext = extension(&phpjson::strval(phpjson::get(f, "name"))?)?.to_ascii_lowercase();
    if ty == "application/pdf" || ext == "pdf" {
        return Ok(json!("pdf"));
    }
    for kind in ["image", "video", "audio"] {
        if ty.starts_with(&format!("{kind}/")) && INLINE.contains(&ty.as_str()) {
            return Ok(json!(kind));
        }
    }
    let size = phpjson::intval(phpjson::get(f, "size"))?;
    if size <= TEXT_MAX && (CODE_EXT.contains(&ext.as_str()) || ty.starts_with("text/")) {
        return Ok(json!("code"));
    }
    Ok(Value::Null)
}

/// `hucForFile($fileId)`: `{name, email, phone, at}` or null.
fn uploader(ctx: &Ctx, key: &[u8; 32], file_id: &str) -> Step<Value> {
    if super::env::shared_kv_enabled() || super::security::shared_state_configured() {
        return Step::Php; // hucGet reads the shared store first
    }
    let dir = ctx.env.app_dir.join("data_storage/security/uploader-contacts/file");
    super::state_files::mkdir_0700(&dir);
    let path = dir.join(super::gates::sha256_hex(file_id.as_bytes()));
    let blob = match std::fs::read(&path) {
        Ok(b) if !b.is_empty() && path.is_file() => b,
        _ => return Step::Go(Value::Null),
    };
    // hucDecrypt(): 'v1.' . base64(iv ‖ tag ‖ ciphertext)
    let Some(b64) = blob.strip_prefix(b"v1.") else { return Step::Go(Value::Null) };
    let raw = match super::env::php_base64_decode_strict(b64) {
        Some(r) => r,
        None => return Step::Go(Value::Null),
    };
    if raw.len() < 29 {
        return Step::Go(Value::Null);
    }
    let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(key).expect("any key length");
    mac.update(b"hashcod-uploader-contact-v1");
    let aes = mac.finalize().into_bytes();
    let cipher = Aes256Gcm::new_from_slice(&aes).expect("32-byte key");
    let mut sealed = raw[28..].to_vec();
    sealed.extend_from_slice(&raw[12..28]);
    let Ok(plain) = cipher.decrypt(Nonce::from_slice(&raw[..12]), Payload { msg: &sealed, aad: b"" }) else { return Step::Go(Value::Null) };
    let c = match phpjson::decode(&plain) {
        Err(_) => return Step::Php,
        Ok(Some(v)) if phpjson::is_array(&v) => v,
        Ok(_) => return Step::Go(Value::Null),
    };
    if phpjson::count(&c) == 0 {
        return Step::Go(Value::Null); // `if (!$c) return null;`
    }
    let s = |k: &str| phpjson::strval(phpjson::get(&c, k));
    let (Ok(name), Ok(email), Ok(phone), Ok(at)) = (s("name"), s("email"), s("phone"), phpjson::intval(phpjson::get(&c, "at"))) else { return Step::Php };
    Step::Go(json!({"name": name, "email": email, "phone": phone, "at": at}))
}

/// `hcsCallSafe('files.list')`: the edge function's answer body, or `None` (no answer, a status outside 2xx).
async fn files_list_raw() -> Step<Option<Vec<u8>>> {
    let url = format!("{}?action={}", super::hcs::edge_url(), "files.list");
    let mut headers = vec![("Accept", "application/json".to_string()), ("X-Client-Route", "hashcod-admin-files".to_string())];
    let secret = super::hcs::gateway_secret();
    if !secret.is_empty() {
        headers.push(("X-Hashcod-Gateway", secret));
    }
    let f = crate::step!(super::admin_accounts::fetch("GET", &url, &headers, None, 8, 30, usize::MAX).await);
    Step::Go(f.body.filter(|_| (200..300).contains(&f.status)))
}

/// `adminFilesList()` without its `storageNote`/`canOpen` (the caller adds them): `Ok(files)` or `Err(())` for PHP's 503.
pub async fn list(ctx: &Ctx) -> Step<Result<Vec<Value>, ()>> {
    let Some(raw) = crate::step!(files_list_raw().await) else { return Step::Go(Err(())) };
    let data = match phpjson::decode(&raw) {
        Err(_) => return Step::Php,
        Ok(v) => v,
    };
    let Some(data) = data.filter(|d| phpjson::is_array(d) && !phpjson::empty(phpjson::get(d, "ok"))) else { return Step::Go(Err(())) };
    let key = crate::step!(super::file_code::secret(&ctx.env));
    let mut files = Vec::new();
    let items = phpjson::get(&data, "files").filter(|f| phpjson::is_array(f)).map(phpjson::values).unwrap_or_default();
    for f in items {
        if !phpjson::is_array(f) {
            continue;
        }
        let Some(Value::String(id)) = phpjson::get(f, "id") else { continue };
        let or = |k: &str, d: &str| -> R<String> {
            match phpjson::get(f, k) {
                None => Ok(d.to_string()),
                v => phpjson::strval(v),
            }
        };
        let (Ok(name), Ok(ty), Ok(size), Ok(at), Ok(view)) = (or("name", "archivo"), or("type", "application/octet-stream"), phpjson::intval(phpjson::get(f, "size")), or("uploadedAt", ""), viewer(f)) else {
            return Step::Php;
        };
        let up = crate::step!(uploader(ctx, &key, id));
        let mut row = Map::new();
        row.insert("id".into(), json!(id));
        row.insert("name".into(), json!(name));
        row.insert("type".into(), json!(ty));
        row.insert("size".into(), json!(size));
        row.insert("uploadedAt".into(), json!(at));
        row.insert("viewer".into(), view);
        row.insert("uploader".into(), up);
        files.push(Value::Object(row));
    }
    Step::Go(Ok(files))
}

/// The object from Storage (`adminFilesServe`'s transfer): `Ok(bytes)`, or `Err(status)` for PHP's 502 (the status
/// curl reported, 0 without an answer).
pub async fn object(url: &str, key: &str, id: &str) -> Step<Result<Vec<u8>, u16>> {
    let target = format!("{url}/storage/v1/object/{}/files/{}", super::auth::raw_url_encode(BUCKET), super::auth::raw_url_encode(id));
    let headers = [("apikey", key.to_string()), ("Authorization", format!("Bearer {key}"))];
    let f = crate::step!(super::admin_accounts::fetch("GET", &target, &headers, None, 8, 120, MAX_BYTES + 1024).await);
    match f.body {
        Some(b) if (200..300).contains(&f.status) => Step::Go(Ok(b)),
        _ => Step::Go(Err(f.status)),
    }
}

/// `preg_replace('/[^A-Za-z0-9._ -]+/', '_', $name) ?: 'documento'`.
pub fn ascii_name(name: &str) -> String {
    let mut out = String::new();
    let mut run = false;
    for b in name.bytes() {
        if b.is_ascii_alphanumeric() || b".  _-".contains(&b) {
            out.push(b as char);
            run = false;
        } else if !run {
            out.push('_');
            run = true;
        }
    }
    if out.is_empty() || out == "0" { "documento".into() } else { out }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names() {
        assert_eq!(ascii_name("Informe final (v2).pdf"), "Informe final _v2_.pdf");
        assert_eq!(ascii_name("ñ"), "_");
        assert_eq!(ascii_name("0"), "documento");
        assert_eq!(extension("a.tar.GZ").unwrap(), "GZ");
        assert_eq!(extension("README").unwrap(), "");
    }
}
