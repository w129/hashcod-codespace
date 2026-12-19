//! The first page of the platform (the access screen `mldsaGateHtml($base, true)` of mldsa-access.php, served by
//! `l8_require_html_page('index.php')` of l8-html.php) and the pieces of l8-html.php and entry-assets.php the other
//! native pages share: `entryAssetUrl` (every mutable entry file carries `?hash=<sha256 of its bytes>`), the release
//! block `platformVersionScript()` (platform-version-lib.php) and `l8_apply_csp_nonce`.
//!
//! This is the hot path of every visit, so what PHP recomputes on each request is kept in memory here and recomputed
//! only when the file changes (its size, modification time, inode or change time): the asset digests, the release
//! block and the fingerprints below.
//!
//! The page's markup is PHP's own: `entry_gate.html` is what mldsa-access.php printed when it was generated (the
//! `regenerate_entry_gate_template` test writes it; `entry_parity` compares it with PHP on every run), with markers
//! where the request or the files decide (body attributes, release block, policy footer, asset digests). Because the
//! markup lives in PHP files that keep changing, `entry_gate.sources` records the SHA-256 of each file it was generated
//! from; when any of them differs on disk the page is left to PHP (`sources_ok`), so a stale copy is never served.

use std::collections::HashMap;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use serde_json::{json, Map, Value};

use super::constancia_lib::h;
use super::gates::sha256_hex;
use super::phpjson;

/// The generated markup of `mldsaGateHtml('/', true)` (see the module notes).
pub const GATE_TEMPLATE: &str = include_str!("entry_gate.html");
/// `sha256  file` of every PHP file the template was generated from.
pub const GATE_SOURCES: &str = include_str!("entry_gate.sources");

/// The body attributes every first page starts with (`$entryIntro`).
pub const BODY_PREFIX: &str = " data-hashcod-entry-intro=\"1\" data-hashcod-shared-workspace=\"1\" data-hashcod-code-access-required=\"0\" data-hashcod-code-access-authorized=\"1\"";
/// The policy bar printed while the visitor has not accepted the policies.
pub const POLICY_FOOTER: &str = "<footer id=\"d5PreviewPolicyFooter\" class=\"preview-policy-footer\" aria-label=\"Aceptación de las Políticas de uso y privacidad\"><div id=\"d5PolicyConsentMount\" class=\"policy-consent-mount\" data-hashcod-component=\"PolicyConsent\"></div></footer>";

/// Markers of the template (U+0001 never occurs in PHP's markup).
pub const MARK: char = '\u{1}';

/// `entryAssetIsMutable($path)` (entry-assets.php): the files whose URLs carry `hash=` (the template marks them).
#[cfg_attr(not(test), allow(dead_code))]
pub const MUTABLE: &[&str] = &[
    "/components/mldsa-access-gate.js",
    "/components/mldsa-access-gate.css",
    "/components/mldsa-access-gate-loader.js",
    "/components/universal-cloud-persistence.js",
    "/components/workspace-media-bootstrap.js",
    "/components/file-vault-commit-recovery.js",
    "/components/file-vault-totp.bundle.js",
    "/components/file-vault-totp.css",
    "/components/file-vault-fast-upload-v5.js",
    "/components/product-image-cloud-sync.js",
    "/components/workspace-image-vault-sync.js",
    "/components/code-access.bundle.js",
    "/components/code-access.bundle.css",
    "/components/monaco-editor.worker.js",
    "/components/center-empty-state.bundle.js",
    "/components/center-empty-state.bundle.css",
    "/components/hashcod-webmcp.js",
    "/components/hashcod-agent-cursor.js",
    "/components/hashcod-agent-cursor.css",
    "/components/first-screen-branched-menu.bundle.js",
    "/components/first-screen-branched-menu.bundle.css",
    "/components/entry-brand-hero.css",
    "/components/page-mascot-walker.js",
    "/components/page-mascot-walker.css",
    "/components/platform-intro.js",
    "/components/platform-intro.css",
    "/components/ai-orbit.js",
    "/components/ai-orbit.css",
    "/components/vpn-gate.js",
];

