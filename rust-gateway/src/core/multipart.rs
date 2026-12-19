//! `multipart/form-data` bodies as PHP reads them into `$_POST` and `$_FILES` (main/rfc1867.c), for the plain forms
//! browsers send: each part has `Content-Disposition: form-data; name="…"` and, for a file, `filename="…"` (PHP keeps only
//! the part after the last `/` or `\`) and usually a `Content-Type`.
//!
//! Anything PHP might read differently is `Err(Unsure)`, and the route hands the request to PHP: a missing or odd
//! boundary, array names (`a[]`), repeated names, escaped or unquoted parameters, `filename*=`, more than
//! `max_file_uploads` (20) files, a body that does not end with the closing boundary. The upload size limits of PHP's ini
//! (`upload_max_filesize`, `post_max_size`) are the routes' to keep: they bound the body so no file reaches them.

use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Unsure;

/// One `$_FILES` entry with `error` 0 (`UPLOAD_ERR_OK`) or 4 (`UPLOAD_ERR_NO_FILE`, an empty `filename`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct File {
    pub name: String,
    pub content_type: String,
    pub data: Vec<u8>,
    pub error: u8,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Form {
    pub fields: HashMap<String, String>,
    pub files: HashMap<String, File>,
}

/// Whether PHP parses this body as a form: the Content-Type starts with `multipart/form-data` (any case).
pub fn is_multipart(content_type: &str) -> bool {
    content_type.len() >= 19 && content_type[..19].eq_ignore_ascii_case("multipart/form-data")
}

fn boundary(content_type: &str) -> Result<String, Unsure> {
    let lower = content_type.to_ascii_lowercase();
    let at = lower.find("boundary").ok_or(Unsure)?;
    if lower[at + 8..].contains("boundary") {
        return Err(Unsure);
    }
    let rest = content_type[at + 8..].strip_prefix('=').ok_or(Unsure)?;
    let value = if let Some(q) = rest.strip_prefix('"') {
        let end = q.find('"').ok_or(Unsure)?;
        if !q[end + 1..].trim().is_empty() {
            return Err(Unsure);
        }
        q[..end].to_string()
    } else {
        // PHP cuts an unquoted boundary at `,` or `;`; anything after it is ignored.
        let end = rest.find([',', ';']).unwrap_or(rest.len());
        if end != rest.len() {
            return Err(Unsure);
        }
        rest.to_string()
    };
    if value.is_empty() || value.len() > 70 || value.bytes().any(|b| b.is_ascii_whitespace() || b < 0x21 || b > 0x7e) {
        return Err(Unsure);
    }
    Ok(value)
}

fn find(hay: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    if needle.is_empty() || hay.len() < needle.len() {
        return None;
    }
    (from..=hay.len() - needle.len()).find(|&i| &hay[i..i + needle.len()] == needle)
}

/// `name="value"` parameters of a Content-Disposition (after `form-data`), only plainly quoted ones.
fn disposition(value: &str) -> Result<(String, Option<String>), Unsure> {
    let mut parts = value.split(';');
    if !parts.next().is_some_and(|p| p.trim().eq_ignore_ascii_case("form-data")) {
        return Err(Unsure);
    }
    let mut name = None;
    let mut filename = None;
    for p in parts {
        let p = p.trim();
        if p.is_empty() {
            continue;
        }
        let (k, v) = p.split_once('=').ok_or(Unsure)?;
        let v = v.strip_prefix('"').and_then(|v| v.strip_suffix('"')).ok_or(Unsure)?;
        if v.contains(['"', '\\']) {
            return Err(Unsure);
        }
        match k.trim().to_ascii_lowercase().as_str() {
            "name" if name.is_none() => name = Some(v.to_string()),
            "filename" if filename.is_none() => filename = Some(v.to_string()),
            _ => return Err(Unsure),
        }
    }
    Ok((name.ok_or(Unsure)?, filename))
}

/// PHP's `php_ap_basename`: what follows the last `/` or `\`.
fn basename(name: &str) -> String {
    let cut = name.rfind(['/', '\\']).map_or(0, |i| i + 1);
    name[cut..].to_string()
}

