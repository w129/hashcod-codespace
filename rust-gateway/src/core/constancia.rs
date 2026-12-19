//! constancia-lib.php's pure helpers (docs/CONSTANCIA.md): JCS (RFC 8785, as PHP's `constanciaJcs` writes it),
//! base58btc and Multikey, Ed25519 (eddsa-jcs-2022 proofs), the Merkle manifest root, the `.cod` package (a ZIP),
//! the RFC 3161 checks (the same `openssl ts` commands PHP runs), the visual seal and the time helpers.
//!
//! Wherever PHP's result cannot be reproduced exactly (a float inside a credential, a ZIP feature libzip reads but this
//! reader does not, a date format `strtotime` reads differently), the helper answers `Err(NeedsPhp)`.

use std::io::Read;
use std::process::Command;

use serde_json::Value;
use sha2::{Digest, Sha256, Sha512};

pub use super::phpjson::NeedsPhp;

pub type R<T> = Result<T, NeedsPhp>;

pub const BASE58: &[u8] = b"123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/* ---------------------------------------------------------------- JCS ---------------------------------------------------------------- */

/// `constanciaJcs($value)` for a value PHP holds after `json_decode(..., true)`. `Err` where PHP throws (a float).
pub fn jcs(v: &Value) -> R<String> {
    let mut out = String::new();
    jcs_into(v, &mut out)?;
    Ok(out)
}

fn jcs_into(v: &Value, out: &mut String) -> R<()> {
    match v {
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Number(n) => out.push_str(&n.as_i64().ok_or(NeedsPhp)?.to_string()),
        Value::String(s) => jcs_str(s, out),
        Value::Array(items) => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                jcs_into(item, out)?;
            }
            out.push(']');
        }
        Value::Object(map) => {
            if map.keys().enumerate().all(|(i, k)| *k == i.to_string()) {
                out.push('[');
                for (i, item) in map.values().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    jcs_into(item, out)?;
                }
                out.push(']');
                return Ok(());
            }
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
            out.push('{');
            for (i, k) in keys.into_iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                jcs_str(k, out);
                out.push(':');
                jcs_into(&map[k.as_str()], out)?;
            }
            out.push('}');
        }
    }
    Ok(())
}

/// `json_encode($s, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_LINE_TERMINATORS)`.
pub fn jcs_str(s: &str, out: &mut String) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{08}' => out.push_str("\\b"),
            '\u{0c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
}

/* ---------------------------------------------------------------- base58, hex ---------------------------------------------------------------- */

pub fn base58_encode(bytes: &[u8]) -> String {
    let zeros = bytes.iter().take_while(|&&b| b == 0).count();
    let mut num: Vec<u32> = bytes.iter().map(|&b| b as u32).collect();
    let mut out = Vec::new();
    while !num.is_empty() {
        let mut rem = 0u32;
        let mut next = Vec::new();
        for d in &num {
            let acc = rem * 256 + d;
            let q = acc / 58;
            rem = acc % 58;
            if !next.is_empty() || q != 0 {
                next.push(q);
            }
        }
        out.push(BASE58[rem as usize]);
        num = next;
    }
    out.reverse();
    let mut s = "1".repeat(zeros);
    s.push_str(std::str::from_utf8(&out).unwrap_or(""));
    s
}

pub fn base58_decode(text: &[u8]) -> Option<Vec<u8>> {
    let zeros = text.iter().take_while(|&&b| b == b'1').count();
    let mut num: Vec<u32> = Vec::new();
    for &ch in text {
        let val = BASE58.iter().position(|&b| b == ch)? as u32;
        let mut carry = val;
        for j in (0..num.len()).rev() {
            carry += num[j] * 58;
            num[j] = carry & 0xff;
            carry >>= 8;
        }
        while carry != 0 {
            num.insert(0, carry & 0xff);
            carry >>= 8;
        }
    }
    let mut out = vec![0u8; zeros];
    out.extend(num.iter().map(|&b| b as u8));
    Some(out)
}