/* ------------------------------------------------------------ file caches ------------------------------------------------------------ */

/// What identifies one version of a file without reading it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Stamp {
    dev: u64,
    ino: u64,
    len: u64,
    mtime: i64,
    mtime_ns: i64,
    ctime: i64,
    ctime_ns: i64,
}

fn stamp(path: &Path) -> Option<Stamp> {
    let m = std::fs::metadata(path).ok().filter(|m| m.is_file())?;
    Some(Stamp { dev: m.dev(), ino: m.ino(), len: m.len(), mtime: m.mtime(), mtime_ns: m.mtime_nsec(), ctime: m.ctime(), ctime_ns: m.ctime_nsec() })
}

/// A value derived from a file, recomputed when the file changes (`None` stamp: the file is not there).
struct FileCache<T: Clone> {
    map: Mutex<Option<HashMap<PathBuf, (Option<Stamp>, T)>>>,
}

impl<T: Clone> FileCache<T> {
    const fn new() -> Self {
        FileCache { map: Mutex::new(None) }
    }

    fn get(&self, path: &Path, compute: impl FnOnce(Option<&[u8]>) -> T) -> T {
        let now = stamp(path);
        if let Some((s, v)) = self.map.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert_with(HashMap::new).get(path) {
            if *s == now {
                return v.clone();
            }
        }
        let bytes = now.and_then(|_| std::fs::read(path).ok());
        // The file may have changed while it was read: keep the value under the stamp seen after reading it, and only
        // when that stamp is the one seen before (otherwise compute again on the next request).
        let value = compute(bytes.as_deref());
        if stamp(path) == now {
            self.map.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert_with(HashMap::new).insert(path.to_path_buf(), (now, value.clone()));
        }
        value
    }
}

static DIGESTS: FileCache<Option<String>> = FileCache::new();
static RELEASES: FileCache<Result<String, ()>> = FileCache::new();

/// `hash_file('sha256', $file)` when `is_file($file)`, else `None`.
pub fn file_sha256(path: &Path) -> Option<String> {
    DIGESTS.get(path, |bytes| bytes.map(sha256_hex))
}

/// True when every file the gate template was generated from is still the same on disk.
pub fn sources_ok(app_dir: &Path) -> bool {
    GATE_SOURCES.lines().filter(|l| !l.trim().is_empty()).all(|line| {
        let Some((digest, file)) = line.split_once("  ") else { return false };
        file_sha256(&app_dir.join(file)).as_deref() == Some(digest)
    })
}

/* ------------------------------------------------------------ platform-version-lib.php ------------------------------------------------------------ */

/// The file `platformVersion()` reads.
pub fn version_file(app_dir: &Path) -> PathBuf {
    match std::env::var("HASHCOD_VERSION_FILE") {
        Ok(v) if !v.is_empty() && v != "0" => PathBuf::from(v),
        _ => app_dir.join("version.json"),
    }
}

/// `platformVersionScript()`: `Err` where PHP's answer cannot be reproduced exactly (a date `strtotime` would read in
/// a form other than `YYYY-MM-DDTHH:MM:SSZ`).
pub fn version_script(app_dir: &Path) -> Result<String, ()> {
    let file = version_file(app_dir);
    RELEASES.get(&file, |bytes| match bytes {
        None => Ok(String::new()),
        Some(raw) => release_script(raw),
    })
}

fn semver(v: Option<&Value>) -> bool {
    let Some(s) = v.and_then(Value::as_str) else { return false };
    let parts: Vec<&str> = s.split('.').collect();
    parts.len() == 3
        && [4, 4, 5].iter().zip(&parts).all(|(max, p)| !p.is_empty() && p.len() <= *max && p.bytes().all(|b| b.is_ascii_digit()))
}