/// Parses `body` as PHP fills `$_POST` / `$_FILES` for `content_type`.
pub fn parse(content_type: &str, body: &[u8]) -> Result<Form, Unsure> {
    let boundary = boundary(content_type)?;
    let delim = format!("--{boundary}").into_bytes();
    let mut form = Form::default();
    if !body.starts_with(&delim) {
        return Err(Unsure);
    }
    let mut pos = delim.len();
    loop {
        if body[pos..].starts_with(b"--") {
            let tail = &body[pos + 2..];
            if !(tail.is_empty() || tail == b"\r\n") {
                return Err(Unsure);
            }
            break;
        }
        if !body[pos..].starts_with(b"\r\n") {
            return Err(Unsure);
        }
        pos += 2;
        let head_end = find(body, b"\r\n\r\n", pos).ok_or(Unsure)?;
        let head = std::str::from_utf8(&body[pos..head_end]).map_err(|_| Unsure)?;
        let mut disp = None;
        let mut ctype = String::new();
        for line in head.split("\r\n") {
            let (n, v) = line.split_once(':').ok_or(Unsure)?;
            match n.trim().to_ascii_lowercase().as_str() {
                "content-disposition" if disp.is_none() => disp = Some(v.trim().to_string()),
                "content-type" => ctype = v.trim().to_string(),
                _ => return Err(Unsure),
            }
        }
        let (name, filename) = disposition(&disp.ok_or(Unsure)?)?;
        if name.is_empty() || name.contains(['[', ']', '.', ' ']) || name.bytes().any(|b| b < 0x20) {
            return Err(Unsure);
        }
        let data_start = head_end + 4;
        let mut close = b"\r\n".to_vec();
        close.extend_from_slice(&delim);
        let data_end = find(body, &close, data_start).ok_or(Unsure)?;
        let data = body[data_start..data_end].to_vec();
        if form.fields.contains_key(&name) || form.files.contains_key(&name) {
            return Err(Unsure);
        }
        match filename {
            Some(f) => {
                if form.files.len() >= 20 {
                    return Err(Unsure);
                }
                let name_only = basename(&f);
                let error = if f.is_empty() { 4 } else { 0 };
                if error == 4 && !data.is_empty() {
                    return Err(Unsure);
                }
                form.files.insert(name, File { name: name_only, content_type: ctype, data, error });
            }
            None => {
                if std::str::from_utf8(&data).is_err() {
                    return Err(Unsure);
                }
                form.fields.insert(name, String::from_utf8(data).map_err(|_| Unsure)?);
            }
        }
        pos = data_end + close.len();
    }
    Ok(form)
}

/// A body PHP reads as this form (for tests and fakes).
#[cfg(test)]
pub fn build(boundary: &str, fields: &[(&str, &str)], files: &[(&str, &str, &str, &[u8])]) -> Vec<u8> {
    let mut out = Vec::new();
    for (n, v) in fields {
        out.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{n}\"\r\n\r\n{v}\r\n").as_bytes());
    }
    for (n, fname, ctype, data) in files {
        out.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{n}\"; filename=\"{fname}\"\r\nContent-Type: {ctype}\r\n\r\n").as_bytes());
        out.extend_from_slice(data);
        out.extend_from_slice(b"\r\n");
    }
    out.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
    out
