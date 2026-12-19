//! `hashcodPlatformPoliciesSha256()` (platform-policies.php): the SHA-256 of the policies' canonical text, read from
//! the PHP file itself (the array literal `hashcodPlatformPolicies()` returns), so a new text applies to both sides at
//! once. `None` when the file is not in the form this reads (single-quoted strings, nested arrays, the version
//! constant): callers then hand the request to PHP before doing anything.

use sha2::{Digest, Sha256};

#[derive(Debug, Clone)]
enum Pv {
    Str(String),
    Arr(Vec<(Option<String>, Pv)>),
}

impl Pv {
    fn get(&self, key: &str) -> Option<&Pv> {
        match self {
            Pv::Arr(items) => items.iter().rev().find(|(k, _)| k.as_deref() == Some(key)).map(|(_, v)| v),
            Pv::Str(_) => None,
        }
    }
    fn str(&self) -> Option<&str> {
        match self {
            Pv::Str(s) => Some(s),
            Pv::Arr(_) => None,
        }
    }
    fn items(&self) -> Option<Vec<&Pv>> {
        match self {
            Pv::Arr(items) => Some(items.iter().map(|(_, v)| v).collect()),
            Pv::Str(_) => None,
        }
    }
}

struct P<'a> {
    s: &'a [u8],
    i: usize,
    version: &'a str,
}

impl P<'_> {
    fn ws(&mut self) {
        loop {
            while self.i < self.s.len() && self.s[self.i].is_ascii_whitespace() {
                self.i += 1;
            }
            if self.s[self.i..].starts_with(b"//") {
                while self.i < self.s.len() && self.s[self.i] != b'\n' {
                    self.i += 1;
                }
            } else if self.s[self.i..].starts_with(b"/*") {
                let end = self.s[self.i + 2..].windows(2).position(|w| w == b"*/").map(|p| self.i + 4 + p).unwrap_or(self.s.len());
                self.i = end;
            } else {
                return;
            }
        }
    }

    fn value(&mut self) -> Option<Pv> {
        self.ws();
        match *self.s.get(self.i)? {
            b'\'' => {
                self.i += 1;
                let mut out = Vec::new();
                loop {
                    let c = *self.s.get(self.i)?;
                    self.i += 1;
                    match c {
                        b'\'' => break,
                        b'\\' if matches!(self.s.get(self.i), Some(b'\'') | Some(b'\\')) => {
                            out.push(self.s[self.i]);
                            self.i += 1;
                        }
                        _ => out.push(c),
                    }
                }
                Some(Pv::Str(String::from_utf8(out).ok()?))
            }
            b'[' => {
                self.i += 1;
                let mut items = Vec::new();
                loop {
                    self.ws();
                    if *self.s.get(self.i)? == b']' {
                        self.i += 1;
                        break;
                    }
                    let first = self.value()?;
                    self.ws();
                    let item = if self.s[self.i..].starts_with(b"=>") {
                        self.i += 2;
                        let key = first.str()?.to_string();
                        if key.bytes().all(|b| b.is_ascii_digit()) {
                            return None; // integer keys: not this file's form
                        }
                        (Some(key), self.value()?)
                    } else {
                        (None, first)
                    };
                    items.push(item);
                    self.ws();
                    match *self.s.get(self.i)? {
                        b',' => self.i += 1,
                        b']' => {}
                        _ => return None,
                    }
                }
                Some(Pv::Arr(items))
            }
            _ if self.s[self.i..].starts_with(b"HASHCOD_POLICIES_VERSION") => {
                self.i += "HASHCOD_POLICIES_VERSION".len();
                Some(Pv::Str(self.version.to_string()))
            }
            _ => None,
        }
    }
}

/// `hashcodPlatformPoliciesCanonicalText()` from the file's text.
fn canonical_text(php: &str) -> Option<String> {
    let version = php.lines().find_map(|l| l.strip_prefix("const HASHCOD_POLICIES_VERSION = '")?.strip_suffix("';"))?;
    let start = php.find("function hashcodPlatformPolicies(): array")?;
    let ret = start + php[start..].find("return [")? + "return ".len();
    let mut p = P { s: php.as_bytes(), i: ret, version };
    let doc = p.value()?;
    p.ws();
    if p.s.get(p.i) != Some(&b';') {
        return None;
    }
    let s = |v: &Pv, k: &str| v.get(k).and_then(Pv::str).map(str::to_string);
    let mut lines = vec![s(&doc, "title")?, format!("Versión: {}", s(&doc, "version")?), format!("Publicada: {}", s(&doc, "published_date")?), format!("Vigente desde: {}", s(&doc, "effective_date")?), s(&doc, "summary")?];
    for policy in doc.get("policies")?.items()? {
        lines.push(format!("## {}", s(policy, "title")?));
        for section in policy.get("sections")?.items()? {
            lines.push(format!("### {}", s(section, "title")?));
            if let Some(p) = section.get("paragraphs") {
                for t in p.items()? {
                    lines.push(t.str()?.to_string());
                }
            }
            if let Some(b) = section.get("bullets") {
                for t in b.items()? {
                    lines.push(format!("- {}", t.str()?));
                }
            }
        }
    }
    for r in doc.get("legal_references")?.items()? {
        lines.push(format!("Referencia: {}", r.str()?));
    }
    Some(lines.join("\n") + "\n")
}

/// `hashcodPlatformPoliciesSha256()` for the app in `app_dir`.
pub fn policies_sha256(app_dir: &std::path::Path) -> Option<String> {
    let php = std::fs::read_to_string(app_dir.join("platform-policies.php")).ok()?;
    let text = canonical_text(&php)?;
    Some(Sha256::digest(text.as_bytes()).iter().map(|b| format!("{b:02x}")).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn same_hash_as_php() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().to_path_buf();
        let ours = policies_sha256(&root).expect("the policies file parses");
        let Ok(out) = std::process::Command::new("php")
            .args(["-r", "require 'platform-policies.php'; echo hashcodPlatformPoliciesSha256();"])
            .current_dir(&root)
            .output()
        else {
            return;
        };
        if out.status.success() {
            assert_eq!(ours, String::from_utf8_lossy(&out.stdout));
        }
    }

    #[test]
    fn strings_and_escapes() {
        let php = "const HASHCOD_POLICIES_VERSION = 'v9';\nfunction hashcodPlatformPolicies(): array\n{\n    return ['version' => HASHCOD_POLICIES_VERSION, 'published_date' => 'a', 'effective_date' => 'b', 'title' => 'T\\'s \\\\ \\n', 'summary' => 's', // c\n 'policies' => [['title' => 'P', 'sections' => [['title' => 'S', 'bullets' => ['x']]]]], 'legal_references' => []];\n}";
        assert_eq!(canonical_text(php).unwrap(), "T's \\ \\n\nVersión: v9\nPublicada: a\nVigente desde: b\ns\n## P\n### S\n- x\n");
        assert!(canonical_text("const HASHCOD_POLICIES_VERSION = 'v';\nfunction hashcodPlatformPolicies(): array { return [\"x\"]; }").is_none());
    }
}