/// `$date($v)`: `gmdate('Y-m-d\TH:i:s\Z', strtotime($v))` for a string `strtotime` reads, else null.
fn release_date(v: Option<&Value>) -> Result<Value, ()> {
    let Some(s) = v.and_then(Value::as_str) else { return Ok(Value::Null) };
    let b = s.as_bytes();
    let shape = b.len() == 20
        && b.iter().enumerate().all(|(i, c)| match i {
            4 | 7 => *c == b'-',
            10 => *c == b'T',
            13 | 16 => *c == b':',
            19 => *c == b'Z',
            _ => c.is_ascii_digit(),
        });
    if !shape {
        return Err(()); // strtotime reads many other forms (and fails on some): PHP answers
    }
    let num = |r: std::ops::Range<usize>| s[r].parse::<u32>().unwrap_or(99);
    let (y, mo, d, hh, mi, ss) = (num(0..4) as i32, num(5..7), num(8..10), num(11..13), num(14..16), num(17..19));
    let valid = chrono::NaiveDate::from_ymd_opt(y, mo, d).is_some() && hh < 24 && mi < 60 && ss < 60;
    if !valid {
        return Err(()); // strtotime rolls these over (or refuses them)
    }
    Ok(Value::String(s.to_string()))
}

/// `$text($v, $n)`: `mb_substr(trim($v), 0, $n)` of a string, else ''.
fn release_text(v: Option<&Value>, n: usize) -> String {
    match v.and_then(Value::as_str) {
        Some(s) => s.trim_matches(|c| matches!(c, ' ' | '\t' | '\n' | '\r' | '\0' | '\u{b}')).chars().take(n).collect(),
        None => String::new(),
    }
}

fn php_truthy_str(s: &str) -> bool {
    !s.is_empty() && s != "0"
}

/// The values of a PHP array (JSON list or object), in order.
fn php_values(v: &Value) -> Vec<&Value> {
    match v {
        Value::Array(a) => a.iter().collect(),
        Value::Object(m) => m.values().collect(),
        _ => Vec::new(),
    }
}

fn is_php_array(v: Option<&Value>) -> bool {
    matches!(v, Some(Value::Array(_) | Value::Object(_)))
}

fn index<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    match v {
        Value::Object(m) => m.get(key),
        _ => None,
    }
}

fn release_script(raw: &[u8]) -> Result<String, ()> {
    let data = match phpjson::decode(raw) {
        Ok(Some(v)) => v,
        Ok(None) => return Ok(String::new()),
        Err(_) => return Err(()),
    };
    if !is_php_array(Some(&data)) || !semver(index(&data, "version")) {
        return Ok(String::new());
    }
    let mut history = Vec::new();
    let all = index(&data, "history").filter(|v| is_php_array(Some(v))).map(php_values).unwrap_or_default();
    for h in all.into_iter().take(8) {
        if !is_php_array(Some(h)) || !semver(index(h, "version")) {
            continue;
        }
        let changes: Vec<Value> = index(h, "changes")
            .filter(|v| is_php_array(Some(v)))
            .map(php_values)
            .unwrap_or_default()
            .into_iter()
            .take(12)
            .map(|c| release_text(Some(c), 300))
            .filter(|c| php_truthy_str(c))
            .map(Value::String)
            .collect();
        let mut entry = Map::new();
        entry.insert("version".into(), index(h, "version").cloned().unwrap_or(Value::Null));
        entry.insert("channel".into(), json!(if index(h, "channel").and_then(Value::as_str) == Some("pre") { "pre" } else { "stable" }));
        entry.insert("publishedAt".into(), release_date(index(h, "publishedAt"))?);
        entry.insert("title".into(), Value::String(release_text(index(h, "title"), 120)));
        entry.insert("changes".into(), Value::Array(changes));
        history.push(Value::Object(entry));
    }
    let product = release_text(index(&data, "product").or(Some(&json!("Hashcod Codespace"))).filter(|v| !v.is_null()), 60);
    let product = if php_truthy_str(&product) { product } else { "Hashcod Codespace".to_string() };
    let mut out = Map::new();
    out.insert("product".into(), Value::String(product));
    out.insert("version".into(), index(&data, "version").cloned().unwrap_or(Value::Null));
    out.insert("channel".into(), json!(if index(&data, "channel").and_then(Value::as_str) == Some("pre") { "pre" } else { "stable" }));
    out.insert("publishedAt".into(), release_date(index(&data, "publishedAt"))?);
    out.insert("history".into(), Value::Array(history));
    let encoded = hex_flags(&phpjson::encode(&Value::Object(out), phpjson::UNICODE_SLASHES));
    Ok(format!("<script type=\"application/json\" id=\"hashcodRelease\">{encoded}</script>"))
}

