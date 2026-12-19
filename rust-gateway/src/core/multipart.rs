//! A strict reading of a `multipart/form-data` body, for the routes that look at `$_FILES` and `$_POST` (PHP's rfc1867
//! parser fills them before the script runs). Only plainly formed bodies are read: the body starts with the boundary,
//! each part has a `Content-Disposition: form-data; name="…"` header (with an optional `filename="…"`) and at most a
//! `Content-Type`, names and file names are simple quoted strings, and the body ends with the closing boundary. Anything
//! else is `None`, and the caller hands the request to PHP, whose parser has its own rules for the rest.

/// One part: its field name, the file name when it is a file, and its bytes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Part {
    pub name: String,
    pub filename: Option<String>,
    pub data: Vec<u8>,
}

/// The boundary of a `multipart/form-data` content type (lower-case type, `boundary=` as a token or quoted string).
pub fn boundary(content_type: &str) -> Option<String> {
    let (mime, params) = content_type.split_once(';')?;
    if mime.trim() != "multipart/form-data" {
        return None;
    }
    let mut found = None;
    for p in params.split(';') {
        let (k, v) = p.trim().split_once('=')?;
        if k.eq_ignore_ascii_case("boundary") {
            if found.is_some() {
                return None;
            }
            let v = v.strip_prefix('"').and_then(|v| v.strip_suffix('"')).unwrap_or(v);
            found = Some(v.to_string());
        }
    }
    let b = found?;
    let simple = !b.is_empty() && b.len() <= 70 && b.bytes().all(|c| c.is_ascii_alphanumeric() || b"'()+_,-./:=?".contains(&c));
    simple.then_some(b)
}

fn find(hay: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    if needle.is_empty() || from > hay.len() {
        return None;
    }
    hay[from..].windows(needle.len()).position(|w| w == needle).map(|i| i + from)
}

/// `name="value"` in a Content-Disposition, with a value free of quotes, backslashes, semicolons and control bytes.
fn quoted(param: &str, key: &str) -> Option<Option<String>> {
    let (k, v) = param.split_once('=')?;
    if !k.trim().eq_ignore_ascii_case(key) {
        return Some(None);
    }
    let v = v.trim().strip_prefix('"')?.strip_suffix('"')?;
    if v.bytes().any(|c| c == b'"' || c == b'\\' || c == b';' || c < 0x20 || c == 0x7f) {
        return None;
    }
    Some(Some(v.to_string()))
}

fn parse_disposition(value: &str) -> Option<(String, Option<String>)> {
    let mut it = value.split(';');
    if !it.next()?.trim().eq_ignore_ascii_case("form-data") {
        return None;
    }
    let (mut name, mut filename) = (None, None);
    for p in it {
        let p = p.trim();
        if let Some(n) = quoted(p, "name")? {
            if name.replace(n).is_some() {
                return None;
            }
        } else if let Some(f) = quoted(p, "filename")? {
            if filename.replace(f).is_some() {
                return None;
            }
        } else {
            return None;
        }
    }
    let name = name?;
    if name.is_empty() || name.contains(['[', ']', '.', ' ']) || name.bytes().any(|b| b >= 0x80) {
        return None;
    }
    Some((name, filename))
}

/// The parts of a body, or `None` where it is not plainly formed (see the module notes).
pub fn parse(body: &[u8], boundary: &str) -> Option<Vec<Part>> {
    let delim = format!("--{boundary}");
    let first = format!("{delim}\r\n");
    if !body.starts_with(first.as_bytes()) {
        return None;
    }
    let sep = format!("\r\n{delim}");
    let mut pos = first.len();
    let mut parts = Vec::new();
    loop {
        let head_end = find(body, b"\r\n\r\n", pos)?;
        let head = std::str::from_utf8(&body[pos..head_end]).ok()?;
        let mut disposition = None;
        for line in head.split("\r\n") {
            let (k, v) = line.split_once(':')?;
            match k.to_ascii_lowercase().as_str() {
                "content-disposition" if disposition.is_none() => disposition = Some(parse_disposition(v.trim())?),
                "content-type" => {}
                _ => return None,
            }
        }
        let (name, filename) = disposition?;
        let data_start = head_end + 4;
        let end = find(body, sep.as_bytes(), data_start)?;
        parts.push(Part { name, filename, data: body[data_start..end].to_vec() });
        let after = end + sep.len();
        if body[after..].starts_with(b"--") {
            let rest = &body[after + 2..];
            return (rest.is_empty() || rest == b"\r\n").then_some(parts);
        }
        if !body[after..].starts_with(b"\r\n") {
            return None;
        }
        pos = after + 2;
        if parts.len() > 50 {
            return None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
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