/// `constanciaIsHex($v, $len)`: exactly `$len` bytes, all ASCII hex digits.
pub fn is_hex(v: &str, len: usize) -> bool {
    v.len() == len && v.bytes().all(|b| b.is_ascii_hexdigit())
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn unhex(s: &str) -> Option<Vec<u8>> {
    if s.len() % 2 != 0 {
        return None;
    }
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(s.get(i..i + 2)?, 16).ok()).collect()
}

pub fn sha256_hex(data: &[u8]) -> String {
    hex(&Sha256::digest(data))
}

pub fn sha512_hex(data: &[u8]) -> String {
    hex(&Sha512::digest(data))
}

/// `constanciaLedgerHash($prev, $entry)`.
pub fn ledger_hash(prev: &str, entry: &Value) -> R<String> {
    Ok(sha256_hex(format!("{prev}{}", jcs(entry)?).as_bytes()))
}

/// `hash_equals($known, $user)` on strings.
pub fn hash_equals(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/* ---------------------------------------------------------------- Ed25519, Multikey ---------------------------------------------------------------- */

/// `sodium_crypto_sign_publickey(sodium_crypto_sign_seed_keypair($seed))`.
pub fn ed25519_public(seed: &[u8; 32]) -> Option<[u8; 32]> {
    use ring::signature::KeyPair;
    let kp = ring::signature::Ed25519KeyPair::from_seed_unchecked(seed).ok()?;
    kp.public_key().as_ref().try_into().ok()
}

/// `sodium_crypto_sign_detached($msg, $secretKey)` (RFC 8032, deterministic).
pub fn ed25519_sign(seed: &[u8; 32], msg: &[u8]) -> Option<[u8; 64]> {
    let kp = ring::signature::Ed25519KeyPair::from_seed_unchecked(seed).ok()?;
    kp.sign(msg).as_ref().try_into().ok()
}

/// `sodium_crypto_sign_verify_detached($sig, $msg, $publicKey)`.
pub fn ed25519_verify(public: &[u8], msg: &[u8], sig: &[u8]) -> bool {
    ring::signature::UnparsedPublicKey::new(&ring::signature::ED25519, public).verify(msg, sig).is_ok()
}

/// `constanciaMultikey($publicKey)`.
pub fn multikey(public: &[u8]) -> String {
    let mut raw = vec![0xed, 0x01];
    raw.extend_from_slice(public);
    format!("z{}", base58_encode(&raw))
}

/// `constanciaPublicKeyFromMultikey($multibase)`.
pub fn public_key_from_multikey(mb: &str) -> Option<Vec<u8>> {
    let rest = mb.strip_prefix('z')?;
    let raw = base58_decode(rest.as_bytes())?;
    (raw.len() == 34 && raw[0] == 0xed && raw[1] == 0x01).then(|| raw[2..].to_vec())
}

/// `constanciaProofConfig($document, $vm, $created)`.
pub fn proof_config(document: &Value, vm: &str, created: &str) -> Value {
    let mut m = serde_json::Map::new();
    m.insert("@context".into(), document.get("@context").cloned().unwrap_or(Value::Null));
    m.insert("type".into(), "DataIntegrityProof".into());
    m.insert("cryptosuite".into(), "eddsa-jcs-2022".into());
    m.insert("created".into(), created.into());
    m.insert("verificationMethod".into(), vm.into());
    m.insert("proofPurpose".into(), "assertionMethod".into());
    Value::Object(m)
}

/// `constanciaProofHashData($document, $config)`.
pub fn proof_hash_data(document: &Value, config: &Value) -> R<Vec<u8>> {
    let mut out = Sha256::digest(jcs(config)?.as_bytes()).to_vec();
    out.extend_from_slice(&Sha256::digest(jcs(document)?.as_bytes()));
    Ok(out)
}

/* ---------------------------------------------------------------- Merkle ---------------------------------------------------------------- */

/// `constanciaMerkleRoot($manifest)`: `Ok(None)` where PHP throws `InvalidArgumentException('manifest')`.
pub fn merkle_root(manifest: &Value) -> R<Option<String>> {
    let rows: Vec<&Value> = match manifest {
        Value::Array(a) => a.iter().collect(),
        Value::Object(m) => m.values().collect(),
        _ => return Err(NeedsPhp), // foreach over a non-array: a warning, then "manifest" (count < 2); not reproduced
    };
    let mut files: Vec<(String, String)> = Vec::new();
    for row in rows {
        let field = |k: &str| match row {
            Value::Object(m) => m.get(k),
            _ => None,
        };
        let path = super::router_steps::php_string(field("path")).ok_or(NeedsPhp)?;
        let sha = super::router_steps::php_string(field("sha512")).ok_or(NeedsPhp)?.to_ascii_lowercase();
        if path.is_empty() || path.len() > 300 || !is_hex(&sha, 128) || files.iter().any(|(p, _)| *p == path) {
            return Ok(None);
        }
        files.push((path, sha));
    }
    if files.len() < 2 {
        return Ok(None);
    }
    files.sort_by(|a, b| a.0.as_bytes().cmp(b.0.as_bytes()));
    let mut level: Vec<Vec<u8>> = files
        .iter()
        .map(|(p, s)| {
            let mut h = Sha512::new();
            h.update(p.as_bytes());
            h.update(unhex(s).unwrap_or_default());
            h.finalize().to_vec()
        })
        .collect();
    while level.len() > 1 {
        let mut next = Vec::new();
        for pair in level.chunks(2) {
            if pair.len() == 2 {
                let mut h = Sha512::new();
                h.update(&pair[0]);
                h.update(&pair[1]);
                next.push(h.finalize().to_vec());
            } else {
                next.push(pair[0].clone());
            }
        }
        level = next;
    }
    Ok(Some(hex(&level[0])))
}

/* ---------------------------------------------------------------- .cod (ZIP) ---------------------------------------------------------------- */

fn le16(b: &[u8], at: usize) -> R<usize> {
    b.get(at..at + 2).map(|s| u16::from_le_bytes([s[0], s[1]]) as usize).ok_or(NeedsPhp)
}
fn le32(b: &[u8], at: usize) -> R<usize> {
    b.get(at..at + 4).map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]) as usize).ok_or(NeedsPhp)
}