/// `JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT` applied to `json_encode`'s output: inside strings,
/// `<`, `>`, `&`, `'` and an escaped `"` become `\u003C`, `\u003E`, `\u0026`, `\u0027`, `\u0022`.
pub fn hex_flags(json: &[u8]) -> String {
    let s = String::from_utf8_lossy(json);
    let mut out = String::with_capacity(s.len());
    let mut in_str = false;
    let mut chars = s.chars();
    while let Some(c) = chars.next() {
        if !in_str {
            if c == '"' {
                in_str = true;
            }
            out.push(c);
            continue;
        }
        match c {
            '"' => {
                in_str = false;
                out.push(c);
            }
            '\\' => match chars.next() {
                Some('"') => out.push_str("\\u0022"),
                Some(n) => {
                    out.push('\\');
                    out.push(n);
                }
                None => out.push('\\'),
            },
            '<' => out.push_str("\\u003C"),
            '>' => out.push_str("\\u003E"),
            '&' => out.push_str("\\u0026"),
            '\'' => out.push_str("\\u0027"),
            c => out.push(c),
        }
    }
    out
}

/* ------------------------------------------------------------ l8-html.php ------------------------------------------------------------ */

/// `l8_public_base_path()`.
pub fn public_base(env: &super::env::Env, host: &str) -> String {
    let o = env.value("L8_PUBLIC_BASE");
    if !o.is_empty() {
        if o == "/" {
            return "/".into();
        }
        return format!("/{}/", o.trim_matches('/'));
    }
    if host.to_ascii_lowercase().contains("github.io") {
        return "/l8-codespace/".into();
    }
    "/".into()
}

/// `findTagEnd` of `l8_apply_csp_nonce`: the first `>` at or after `start` outside quotes.
fn tag_end(s: &[u8], start: usize) -> Option<usize> {
    let mut quote: Option<u8> = None;
    for (i, &c) in s.iter().enumerate().skip(start) {
        if let Some(q) = quote {
            if c == q {
                quote = None;
            }
            continue;
        }
        if c == b'"' || c == b'\'' {
            quote = Some(c);
            continue;
        }
        if c == b'>' {
            return Some(i);
        }
    }
    None
}

/// PCRE's `\s` (and `ctype_space`): space, \t, \n, \v, \f, \r.
fn pcre_space(c: u8) -> bool {
    matches!(c, b' ' | b'\t' | b'\n' | 0x0b | 0x0c | b'\r')
}

/// `preg_match('/<(script|style)(?=[\s>\/])/i', $html, $m, PREG_OFFSET_CAPTURE, $cursor)`: (start, tag name length).
fn next_tag(s: &[u8], from: usize) -> Option<(usize, usize)> {
    let mut i = from;
    while i < s.len() {
        if s[i] == b'<' {
            for name in [&b"script"[..], &b"style"[..]] {
                let end = i + 1 + name.len();
                if end < s.len() && s[i + 1..end].eq_ignore_ascii_case(name) && (pcre_space(s[end]) || s[end] == b'>' || s[end] == b'/') {
                    return Some((i, name.len()));
                }
            }
        }
        i += 1;
    }
    None
}