//! A strict reading of a `multipart/form-data` body, for the routes that look at `$_FILES` and `$_POST` (PHP's rfc1867
//! parser fills them before the script runs). Only plainly formed bodies are read: the body starts with the boundary,
//! each part has a `Content-Disposition: form-data; name="…"` header (with an optional `filename="…"`) and at most a
//! `Content-Type`, names and file names are simple quoted strings, and the body ends with the closing boundary. Anything
//! else is `None`, and the caller hands the request to PHP, whose parser has its own rules for the rest.
/// One part: its field name, the file name when it is a file, and its bytes.
pub struct Part {
    pub filename: Option<String>,
/// The boundary of a `multipart/form-data` content type (lower-case type, `boundary=` as a token or quoted string).
pub fn boundary(content_type: &str) -> Option<String> {
    let (mime, params) = content_type.split_once(';')?;
    if mime.trim() != "multipart/form-data" {
    let mut found = None;
    for p in params.split(';') {
        let (k, v) = p.trim().split_once('=')?;
        if k.eq_ignore_ascii_case("boundary") {
            if found.is_some() {
                return None;
            let v = v.strip_prefix('"').and_then(|v| v.strip_suffix('"')).unwrap_or(v);
            found = Some(v.to_string());
    let b = found?;
    let simple = !b.is_empty() && b.len() <= 70 && b.bytes().all(|c| c.is_ascii_alphanumeric() || b"'()+_,-./:=?".contains(&c));
    simple.then_some(b)
    if needle.is_empty() || from > hay.len() {
    hay[from..].windows(needle.len()).position(|w| w == needle).map(|i| i + from)
/// `name="value"` in a Content-Disposition, with a value free of quotes, backslashes, semicolons and control bytes.
fn quoted(param: &str, key: &str) -> Option<Option<String>> {
    let (k, v) = param.split_once('=')?;
    if !k.trim().eq_ignore_ascii_case(key) {
        return Some(None);
    let v = v.trim().strip_prefix('"')?.strip_suffix('"')?;
    if v.bytes().any(|c| c == b'"' || c == b'\\' || c == b';' || c < 0x20 || c == 0x7f) {
    Some(Some(v.to_string()))
fn parse_disposition(value: &str) -> Option<(String, Option<String>)> {
    let mut it = value.split(';');
    if !it.next()?.trim().eq_ignore_ascii_case("form-data") {
    let (mut name, mut filename) = (None, None);
    for p in it {
        if let Some(n) = quoted(p, "name")? {
            if name.replace(n).is_some() {
                return None;
        } else if let Some(f) = quoted(p, "filename")? {
            if filename.replace(f).is_some() {
                return None;
        } else {
            return None;
    let name = name?;
    if name.is_empty() || name.contains(['[', ']', '.', ' ']) || name.bytes().any(|b| b >= 0x80) {
    Some((name, filename))
/// The parts of a body, or `None` where it is not plainly formed (see the module notes).
pub fn parse(body: &[u8], boundary: &str) -> Option<Vec<Part>> {
    let delim = format!("--{boundary}");
    let first = format!("{delim}\r\n");
    if !body.starts_with(first.as_bytes()) {
    let sep = format!("\r\n{delim}");
    let mut pos = first.len();
    let mut parts = Vec::new();
        let head_end = find(body, b"\r\n\r\n", pos)?;
        let head = std::str::from_utf8(&body[pos..head_end]).ok()?;
        let mut disposition = None;
            let (k, v) = line.split_once(':')?;
            match k.to_ascii_lowercase().as_str() {
                "content-disposition" if disposition.is_none() => disposition = Some(parse_disposition(v.trim())?),
                "content-type" => {}
                _ => return None,
        let (name, filename) = disposition?;
        let end = find(body, sep.as_bytes(), data_start)?;
        parts.push(Part { name, filename, data: body[data_start..end].to_vec() });
        let after = end + sep.len();
        if body[after..].starts_with(b"--") {
            let rest = &body[after + 2..];
            return (rest.is_empty() || rest == b"\r\n").then_some(parts);
        if !body[after..].starts_with(b"\r\n") {
            return None;
        pos = after + 2;
        if parts.len() > 50 {
            return None;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_fields_and_files() {
        let body = build("XyZ", &[("action", "chunk"), ("code", "ABC-DEF")], &[("chunk", "dir/b.bin", "application/octet-stream", b"\x00\x01\r\n--X")]);
        let f = parse("multipart/form-data; boundary=XyZ", &body).unwrap();
        assert_eq!(f.fields["action"], "chunk");
        assert_eq!(f.files["chunk"].name, "b.bin");
        assert_eq!(f.files["chunk"].data, b"\x00\x01\r\n--X");
        assert!(parse("multipart/form-data; boundary=\"XyZ\"", &body).is_ok());
        assert!(parse("multipart/form-data", &body).is_err());
        assert!(parse("multipart/form-data; boundary=Other", &body).is_err());
        let arr = build("b", &[("a[]", "1")], &[]);
        assert!(parse("multipart/form-data; boundary=b", &arr).is_err());
        let dup = build("b", &[("a", "1"), ("a", "2")], &[]);
        assert!(parse("multipart/form-data; boundary=b", &dup).is_err());
        let empty = build("b", &[], &[("file", "", "application/octet-stream", b"")]);
        assert_eq!(parse("multipart/form-data; boundary=b", &empty).unwrap().files["file"].error, 4);
        assert!(is_multipart("Multipart/Form-Data; boundary=x") && !is_multipart("application/json"));
    fn reads_plain_bodies_only() {
        assert_eq!(boundary("multipart/form-data; boundary=AbC"), Some("AbC".into()));
        assert_eq!(boundary("multipart/form-data; boundary=\"a b\""), None);
        assert_eq!(boundary("multipart/form-data; boundary=\"ab\""), Some("ab".into()));
        assert_eq!(boundary("application/json"), None);
        let body = b"--AbC\r\nContent-Disposition: form-data; name=\"file\"; filename=\"x.pdf\"\r\nContent-Type: application/pdf\r\n\r\n%PDF-1\r\n--AbC\r\nContent-Disposition: form-data; name=\"pages\"\r\n\r\n1-2\r\n--AbC--\r\n";
        let parts = parse(body, "AbC").unwrap();
        assert_eq!(parts.len(), 2);
        assert_eq!((parts[0].name.as_str(), parts[0].filename.as_deref(), &parts[0].data[..]), ("file", Some("x.pdf"), &b"%PDF-1"[..]));
        assert_eq!((parts[1].name.as_str(), parts[1].filename.as_deref(), &parts[1].data[..]), ("pages", None, &b"1-2"[..]));
        assert!(parse(b"preamble\r\n--AbC\r\n", "AbC").is_none());
        assert!(parse(b"--AbC\r\nX-Other: 1\r\nContent-Disposition: form-data; name=\"a\"\r\n\r\nv\r\n--AbC--", "AbC").is_none());
        assert!(parse(b"--AbC\r\nContent-Disposition: form-data; name=\"a[]\"\r\n\r\nv\r\n--AbC--", "AbC").is_none());
        assert!(parse(b"--AbC\r\nContent-Disposition: form-data; name=\"a\"\r\n\r\nv\r\n--AbC", "AbC").is_none());
    }
}