/// `constanciaReadCod($bytes)`: the files of the package in order (a later duplicate name replaces the earlier value in
/// place, as in a PHP array), `Ok(None)` where PHP returns null. Anything this reader does not handle exactly as libzip
/// (ZIP64, encryption, other compression, a damaged archive) is `Err`.
pub fn read_cod(bytes: &[u8]) -> R<Option<Vec<(String, Vec<u8>)>>> {
    if bytes.len() > 5_242_880 {
        return Ok(None);
    }
    // End of central directory (no archive comment expected: the platform writes none).
    if bytes.len() < 22 {
        return Err(NeedsPhp);
    }
    let eocd = bytes.len() - 22;
    if bytes[eocd..eocd + 4] != [0x50, 0x4b, 0x05, 0x06] || le16(bytes, eocd + 20)? != 0 {
        return Err(NeedsPhp);
    }
    if le16(bytes, eocd + 4)? != 0 || le16(bytes, eocd + 6)? != 0 {
        return Err(NeedsPhp); // multi-disk
    }
    let count = le16(bytes, eocd + 10)?;
    if le16(bytes, eocd + 8)? != count || count == 0xffff {
        return Err(NeedsPhp);
    }
    let cd_size = le32(bytes, eocd + 12)?;
    let cd_off = le32(bytes, eocd + 16)?;
    if cd_off.checked_add(cd_size) != Some(eocd) {
        return Err(NeedsPhp);
    }
    if count > 16 {
        return Ok(None);
    }
    let mut files: Vec<(String, Vec<u8>)> = Vec::new();
    let mut p = cd_off;
    for _ in 0..count {
        if bytes.get(p..p + 4) != Some(&[0x50, 0x4b, 0x01, 0x02][..]) {
            return Err(NeedsPhp);
        }
        let flags = le16(bytes, p + 8)?;
        let method = le16(bytes, p + 10)?;
        let crc = le32(bytes, p + 16)? as u32;
        let csize = le32(bytes, p + 20)?;
        let usize_ = le32(bytes, p + 24)?;
        let nlen = le16(bytes, p + 28)?;
        let xlen = le16(bytes, p + 30)?;
        let clen = le16(bytes, p + 32)?;
        let local = le32(bytes, p + 42)?;
        let name = bytes.get(p + 46..p + 46 + nlen).ok_or(NeedsPhp)?;
        p += 46 + nlen + xlen + clen;
        if flags & 0x41 != 0 || (method != 0 && method != 8) || csize == 0xffff_ffff || usize_ == 0xffff_ffff || local == 0xffff_ffff {
            return Err(NeedsPhp);
        }
        let Ok(name) = std::str::from_utf8(name) else { return Err(NeedsPhp) };
        if name.is_empty() || !name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"._-".contains(&b)) {
            if name.ends_with('\n') {
                return Err(NeedsPhp); // `$` before a final newline: not reproduced
            }
            return Ok(None);
        }
        if usize_ > 2_097_152 {
            return Ok(None);
        }
        if bytes.get(local..local + 4) != Some(&[0x50, 0x4b, 0x03, 0x04][..]) || le16(bytes, local + 26)? != nlen {
            return Err(NeedsPhp);
        }
        let start = local + 30 + nlen + le16(bytes, local + 28)?;
        let data = bytes.get(start..start.checked_add(csize).ok_or(NeedsPhp)?).ok_or(NeedsPhp)?;
        let content = if method == 0 {
            data.to_vec()
        } else {
            let mut out = Vec::with_capacity(usize_);
            flate2::read::DeflateDecoder::new(data).take(usize_ as u64 + 1).read_to_end(&mut out).map_err(|_| NeedsPhp)?;
            out
        };
        let mut c = flate2::Crc::new();
        c.update(&content);
        if content.len() != usize_ || c.sum() != crc {
            return Err(NeedsPhp);
        }
        match files.iter_mut().find(|(n, _)| n == name) {
            Some(slot) => slot.1 = content,
            None => files.push((name.to_string(), content)),
        }
    }
    if p != eocd {
        return Err(NeedsPhp);
    }
    Ok(Some(files))
}

