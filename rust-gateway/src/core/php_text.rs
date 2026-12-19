//! PHP string functions the api.php routes apply to file contents, byte for byte: `strip_tags` (PHP 8.3's
//! `php_strip_tags_ex` state machine with no allowed tags), `strnatcasecmp` (`strnatcmp_ex`), `basename`, `ucwords`,
//! and the two multiline PCRE patterns the agent catalogue reads (`^#\s+(.+)$` and `label:\s*(.+)`), with PCRE's
//! backtracking reproduced. Every function works on bytes, as PHP does without the `u` modifier.

/// C `isspace` in the "C" locale.
pub fn c_isspace(b: u8) -> bool {
    matches!(b, b' ' | b'\t' | b'\n' | b'\x0B' | b'\x0C' | b'\r')
}

/// PCRE's `\s` (PCRE2: space, \t, \n, \v, \f, \r).
fn pcre_space(b: u8) -> bool {
    c_isspace(b)
}

/// `strip_tags($s)`.
pub fn strip_tags(input: &[u8]) -> Vec<u8> {
    let buf = input;
    let end = buf.len();
    let at = |i: usize| -> u8 { if i < end { buf[i] } else { 0 } };
    let mut out = Vec::with_capacity(end);
    let mut p = 0usize;
    let mut state = 0u8;
    let mut depth = 0i32;
    let mut in_q = 0u8;
    let mut lc = 0u8;
    let mut br = 0i32;
    let mut is_xml = false;
    while p < end {
        let c = buf[p];
        match state {
            0 => match c {
                0 => {}
                b'<' => {
                    if in_q != 0 {
                    } else if c_isspace(at(p + 1)) {
                        out.push(c);
                    } else {
                        lc = b'<';
                        state = 1;
                    }
                }
                b'>' => {
                    if depth > 0 {
                        depth -= 1;
                    } else if in_q == 0 {
                        out.push(c);
                    }
                }
                _ => out.push(c),
            },
            1 => match c {
                0 => {}
                b'<' => {
                    if in_q != 0 {
                    } else if c_isspace(at(p + 1)) {
                    } else {
                        depth += 1;
                    }
                }
                b'>' => {
                    if depth > 0 {
                        depth -= 1;
                    } else if in_q != 0 {
                    } else {
                        lc = b'>';
                        if !(is_xml && p >= 1 && buf[p - 1] == b'-') {
                            in_q = 0;
                            state = 0;
                            is_xml = false;
                        }
                    }
                }
                b'"' | b'\'' => {
                    if p != 0 && (in_q == 0 || c == in_q) {
                        in_q = if in_q != 0 { 0 } else { c };
                    }
                }
                b'!' => {
                    if p >= 1 && buf[p - 1] == b'<' {
                        state = 3;
                        lc = c;
                    }
                }
                b'?' => {
                    if p >= 1 && buf[p - 1] == b'<' {
                        br = 0;
                        state = 2;
                    }
                }
                _ => {}
            },
            2 => match c {
                b'(' => {
                    if lc != b'"' && lc != b'\'' {
                        lc = b'(';
                        br += 1;
                    }
                }
                b')' => {
                    if lc != b'"' && lc != b'\'' {
                        lc = b')';
                        br -= 1;
                    }
                }
                b'>' => {
                    if depth > 0 {
                        depth -= 1;
                    } else if in_q != 0 {
                    } else if br == 0 && p >= 1 && lc != b'"' && buf[p - 1] == b'?' {
                        in_q = 0;
                        state = 0;
                    }
                }
                b'"' | b'\'' => {
                    if p >= 1 && buf[p - 1] != b'\\' {
                        if lc == c {
                            lc = 0;
                        } else if lc != b'\\' {
                            lc = c;
                        }
                        if p != 0 && (in_q == 0 || c == in_q) {
                            in_q = if in_q != 0 { 0 } else { c };
                        }
                    }
                }
                b'l' | b'L' => {
                    if p > 4
                        && (buf[p - 1] == b'm' || buf[p - 1] == b'M')
                        && (buf[p - 2] == b'x' || buf[p - 2] == b'X')
                        && buf[p - 3] == b'?'
                        && buf[p - 4] == b'<'
                    {
                        state = 1;
                        is_xml = true;
                    }
                }
                _ => {}
            },
            3 => match c {
                b'>' => {
                    if depth > 0 {
                        depth -= 1;
                    } else if in_q != 0 {
                    } else {
                        in_q = 0;
                        state = 0;
                    }
                }
                b'"' | b'\'' => {
                    if p != 0 && buf[p - 1] != b'\\' && (in_q == 0 || c == in_q) {
                        in_q = if in_q != 0 { 0 } else { c };
                    }
                }
                b'-' => {
                    if p >= 2 && buf[p - 1] == b'-' && buf[p - 2] == b'!' {
                        state = 4;
                    }
                }
                b'E' | b'e' => {
                    let ci = |i: usize, l: u8| buf[p - i].to_ascii_lowercase() == l;
                    if p > 6 && ci(1, b'p') && ci(2, b'y') && ci(3, b't') && ci(4, b'c') && ci(5, b'o') && ci(6, b'd') {
                        state = 1;
                    }
                }
                _ => {}
            },
            _ => {
                if c == b'>' && in_q == 0 && p >= 2 && buf[p - 1] == b'-' && buf[p - 2] == b'-' {
                    in_q = 0;
                    state = 0;
                }
            }
        }
        p += 1;
    }
    out
}