/// `preg_match('/\bnonce\s*=/i', $tag)`.
fn has_nonce_attr(tag: &[u8]) -> bool {
    let word = |c: u8| c.is_ascii_alphanumeric() || c == b'_';
    (0..tag.len()).any(|i| {
        if i + 5 > tag.len() || !tag[i..i + 5].eq_ignore_ascii_case(b"nonce") || (i > 0 && word(tag[i - 1])) {
            return false;
        }
        let mut j = i + 5;
        while j < tag.len() && pcre_space(tag[j]) {
            j += 1;
        }
        j < tag.len() && tag[j] == b'='
    })
}

/// `stripos($s, $needle, $from)` (ASCII case-insensitive).
fn stripos(s: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    if from > s.len() || needle.len() > s.len() {
        return None;
    }
    (from..=s.len() - needle.len()).find(|&i| s[i..i + needle.len()].eq_ignore_ascii_case(needle))
}

/// `l8_apply_csp_nonce($html)` with this request's nonce (already safe for an attribute: base64url).
pub fn apply_csp_nonce(html: &[u8], nonce: &str) -> Vec<u8> {
    if nonce.is_empty() || html.is_empty() {
        return html.to_vec();
    }
    let nonce = h(nonce);
    let mut out = Vec::with_capacity(html.len() + 512);
    let mut cursor = 0;
    let len = html.len();
    while cursor < len {
        let Some((start, name_len)) = next_tag(html, cursor) else {
            out.extend_from_slice(&html[cursor..]);
            break;
        };
        let prefix = name_len + 1;
        out.extend_from_slice(&html[cursor..start]);
        let Some(end) = tag_end(html, start) else {
            out.extend_from_slice(&html[start..]);
            break;
        };
        let opening = &html[start..=end];
        if has_nonce_attr(opening) {
            out.extend_from_slice(opening);
        } else {
            out.extend_from_slice(&opening[..prefix]);
            out.extend_from_slice(b" nonce=\"");
            out.extend_from_slice(nonce.as_bytes());
            out.push(b'"');
            out.extend_from_slice(&opening[prefix..]);
        }
        let content = end + 1;
        let mut closing = Vec::with_capacity(prefix + 1);
        closing.extend_from_slice(b"</");
        closing.extend_from_slice(&html[start + 1..start + 1 + name_len].to_ascii_lowercase());
        let Some(close_start) = stripos(html, &closing, content) else {
            out.extend_from_slice(&html[content..]);
            break;
        };
        let Some(close_end) = tag_end(html, close_start) else {
            out.extend_from_slice(&html[content..]);
            break;
        };
        out.extend_from_slice(&html[content..=close_end]);
        cursor = close_end + 1;
    }
    out
}

/* ------------------------------------------------------------ the gate template ------------------------------------------------------------ */

#[derive(Debug, Clone, PartialEq, Eq)]
enum Seg {
    Text(String),
    /// `?hash=` / `&amp;hash=` of a mutable asset when the file exists: (asset path, separator).
    Hash(String, String),
    Body,
    Version,
    Footer,
}

fn segments() -> &'static [Seg] {
    static SEGS: OnceLock<Vec<Seg>> = OnceLock::new();
    SEGS.get_or_init(|| parse_template(GATE_TEMPLATE))
}

fn parse_template(t: &str) -> Vec<Seg> {
    let mut out = Vec::new();
    for (i, part) in t.split(MARK).enumerate() {
        if i % 2 == 0 {
            if !part.is_empty() {
                out.push(Seg::Text(part.to_string()));
            }
            continue;
        }
        out.push(match part {
            "B" => Seg::Body,
            "V" => Seg::Version,
            "F" => Seg::Footer,
            _ => {
                let rest = part.strip_prefix('H').unwrap_or(part);
                let (path, sep) = rest.split_once('|').unwrap_or((rest, "?"));
                Seg::Hash(path.to_string(), sep.to_string())
            }
        });
    }
    out
}

