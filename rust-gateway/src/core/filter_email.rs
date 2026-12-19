//! `filter_var($v, FILTER_VALIDATE_EMAIL)` (PHP 8.3, ext/filter/logical_filters.c), for the addresses the platform's
//! entry APIs validate (ai-access-lib.php, platform-auth-lib.php `hashcodAuthEmail`).
//!
//! PHP's filter is one large PCRE pattern (case-insensitive, `D`), applied after a 320-byte cap. This reproduces it
//! exactly for the forms that pattern accepts without quoted local parts or address literals: a dot-atom local part of
//! at most 64 bytes, `@`, then two or more hostname labels, the last starting with a letter, with no run of 64 or more
//! bytes without a dot. Inputs holding `"`, `\`, `[` or `]` (quoted strings, escapes, IP literals) are reported as
//! `None`: the caller hands the request to PHP.

/// The atom characters of the local part: `[\x21\x23-\x27\x2A\x2B\x2D\x2F-\x39\x3D\x3F\x5E-\x7E]`, which the `i`
/// flag widens to the upper-case letters.
fn atom_char(b: u8) -> bool {
    matches!(b, 0x21 | 0x23..=0x27 | 0x2A | 0x2B | 0x2D | 0x2F..=0x39 | 0x3D | 0x3F | 0x41..=0x5A | 0x5E..=0x7E)
}

/// `[a-z0-9]+(?:-+[a-z0-9]+)*` under the `i` flag: alphanumerics, hyphens only between them.
fn label_ok(label: &[u8]) -> bool {
    !label.is_empty()
        && label.iter().all(|b| b.is_ascii_alphanumeric() || *b == b'-')
        && label.first().is_some_and(u8::is_ascii_alphanumeric)
        && label.last().is_some_and(u8::is_ascii_alphanumeric)
}

/// `Some(valid)`, or `None` where the input uses a form this does not reproduce.
pub fn validate(value: &str) -> Option<bool> {
    let b = value.as_bytes();
    if b.len() > 320 {
        return Some(false);
    }
    if b.iter().any(|c| matches!(c, b'"' | b'\\' | b'[' | b']')) {
        return None;
    }
    // The leading look-ahead caps the whole address at 254 units and the local part at 64.
    if b.len() >= 255 {
        return Some(false);
    }
    let Some(at) = b.iter().position(|c| *c == b'@') else { return Some(false) };
    let (local, domain) = (&b[..at], &b[at + 1..]);
    if local.len() >= 65 {
        return Some(false);
    }
    // Dot-atom: non-empty atoms joined by single dots.
    if local.is_empty() || !local.split(|c| *c == b'.').all(|atom| !atom.is_empty() && atom.iter().all(|c| atom_char(*c))) {
        return Some(false);
    }
    // `(?!.*[^.]{64,})`: no 64 consecutive non-dot bytes anywhere in the domain.
    if domain.split(|c| *c == b'.').any(|run| run.len() >= 64) {
        return Some(false);
    }
    let labels: Vec<&[u8]> = domain.split(|c| *c == b'.').collect();
    if labels.len() < 2 || !labels.iter().all(|l| label_ok(l)) {
        return Some(false);
    }
    // The final label: `[a-z][a-z0-9]*(?:-+[a-z0-9]+)*` (the `xn--` alternative is the same shape).
    Some(labels.last().is_some_and(|l| l[0].is_ascii_alphabetic()))
}

#[cfg(test)]
mod tests {
    use super::validate;

    #[test]
    fn like_php() {
        for ok in ["a@b.co", "agent.bot+x@example.com", "x_y-z@sub.domain.org", "a@xn--bcher-kva.example", "!#$%&'*+/=?^_`{|}~-@a.b", "a@1.b", "a@a-b.c"] {
            assert_eq!(validate(ok), Some(true), "{ok}");
        }
        for bad in ["", "a", "a@", "@b.co", "a@b", "a..b@c.d", ".a@b.cd", "a.@b.cd", "a@b.c-", "a@-b.cd", "a@b.1x", "a@b..cd", "a@b.cd.", "a b@c.de", "á@b.cd", "a@b@c.de", "a@b_c.de"] {
            assert_eq!(validate(bad), Some(false), "{bad}");
        }
        assert_eq!(validate(&format!("{}@b.cd", "a".repeat(64))), Some(true));
        assert_eq!(validate(&format!("{}@b.cd", "a".repeat(65))), Some(false));
        assert_eq!(validate(&format!("a@{}.cd", "b".repeat(63))), Some(true));
        assert_eq!(validate(&format!("a@{}.cd", "b".repeat(64))), Some(false));
        assert_eq!(validate("\"q\"@b.cd"), None);
        assert_eq!(validate("a@[127.0.0.1]"), None);
    }

    /// The same inputs through PHP's own filter.
    #[test]
    fn against_php() {
        if !crate::core::r5_harness::php_available() {
            return;
        }
        let cases = [
            "a@b.co", "agent.bot+x@example.com", "a@xn--bcher-kva.example", "!#$%&'*+/=?^_`{|}~-@a.b", "a@1.b", "a@b", "a..b@c.d", "a@b.c-",
            "a@-b.cd", "a@b.1x", "a@b.cd.", "á@b.cd", "a@b_c.de", "A@B.CO", "a@b.c\n", "a@B-.co", "a@b.c0", "a@b.x--y", "a@b.c--1",
            "user@localhost.localdomain", "a@b.c.d.e.f", "a@b.co ",
        ];
        let mut long = vec![format!("{}@b.cd", "a".repeat(64)), format!("{}@b.cd", "a".repeat(65)), format!("a@{}.cd", "b".repeat(63)), format!("a@{}.cd", "b".repeat(64))];
        long.push(format!("a@{}c", "b.".repeat(126)));
        long.push(format!("{}@{}.cd", "a".repeat(60), "b".repeat(62).repeat(1)));
        long.push(format!("a@{}cd", "bbbbbbbbb.".repeat(25)));
        let all: Vec<String> = cases.iter().map(|s| s.to_string()).chain(long).collect();
        let script = "while (($l = fgets(STDIN)) !== false) { $v = json_decode($l); echo filter_var($v, FILTER_VALIDATE_EMAIL) !== false ? '1' : '0'; }";
        let input: String = all.iter().map(|s| format!("{}\n", serde_json::to_string(s).unwrap())).collect();
        let mut child = std::process::Command::new("php")
            .args(["-r", script])
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        use std::io::Write;
        child.stdin.take().unwrap().write_all(input.as_bytes()).unwrap();
        let out = child.wait_with_output().unwrap();
        let php = String::from_utf8(out.stdout).unwrap();
        for (i, s) in all.iter().enumerate() {
            let want = &php[i..i + 1] == "1";
            assert_eq!(validate(s), Some(want), "{s:?}");
        }
    }
}