/// PHP `trim()` with its default characters, on bytes.
pub fn trim(s: &[u8]) -> &[u8] {
    let ws = |b: &u8| matches!(*b, b' ' | b'\t' | b'\n' | b'\r' | 0 | b'\x0B');
    let start = s.iter().position(|b| !ws(b)).unwrap_or(s.len());
    let end = s.iter().rposition(|b| !ws(b)).map_or(start, |e| e + 1);
    &s[start..end.max(start)]
}

/// `basename($path)` (no suffix), as PHP 8 does it on Unix.
pub fn basename(s: &[u8]) -> &[u8] {
    let mut end = s.len();
    while end > 0 && s[end - 1] == b'/' {
        end -= 1;
    }
    let start = s[..end].iter().rposition(|&b| b == b'/').map_or(0, |i| i + 1);
    &s[start..end]
}

/// `ucwords($s)` with the default delimiters (" \t\r\n\f\v"), ASCII only.
pub fn ucwords(s: &[u8]) -> Vec<u8> {
    let mut out = s.to_vec();
    let mut boundary = true;
    for b in out.iter_mut() {
        if boundary {
            *b = b.to_ascii_uppercase();
        }
        boundary = matches!(*b, b' ' | b'\t' | b'\r' | b'\n' | b'\x0C' | b'\x0B');
    }
    out
}

/// `str_replace($search, $replace, $s)` for one pair.
pub fn str_replace(s: &[u8], search: &[u8], replace: &[u8]) -> Vec<u8> {
    if search.is_empty() {
        return s.to_vec();
    }
    let mut out = Vec::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        if s[i..].starts_with(search) {
            out.extend_from_slice(replace);
            i += search.len();
        } else {
            out.push(s[i]);
            i += 1;
        }
    }
    out
}

/// After a match of the fixed part ending at `from`, `\s{min,}(.+)` with PCRE's greedy backtracking, `.` excluding
/// "\n": the capture, or `None` when no split of the whitespace leaves a character for `.+`.
fn ws_then_line(s: &[u8], from: usize, min: usize) -> Option<&[u8]> {
    let ws = s[from..].iter().take_while(|&&b| pcre_space(b)).count();
    if ws < min {
        return None;
    }
    let k = (min..=ws).rev().find(|&k| s.get(from + k).is_some_and(|&b| b != b'\n'))?;
    let start = from + k;
    let len = s[start..].iter().position(|&b| b == b'\n').unwrap_or(s.len() - start);
    Some(&s[start..start + len])
}

/// `preg_match('/^#\s+(.+)$/m', $s, $m)` → `$m[1]`.
pub fn markdown_heading(s: &[u8]) -> Option<&[u8]> {
    (0..s.len()).filter(|&i| s[i] == b'#' && (i == 0 || s[i - 1] == b'\n')).find_map(|i| ws_then_line(s, i + 1, 1))
}

/// `preg_match('/(?:alt1|alt2|…):\s*(.+)/i', $s, $m)` → `$m[1]`, with ASCII-only case folding.
pub fn labelled_line<'a>(s: &'a [u8], alternatives: &[&[u8]]) -> Option<&'a [u8]> {
    for i in 0..s.len() {
        for alt in alternatives {
            let end = i + alt.len();
            if end < s.len() && s[i..end].eq_ignore_ascii_case(alt) && s[end] == b':' {
                if let Some(m) = ws_then_line(s, end + 1, 0) {
                    return Some(m);
                }
            }
        }
    }
    None
}