/// `mldsaGateHtml('/', true)` with the request's body attributes, before the nonce is applied. `Err` where the release
/// block needs PHP.
pub fn gate_html(app_dir: &Path, body_attrs: &str, policy_accepted: bool) -> Result<String, ()> {
    let version = version_script(app_dir)?;
    let mut out = String::with_capacity(GATE_TEMPLATE.len() + 4096);
    for seg in segments() {
        match seg {
            Seg::Text(t) => out.push_str(t),
            Seg::Hash(path, sep) => {
                if let Some(d) = file_sha256(&app_dir.join(path.trim_start_matches('/'))) {
                    out.push_str(sep);
                    out.push_str("hash=");
                    out.push_str(&d);
                }
            }
            Seg::Body => out.push_str(body_attrs),
            Seg::Version => out.push_str(&version),
            Seg::Footer => {
                if !policy_accepted {
                    out.push_str(POLICY_FOOTER);
                }
            }
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn template_markers() {
        let segs = segments();
        assert_eq!(segs.iter().filter(|s| **s == Seg::Body).count(), 1);
        assert_eq!(segs.iter().filter(|s| **s == Seg::Version).count(), 1);
        assert_eq!(segs.iter().filter(|s| **s == Seg::Footer).count(), 1);
        for s in segs {
            if let Seg::Hash(p, sep) = s {
                assert!(MUTABLE.contains(&p.as_str()), "{p}");
                assert!(sep == "?" || sep == "&amp;");
            }
        }
        assert!(GATE_SOURCES.lines().count() >= 4);
    }

    #[test]
    fn nonce_injection() {
        let n = "AbC_-1";
        let cases: &[(&str, &str)] = &[
            ("<script>a</script>", "<script nonce=\"AbC_-1\">a</script>"),
            ("<SCRIPT src=x></SCRIPT>", "<SCRIPT nonce=\"AbC_-1\" src=x></SCRIPT>"),
            ("<style>p{}</style><scripts>", "<style nonce=\"AbC_-1\">p{}</style><scripts>"),
            ("<script nonce='z'>1</script>", "<script nonce='z'>1</script>"),
            ("<script data-nonce=1>1</script>", "<script data-nonce=1>1</script>"),
            ("<script datanonce=1>1</script>", "<script nonce=\"AbC_-1\" datanonce=1>1</script>"),
            ("<script>var s=\"<script data-x='1'>\";</script><script>2</script>", "<script nonce=\"AbC_-1\">var s=\"<script data-x='1'>\";</script><script nonce=\"AbC_-1\">2</script>"),
            ("<script a=\">\">x</script>", "<script nonce=\"AbC_-1\" a=\">\">x</script>"),
            ("<script>no end", "<script nonce=\"AbC_-1\">no end"),
            ("<script a='", "<script a='"),
            ("x<script", "x<script"),
            ("<script/>y</script>", "<script nonce=\"AbC_-1\"/>y</script>"),
        ];
        for (input, want) in cases {
            assert_eq!(String::from_utf8(apply_csp_nonce(input.as_bytes(), n)).unwrap(), *want, "{input}");
        }
    }

    #[test]
    fn hex_flags_like_php() {
        assert_eq!(hex_flags(br#"{"a":"<b> & 'c' \"d\" \\"}"#), r#"{"a":"\u003Cb\u003E \u0026 \u0027c\u0027 \u0022d\u0022 \\"}"#);
    }

    #[test]
    fn release_dates() {
        assert_eq!(release_date(Some(&json!("2026-12-19T04:43:33Z"))), Ok(json!("2026-12-19T04:43:33Z")));
        assert_eq!(release_date(Some(&json!(5))), Ok(Value::Null));
        assert_eq!(release_date(None), Ok(Value::Null));
        assert!(release_date(Some(&json!("2026-02-30T00:00:00Z"))).is_err());
        assert!(release_date(Some(&json!("yesterday"))).is_err());
        assert!(semver(Some(&json!("200.85.0"))) && !semver(Some(&json!("1.2"))) && !semver(Some(&json!("12345.1.1"))));
    }
}