pub fn cod_file<'a>(files: &'a [(String, Vec<u8>)], name: &str) -> Option<&'a [u8]> {
    files.iter().find(|(n, _)| n == name).map(|(_, c)| c.as_slice())
}

/* ---------------------------------------------------------------- RFC 3161 (openssl ts) ---------------------------------------------------------------- */

/// `constanciaRun($cmd)`: exit code, stdout, stderr; `-1` when the program cannot be started.
fn run(args: &[&str]) -> (i32, String, String) {
    match Command::new(args[0]).args(&args[1..]).stdin(std::process::Stdio::null()).output() {
        Ok(o) => (o.status.code().unwrap_or(-1), String::from_utf8_lossy(&o.stdout).into_owned(), String::from_utf8_lossy(&o.stderr).into_owned()),
        Err(_) => (-1, String::new(), String::new()),
    }
}

/// `constanciaTmp($content)`: a 0600 file in the temporary directory, removed when dropped.
struct Tmp(std::path::PathBuf);
impl Tmp {
    fn new(content: &[u8]) -> Option<Tmp> {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let dir = std::env::temp_dir();
        for _ in 0..16 {
            let mut r = [0u8; 6];
            getrandom::getrandom(&mut r).ok()?;
            let path = dir.join(format!("cst{}", hex(&r)));
            if let Ok(mut f) = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&path) {
                f.write_all(content).ok()?;
                return Some(Tmp(path));
            }
        }
        None
    }
    fn path(&self) -> &str {
        self.0.to_str().unwrap_or("")
    }
}
impl Drop for Tmp {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// `constanciaTsaInspect($reply)`: granted, imprint (hex, lowercase), genTime, TSA name.
pub fn tsa_inspect(reply: &[u8]) -> R<(bool, String, String, String)> {
    let tmp = Tmp::new(reply).ok_or(NeedsPhp)?;
    let (code, out, _) = run(&["openssl", "ts", "-reply", "-in", tmp.path(), "-text"]);
    drop(tmp);
    if code != 0 {
        return Ok((false, String::new(), String::new(), String::new()));
    }
    let lines: Vec<&str> = out.split('\n').collect();
    let granted = lines.iter().any(|l| l.starts_with("Status: Granted"));
    let hex = message_data_hex(&out);
    let mut time = String::new();
    if let Some(l) = lines.iter().find(|l| l.starts_with("Time stamp: ") && l.len() > 12) {
        if let Some(ts) = strtotime_openssl(&l[12..])? {
            time = gmdate_iso(ts);
        }
    }
    let tsa = lines
        .iter()
        .find(|l| l.starts_with("TSA: ") && l.len() > 5)
        .map(|l| super::router_steps::php_trim(&l[5..]).to_string())
        .unwrap_or_default();
    Ok((granted, hex.to_ascii_lowercase(), time, tsa))
}

fn is_ws(b: u8) -> bool {
    matches!(b, b' ' | b'\t' | b'\n' | b'\r' | b'\x0B' | b'\x0C')
}

/// One `\s+[0-9a-f]{4} - .*\n` repetition at `p`; the position after it.
fn data_line(b: &[u8], p: usize) -> Option<usize> {
    let mut i = p;
    while i < b.len() && is_ws(b[i]) {
        i += 1;
    }
    if i == p {
        return None;
    }
    // \s+ backtracks: the 4 hex digits must follow some whitespace prefix; try the longest first (greedy).
    for end in (p + 1..=i).rev() {
        let h = b.get(end..end + 4)?;
        if h.iter().all(u8::is_ascii_hexdigit) && b.get(end + 4..end + 7) == Some(b" - ") {
            let rest = end + 7;
            let nl = b[rest..].iter().position(|&c| c == b'\n')?;
            return Some(rest + nl + 1);
        }
    }
    None
}

/// The hex digits of `/Message data:\n((?:\s+[0-9a-f]{4} - .*\n)+)/i`, each line read by
/// `/^\s+[0-9a-f]{4} - ([0-9a-f -]{1,47})/i`.
fn message_data_hex(out: &str) -> String {
    let b = out.as_bytes();
    let needle = b"message data:\n";
    let mut block: Option<&[u8]> = None;
    for start in 0..b.len().saturating_sub(needle.len() - 1) {
        if !b[start..start + needle.len()].eq_ignore_ascii_case(needle) {
            continue;
        }
        let first = start + needle.len();
        let mut end = first;
        while let Some(next) = data_line(b, end) {
            end = next;
        }
        if end > first {
            block = Some(&b[first..end]);
            break;
        }
    }
    let Some(block) = block else { return String::new() };
    let mut hex = String::new();
    for line in block.split(|&c| c == b'\n') {
        let ws = line.iter().take_while(|&&c| is_ws(c)).count();
        if ws == 0 {
            continue;
        }
        let mut found = None;
        for end in (1..=ws).rev() {
            if line.get(end..end + 4).is_some_and(|h| h.iter().all(u8::is_ascii_hexdigit)) && line.get(end + 4..end + 7) == Some(b" - ") {
                found = Some(end + 7);
                break;
            }
        }
        let Some(s) = found else { continue };
        let cap: Vec<u8> = line[s..].iter().take(47).take_while(|&&c| c.is_ascii_hexdigit() || c == b' ' || c == b'-').copied().collect();
        if cap.is_empty() {
            continue;
        }
        hex.extend(cap.iter().filter(|c| c.is_ascii_hexdigit()).map(|&c| c as char));
    }
    hex
}

/// `strtotime()` for the `Time stamp:` line of `openssl ts -text` ("Dec 18 23:05:41 2026 GMT"). `Ok(None)` where
/// strtotime answers false (fractional seconds); `Err` for any other spelling.
pub fn strtotime_openssl(s: &str) -> R<Option<i64>> {
    let parts: Vec<&str> = s.split(' ').filter(|p| !p.is_empty()).collect();
    if parts.len() != 5 || parts[4] != "GMT" {
        return Err(NeedsPhp);
    }
    const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    let month = MONTHS.iter().position(|m| *m == parts[0]).ok_or(NeedsPhp)? as u32 + 1;
    let num = |t: &str, lo: i64, hi: i64, width: std::ops::RangeInclusive<usize>| -> R<i64> {
        if !width.contains(&t.len()) || !t.bytes().all(|c| c.is_ascii_digit()) {
            return Err(NeedsPhp);
        }
        let v: i64 = t.parse().map_err(|_| NeedsPhp)?;
        if v < lo || v > hi {
            return Err(NeedsPhp);
        }
        Ok(v)
    };
    let day = num(parts[1], 1, 31, 1..=2)?;
    let year = num(parts[3], 1970, 9999, 4..=4)?;
    let clock = parts[2];
    if clock.contains('.') {
        return Ok(None);
    }
    let t: Vec<&str> = clock.split(':').collect();
    if t.len() != 3 {
        return Err(NeedsPhp);
    }
    let (h, m, sec) = (num(t[0], 0, 23, 2..=2)?, num(t[1], 0, 59, 2..=2)?, num(t[2], 0, 59, 2..=2)?);
    let first = chrono::NaiveDate::from_ymd_opt(year as i32, month, 1).ok_or(NeedsPhp)?;
    let date = first + chrono::Duration::days(day - 1); // "Feb 30" rolls over, as strtotime does
    let midnight = date.and_hms_opt(0, 0, 0).ok_or(NeedsPhp)?.and_utc().timestamp();
    Ok(Some(midnight + h * 3600 + m * 60 + sec))
}

/// `gmdate('Y-m-d\TH:i:s\Z', $t)`.
pub fn gmdate_iso(t: i64) -> String {
    chrono::DateTime::from_timestamp(t, 0).map(|d| d.format("%Y-%m-%dT%H:%M:%SZ").to_string()).unwrap_or_default()
}

/// `gmdate('Y-m-d', $t)`.
pub fn gmdate_day(t: i64) -> String {
    chrono::DateTime::from_timestamp(t, 0).map(|d| d.format("%Y-%m-%d").to_string()).unwrap_or_default()
}

/// `gmdate('Y-m', $t)`.
pub fn gmdate_month(t: i64) -> String {
    chrono::DateTime::from_timestamp(t, 0).map(|d| d.format("%Y-%m").to_string()).unwrap_or_default()
}

/// `constanciaTsaVerify($reply, $digestHex, $caFile)`: ok, chain, genTime, note.
pub fn tsa_verify(reply: &[u8], digest_hex: &str, ca_file: Option<&str>) -> R<(bool, bool, String, String)> {
    let (granted, imprint, time, _) = tsa_inspect(reply)?;
    if !granted || !hash_equals(&digest_hex.to_ascii_lowercase(), &imprint) || time.is_empty() {
        return Ok((false, false, time, "imprint_or_status".into()));
    }
    let Some(ca) = ca_file.filter(|f| readable(f)) else { return Ok((true, false, time, "ca_not_configured".into())) };
    let tmp = Tmp::new(reply).ok_or(NeedsPhp)?;
    let (code, out, err) = run(&["openssl", "ts", "-verify", "-in", tmp.path(), "-digest", digest_hex, "-sha512", "-CAfile", ca]);
    drop(tmp);
    let note = if code == 0 {
        "verified".to_string()
    } else {
        let joined = format!("{err}{out}");
        let cut = &joined.as_bytes()[..joined.len().min(200)];
        let cut = String::from_utf8(cut.to_vec()).map_err(|_| NeedsPhp)?;
        super::router_steps::php_trim(&cut).to_string()
    };
    Ok((code == 0, code == 0, time, note))
}

/// `is_readable($path)`.
pub fn readable(path: &str) -> bool {
    std::fs::File::open(path).is_ok()
}

/* ---------------------------------------------------------------- visual seal ---------------------------------------------------------------- */

/// A float as PHP converts it to a string (`precision` = 14, `%.14G`).
pub fn php_float_str(f: f64) -> String {
    if f == 0.0 {
        return if f.is_sign_negative() { "-0".into() } else { "0".into() };
    }
    let sci = format!("{:.13e}", f.abs());
    let (mantissa, exp) = sci.split_once('e').unwrap_or((&sci, "0"));
    let exp: i32 = exp.parse().unwrap_or(0);
    let digits: String = mantissa.chars().filter(char::is_ascii_digit).collect();
    let digits = digits.trim_end_matches('0');
    let digits = if digits.is_empty() { "0" } else { digits };
    let sign = if f < 0.0 { "-" } else { "" };
    if exp < -4 || exp >= 14 {
        let rest = if digits.len() > 1 { format!(".{}", &digits[1..]) } else { ".0".into() };
        return format!("{sign}{}{rest}E{}{}", &digits[..1], if exp < 0 { '-' } else { '+' }, exp.abs());
    }
    let n = digits.len() as i32;
    let decpt = exp + 1;
    if decpt <= 0 {
        format!("{sign}0.{}{digits}", "0".repeat((-decpt) as usize))
    } else if decpt >= n {
        format!("{sign}{digits}{}", "0".repeat((decpt - n) as usize))
    } else {
        format!("{sign}{}.{}", &digits[..decpt as usize], &digits[decpt as usize..])
    }
}

fn deg2rad(d: f64) -> f64 {
    (d / 180.0) * std::f64::consts::PI
}

fn r2(v: f64) -> String {
    php_float_str(super::phpjson::round(v, 2))
}

/// `constanciaSealSvg($fingerprint, $size)`.
pub fn seal_svg(fingerprint: &str, size: i64) -> String {
    let mut h = Sha512::new();
    h.update(b"hashcod-seal-v1|");
    h.update(fingerprint.as_bytes());
    let b: Vec<u32> = h.finalize().iter().map(|&x| x as u32).collect();
    let mut svg = format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\" width=\"{size}\" height=\"{size}\" role=\"img\" aria-label=\"Sello visual derivado de la huella\" fill=\"none\" stroke=\"#111\" stroke-linecap=\"round\">"
    );
    for (r, sw) in [(97, "1.4"), (93, "0.5"), (60, "0.8"), (57, "0.4")] {
        svg.push_str(&format!("<circle cx=\"100\" cy=\"100\" r=\"{r}\" stroke-width=\"{sw}\"/>"));
    }
    for i in 0..90u32 {
        let a = deg2rad((i * 4) as f64);
        let len = (10 + b[(i % 64) as usize] % 22) as f64;
        let sw = if b[((i + 7) % 64) as usize] & 1 == 1 { "1" } else { "0.5" };
        svg.push_str(&format!(
            "<line x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\" stroke-width=\"{sw}\"/>",
            r2(100.0 + 62.0 * a.cos()),
            r2(100.0 + 62.0 * a.sin()),
            r2(100.0 + (62.0 + len) * a.cos()),
            r2(100.0 + (62.0 + len) * a.sin())
        ));
    }
    let n = 7 + b[0] % 7;
    let inner = 26 + b[1] % 14;
    let mut pts = Vec::new();
    for i in 0..n * 2 {
        let a = deg2rad(-90.0 + (i * 180) as f64 / n as f64);
        let r = if i % 2 == 1 { inner } else { 54 } as f64;
        pts.push(format!("{},{}", r2(100.0 + r * a.cos()), r2(100.0 + r * a.sin())));
    }
    svg.push_str(&format!("<polygon points=\"{}\" stroke-width=\"0.7\"/>", pts.join(" ")));
    let (cell, grid) = (5.0f64, 7u32);
    let origin = 100.0 - cell * grid as f64 / 2.0;
    for y in 0..grid {
        for x in 0..4u32 {
            if b[(8 + y * 4 + x) as usize] & 1 == 0 {
                continue;
            }
            for cx in [x, grid - 1 - x] {
                svg.push_str(&format!(
                    "<rect x=\"{}\" y=\"{}\" width=\"5\" height=\"5\" fill=\"#111\" stroke=\"none\"/>",
                    php_float_str(origin + cx as f64 * cell),
                    php_float_str(origin + y as f64 * cell)
                ));
            }
        }
    }
    svg.push_str("</svg>");
    svg
}