/// `strnatcasecmp($a, $b)` (`strnatcmp_ex` with case folding).
pub fn strnatcasecmp(a: &[u8], b: &[u8]) -> std::cmp::Ordering {
    use std::cmp::Ordering::*;
    let (aend, bend) = (a.len(), b.len());
    if aend == 0 || bend == 0 {
        return if aend == bend { Equal } else if aend > bend { Greater } else { Less };
    }
    // Zend strings end in a NUL byte, which the C code reads past the end.
    let at = |s: &[u8], i: usize| -> u8 { if i < s.len() { s[i] } else { 0 } };
    let (mut ap, mut bp) = (0usize, 0usize);
    let mut leading = true;
    loop {
        let mut ca = at(a, ap);
        let mut cb = at(b, bp);
        while leading && ca == b'0' && ap + 1 < aend && at(a, ap + 1).is_ascii_digit() {
            ap += 1;
            ca = at(a, ap);
        }
        while leading && cb == b'0' && bp + 1 < bend && at(b, bp + 1).is_ascii_digit() {
            bp += 1;
            cb = at(b, bp);
        }
        leading = false;
        while c_isspace(ca) {
            ap += 1;
            ca = at(a, ap);
        }
        while c_isspace(cb) {
            bp += 1;
            cb = at(b, bp);
        }
        if ca.is_ascii_digit() && cb.is_ascii_digit() {
            let fractional = ca == b'0' || cb == b'0';
            let result = if fractional { compare_left(a, &mut ap, b, &mut bp) } else { compare_right(a, &mut ap, b, &mut bp) };
            if result != Equal {
                return result;
            } else if ap == aend && bp == bend {
                return Equal;
            } else if ap == aend {
                return Less;
            } else if bp == bend {
                return Greater;
            }
            ca = at(a, ap);
            cb = at(b, bp);
        }
        let (fa, fb) = (ca.to_ascii_uppercase(), cb.to_ascii_uppercase());
        if fa < fb {
            return Less;
        } else if fa > fb {
            return Greater;
        }
        ap += 1;
        bp += 1;
        if ap >= aend && bp >= bend {
            return Equal;
        } else if ap >= aend {
            return Less;
        } else if bp >= bend {
            return Greater;
        }
    }
}

/// `compare_right`: the longest run of digits wins; otherwise the first difference. Leaves the positions after the run.
fn compare_right(a: &[u8], ap: &mut usize, b: &[u8], bp: &mut usize) -> std::cmp::Ordering {
    use std::cmp::Ordering::*;
    let at = |s: &[u8], i: usize| -> u8 { if i < s.len() { s[i] } else { 0 } };
    let mut bias = Equal;
    loop {
        let (ca, cb) = (at(a, *ap), at(b, *bp));
        let (da, db) = (ca.is_ascii_digit() && *ap < a.len(), cb.is_ascii_digit() && *bp < b.len());
        if !da && !db {
            return bias;
        } else if !da {
            return Less;
        } else if !db {
            return Greater;
        } else if ca < cb {
            if bias == Equal {
                bias = Less;
            }
        } else if ca > cb {
            if bias == Equal {
                bias = Greater;
            }
        }
        *ap += 1;
        *bp += 1;
    }
}

