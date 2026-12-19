//! The activity graph's visit counter (platform-visits-lib.php, `platformVisitRecord`): one JSON object per visitor,
//! `data_storage/platform-visits/<visitor>.json`, `{"YYYY-MM-DD": count, ...}`, changed under the same exclusive `flock`
//! PHP takes, and written byte for byte as PHP writes it (`json_encode(..., JSON_UNESCAPED_SLASHES)`).

use std::io::{Read, Seek, SeekFrom, Write};
use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
use std::path::{Path, PathBuf};

use serde_json::{Map, Value};

use super::journal::open_locked;

/// `PLATFORM_VISITS_WEEKS`.
pub const WEEKS: i64 = 53;

/// `platformVisitsDir()`: created 0700 when missing, and chmod 0700 every time.
fn dir(app_dir: &Path) -> PathBuf {
    let dir = app_dir.join("data_storage/platform-visits");
    if !dir.is_dir() {
        let _ = std::fs::DirBuilder::new().recursive(true).mode(0o700).create(&dir);
    }
    let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
    dir
}

pub fn file(app_dir: &Path, visitor: &str) -> PathBuf {
    app_dir.join("data_storage/platform-visits").join(format!("{visitor}.json"))
}

/// `/^\d{4}-\d{2}-\d{2}$/D`.
pub fn is_date(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10 && b.iter().enumerate().all(|(i, c)| if i == 4 || i == 7 { *c == b'-' } else { c.is_ascii_digit() })
}

/// What PHP's `json_decode($raw, true)` gives for the file, restricted to what PHP itself writes: an object of dates to
/// integers. `Some(map)` (empty for a missing, empty, scalar or list file, which PHP reads as `[]`); `None` when the
/// file holds anything else, which only PHP should then rewrite.
pub fn decode(raw: &[u8]) -> Option<Map<String, Value>> {
    if raw.is_empty() {
        return Some(Map::new());
    }
    match serde_json::from_slice::<Value>(raw).ok()? {
        Value::Object(map) => map.iter().all(|(k, v)| is_date(k) && v.as_i64().is_some()).then_some(map),
        _ => Some(Map::new()), // a list (only integer keys, all dropped) or a scalar: PHP starts from []
    }
}

/// Whether this port reads the visitor's file exactly as PHP does (see `decode`).
pub fn readable(app_dir: &Path, visitor: &str) -> bool {
    match std::fs::read(file(app_dir, visitor)) {
        Ok(raw) => decode(&raw).is_some(),
        Err(e) => e.kind() == std::io::ErrorKind::NotFound,
    }
}

/// `platformVisitRecord($visitorId)`: one more visit on `today`, days before `cutoff` dropped, the file rewritten, and
/// every day on file returned oldest first (PHP's `ksort`; the date keys compare as plain strings).
pub fn record(app_dir: &Path, visitor: &str, today: &str, cutoff: &str) -> Vec<(String, i64)> {
    let path = dir(app_dir).join(format!("{visitor}.json"));
    let Ok(mut fh) = open_locked(&path) else { return Vec::new() };
    let mut raw = Vec::new();
    let _ = fh.read_to_end(&mut raw);
    // A file PHP would read differently was refused before any side effect (`readable`); if one appears in between,
    // PHP's reading of anything that is not an object of dates is the empty array.
    let mut data = decode(&raw).unwrap_or_default();
    let count = data.get(today).and_then(Value::as_i64).unwrap_or(0) + 1;
    data.insert(today.to_string(), Value::from(count));
    data.retain(|day, _| day.as_str() >= cutoff);
    let _ = fh.set_len(0);
    let _ = fh.seek(SeekFrom::Start(0));
    let _ = fh.write_all(&crate::seal::php_json(&Value::Object(data.clone())));
    let _ = fh.flush();
    let mut days: Vec<(String, i64)> = data.into_iter().map(|(k, v)| (k, v.as_i64().unwrap_or(0))).collect();
    days.sort_by(|a, b| a.0.as_bytes().cmp(b.0.as_bytes()));
    days
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn records_and_trims() {
        let tmp = tempfile::tempdir().unwrap();
        let v = "0123456789abcdef0123456789abcdef";
        assert_eq!(record(tmp.path(), v, "2026-12-19", "2025-12-13"), vec![("2026-12-19".to_string(), 1)]);
        std::fs::write(file(tmp.path(), v), r#"{"2026-12-20":4,"2024-01-01":9,"2026-12-19":1}"#).unwrap();
        assert_eq!(record(tmp.path(), v, "2026-12-19", "2025-12-13"), vec![("2026-12-19".to_string(), 2), ("2026-12-20".to_string(), 4)]);
        assert_eq!(std::fs::read_to_string(file(tmp.path(), v)).unwrap(), r#"{"2026-12-20":4,"2026-12-19":2}"#);
        assert!(readable(tmp.path(), v));
        std::fs::write(file(tmp.path(), v), r#"{"2026-12-20":4.5}"#).unwrap();
        assert!(!readable(tmp.path(), v));
        std::fs::write(file(tmp.path(), v), "[1,2]").unwrap();
        assert!(readable(tmp.path(), v));
        assert!(readable(tmp.path(), "ffffffffffffffffffffffffffffffff"));
        assert!(!is_date("2026-1-019") && is_date("0000-00-00"));
    }
}