/* ---------------------------------------------------------------- time ---------------------------------------------------------------- */

/// `constanciaAstTime($isoUtc)` for the `YYYY-MM-DDTHH:MM:SSZ` values the platform stores; `Err` for anything else.
pub fn ast_time(iso: &str) -> R<String> {
    let b = iso.as_bytes();
    let shape = b.len() == 20
        && b.iter().enumerate().all(|(i, c)| match i {
            4 | 7 => *c == b'-',
            10 => *c == b'T',
            13 | 16 => *c == b':',
            19 => *c == b'Z',
            _ => c.is_ascii_digit(),
        });
    if !shape {
        return Err(NeedsPhp);
    }
    let dt = chrono::NaiveDateTime::parse_from_str(&iso[..19], "%Y-%m-%dT%H:%M:%S").map_err(|_| NeedsPhp)?.and_utc();
    let local = dt.with_timezone(&chrono_tz::America::Santo_Domingo);
    Ok(format!("{} AST", local.format("%Y-%m-%d %I:%M:%S %p")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn jcs_like_php() {
        assert_eq!(jcs(&json!({"b": 1, "a": [true, null, "x/é\u{2028}"], "": {}})).unwrap(), "{\"\":[],\"a\":[true,null,\"x/é\u{2028}\"],\"b\":1}");
        assert_eq!(jcs(&json!({"0": "a", "1": "b"})).unwrap(), "[\"a\",\"b\"]");
        assert!(jcs(&json!({"x": 1.5})).is_err());
        assert_eq!(jcs(&json!("\u{1}\t")).unwrap(), "\"\\u0001\\t\"");
        // UTF-16 code unit order: U+FF61 sorts after U+1F600 (a surrogate pair starts with 0xD83D)
        assert_eq!(jcs(&json!({"\u{ff61}": 1, "\u{1f600}": 2})).unwrap(), "{\"\u{1f600}\":2,\"\u{ff61}\":1}");
    }

    #[test]
    fn base58_round_trip() {
        assert_eq!(base58_encode(&[0, 0, 1, 2, 3]), "11Ldp");
        assert_eq!(base58_decode(b"11Ldp").unwrap(), vec![0, 0, 1, 2, 3]);
        let pk = [7u8; 32];
        assert_eq!(public_key_from_multikey(&multikey(&pk)).unwrap(), pk.to_vec());
        assert!(base58_decode(b"0OIl").is_none());
    }

    #[test]
    fn floats_like_php() {
        assert_eq!(php_float_str(82.5), "82.5");
        assert_eq!(php_float_str(162.0), "162");
        assert_eq!(php_float_str(0.1 + 0.2), "0.3");
        assert_eq!(php_float_str(1e20), "1.0E+20");
        assert_eq!(php_float_str(0.00001), "1.0E-5");
    }

    #[test]
    fn openssl_time() {
        assert_eq!(strtotime_openssl("Dec 18 23:05:41 2026 GMT").unwrap(), Some(1797635141));
        assert_eq!(strtotime_openssl("Jan  1 00:00:00 2026 GMT").unwrap(), Some(1767225600));
        assert_eq!(strtotime_openssl("Dec 18 23:05:41.123 2026 GMT").unwrap(), None);
        assert_eq!(strtotime_openssl("Feb 30 10:00:00 2026 GMT").unwrap(), Some(1772445600));
        assert!(strtotime_openssl("2026-01-01").is_err());
    }

    #[test]
    fn message_data() {
        let out = "Status: Granted.\nMessage data:\n    0000 - 0a 1b 2c 3d 4e 5f 60 71-82 93 a4 b5 c6 d7 e8 f9   ..,=N_`q........\n    0010 - 00 11                                             ..\nNonce: 1\n";
        assert_eq!(message_data_hex(out), "0a1b2c3d4e5f60718293a4b5c6d7e8f90011");
    }

    #[test]
    fn ast() {
        assert_eq!(ast_time("2026-01-01T03:04:05Z").unwrap(), "2025-12-31 11:04:05 PM AST");
        assert!(ast_time("2026-01-01 03:04:05").is_err());
    }
}