/// `compare_left`: fractional parts compare digit by digit, the first difference wins.
fn compare_left(a: &[u8], ap: &mut usize, b: &[u8], bp: &mut usize) -> std::cmp::Ordering {
    use std::cmp::Ordering::*;
    let at = |s: &[u8], i: usize| -> u8 { if i < s.len() { s[i] } else { 0 } };
    loop {
        let (ca, cb) = (at(a, *ap), at(b, *bp));
        let (da, db) = (ca.is_ascii_digit() && *ap < a.len(), cb.is_ascii_digit() && *bp < b.len());
        if !da && !db {
            return Equal;
        } else if !da {
            return Less;
        } else if !db {
            return Greater;
        } else if ca < cb {
            return Less;
        } else if ca > cb {
            return Greater;
        }
        *ap += 1;
        *bp += 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn basics() {
        assert_eq!(strip_tags(b"a<b>c</b> d < e <!-- x --> f"), b"ac d < e  f");
        assert_eq!(basename(b"/a/b//"), b"b");
        assert_eq!(basename(b"x"), b"x");
        assert_eq!(basename(b"/"), b"");
        assert_eq!(ucwords(b"ai data\tremediation"), b"Ai Data\tRemediation");
        assert_eq!(markdown_heading(b"x\n#  Title here\r\nmore"), Some(&b"Title here\r"[..]));
        assert_eq!(markdown_heading(b"#   "), Some(&b" "[..]));
        assert_eq!(markdown_heading(b"# \n"), None);
        assert_eq!(labelled_line(b"the role:\n\n  Builder\nx", &[b"Role", b"Rol"]), Some(&b"Builder"[..]));
        assert_eq!(strnatcasecmp(b"img12", b"IMG10"), std::cmp::Ordering::Greater);
        assert_eq!(strnatcasecmp(b"a2", b"a10"), std::cmp::Ordering::Less);
    }

    /// Random inputs compared with the real PHP functions (skipped without `php`).
    #[test]
    fn fuzz_against_php() {
        use base64::Engine;
        if std::process::Command::new("php").arg("-v").output().is_err() {
            return;
        }
        let alphabet: &[&[u8]] = &[
            b"<", b">", b"!", b"?", b"-", b"'", b"\"", b"\\", b" ", b"\n", b"\r", b"\t", b"x", b"m", b"l", b"X", b"M", b"L", b"doctype", b"DocType", b"(",
            b")", b"0", b"1", b"9", b"a", b"B", b"#", b"Role", b"rol", b"Prop\xc3\xb3sito", b"DESCRIPTION", b":", b"\0", b"00", b"\xc3", b"e", b"E", b"p",
        ];
        let mut seed: u64 = 0x9e3779b97f4a7c15;
        let mut next = || {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            seed
        };
        let mut inputs: Vec<Vec<u8>> = Vec::new();
        for _ in 0..4000 {
            let n = (next() % 24) as usize;
            let mut v = Vec::new();
            for _ in 0..n {
                v.extend_from_slice(alphabet[(next() % alphabet.len() as u64) as usize]);
            }
            inputs.push(v);
        }
        let b64 = base64::engine::general_purpose::STANDARD;
        let payload = serde_json::to_string(&inputs.iter().map(|i| b64.encode(i)).collect::<Vec<_>>()).unwrap();
        let script = r#"$in = json_decode(stream_get_contents(STDIN), true); $out = []; $n = count($in);
            for ($i = 0; $i < $n; $i++) { $s = base64_decode($in[$i]); $t = base64_decode($in[($i + 1) % $n]);
              $h = preg_match('/^#\s+(.+)$/m', $s, $m) ? base64_encode($m[1]) : null;
              $r = preg_match('/(?:Role|Rol|Description|Propósito):\s*(.+)/i', $s, $m2) ? base64_encode($m2[1]) : null;
              $out[] = [base64_encode(strip_tags($s)), strnatcasecmp($s, $t) <=> 0, $h, $r, base64_encode(basename($s)), base64_encode(ucwords($s)), base64_encode(trim($s))]; }
            echo json_encode($out);"#;
        let mut child = std::process::Command::new("php")
            .args(["-r", script])
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        use std::io::Write;
        child.stdin.take().unwrap().write_all(payload.as_bytes()).unwrap();
        let out = child.wait_with_output().unwrap();
        let rows: Vec<serde_json::Value> = serde_json::from_slice(&out.stdout).unwrap();
        let dec = |v: &serde_json::Value| v.as_str().map(|s| b64.decode(s).unwrap());
        let alts: &[&[u8]] = &[b"Role", b"Rol", b"Description", "Propósito".as_bytes()];
        for (i, row) in rows.iter().enumerate() {
            let s = &inputs[i];
            let t = &inputs[(i + 1) % inputs.len()];
            let shown = String::from_utf8_lossy(s);
            assert_eq!(strip_tags(s), dec(&row[0]).unwrap(), "strip_tags {shown:?}");
            assert_eq!(strnatcasecmp(s, t) as i64, row[1].as_i64().unwrap(), "strnatcasecmp {shown:?} {:?}", String::from_utf8_lossy(t));
            assert_eq!(markdown_heading(s).map(<[u8]>::to_vec), dec(&row[2]), "heading {shown:?}");
            assert_eq!(labelled_line(s, alts).map(<[u8]>::to_vec), dec(&row[3]), "label {shown:?}");
            assert_eq!(basename(s), &dec(&row[4]).unwrap()[..], "basename {shown:?}");
            assert_eq!(ucwords(s), dec(&row[5]).unwrap(), "ucwords {shown:?}");
            assert_eq!(trim(s), &dec(&row[6]).unwrap()[..], "trim {shown:?}");
        }
    }
}
