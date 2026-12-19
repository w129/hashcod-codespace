//! Markdown → bloques del editor de Notas. El texto sale como datos tipados (trozos `Span` con su formato), nunca como HTML:
//! no hay nada que escapar ni que se pueda inyectar. El motor en Go valida los trozos otra vez.
use serde::Serialize;

/// Trozo de texto con formato: los mismos campos que `Span` en notes-engine/rich.go.
#[derive(Serialize, Debug, Default, PartialEq, Clone)]
pub struct Span {
    pub t: String,
    #[serde(skip_serializing_if = "is_false")]
    pub b: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub i: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub s: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub code: bool,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub href: String,
}

impl Span {
    fn same_format(&self, o: &Span) -> bool {
        self.b == o.b && self.i == o.i && self.s == o.s && self.code == o.code && self.href == o.href
    }
}

#[derive(Serialize, Debug, Default, PartialEq)]
pub struct Block {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: &'static str,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub rich: Vec<Span>,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub text: String,
    #[serde(skip_serializing_if = "is_false")]
    pub checked: bool,
    #[serde(skip_serializing_if = "is_zero")]
    pub indent: usize,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub lang: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub url: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub caption: String,
}

fn is_false(b: &bool) -> bool {
    !*b
}
fn is_zero(n: &usize) -> bool {
    *n == 0
}

const MAX_BLOCKS: usize = 3000;

fn safe_url(u: &str) -> bool {
    u.starts_with("https://") && u.len() <= 2048 && !u.chars().any(|c| c.is_whitespace() || "\"'<>`".contains(c))
}

/// Añade texto con un formato, uniendo con el trozo anterior si el formato es el mismo.
fn push_text(out: &mut Vec<Span>, fmt: &Span, text: &str) {
    if text.is_empty() {
        return;
    }
    if let Some(last) = out.last_mut() {
        if last.same_format(fmt) {
            last.t.push_str(text);
            return;
        }
    }
    out.push(Span { t: text.to_string(), ..fmt.clone() });
}

/// Formato en línea: `código`, **negrita**, *cursiva* o _cursiva_, ~~tachado~~ y [texto](https://…).
pub fn inline(src: &str) -> Vec<Span> {
    let mut out = Vec::new();
    inline_into(src, &Span::default(), &mut out);
    out
}

fn inline_into(src: &str, fmt: &Span, o: &mut Vec<Span>) {
    let c: Vec<char> = src.chars().collect();
    let mut i = 0;
    let find = |from: usize, pat: &[char]| -> Option<usize> {
        (from..c.len().saturating_sub(pat.len() - 1)).find(|&k| c[k..k + pat.len()] == *pat)
    };
    let text = |a: usize, b: usize| -> String { c[a..b].iter().collect() };
    while i < c.len() {
        if c[i] == '`' {
            if let Some(e) = find(i + 1, &['`']) {
                push_text(o, &Span { code: true, ..fmt.clone() }, &text(i + 1, e));
                i = e + 1;
                continue;
            }
        }
        let mut matched = false;
        for (pat, kind) in [(&['*', '*'][..], 'b'), (&['~', '~'][..], 's'), (&['*'][..], 'i'), (&['_'][..], 'i')] {
            if c[i..].starts_with(pat) && i + pat.len() < c.len() && !c[i + pat.len()].is_whitespace() {
                if let Some(e) = find(i + pat.len(), pat) {
                    if e > i + pat.len() && !c[e - 1].is_whitespace() {
                        let mut f = fmt.clone();
                        match kind {
                            'b' => f.b = true,
                            's' => f.s = true,
                            _ => f.i = true,
                        }
                        inline_into(&text(i + pat.len(), e), &f, o);
                        i = e + pat.len();
                        matched = true;
                        break;
                    }
                }
            }
        }
        if matched {
            continue;
        }
        if c[i] == '[' {
            if let Some(close) = find(i + 1, &[']', '(']) {
                // El paréntesis de cierre que equilibra (una URL puede llevar paréntesis dentro).
                let mut depth = 1;
                let end = (close + 2..c.len()).find(|&k| {
                    if c[k] == '(' {
                        depth += 1;
                    } else if c[k] == ')' {
                        depth -= 1;
                    }
                    depth == 0
                });
                if let Some(end) = end {
                    let url = text(close + 2, end);
                    let mut f = fmt.clone();
                    if safe_url(&url) {
                        f.href = url;
                    }
                    inline_into(&text(i + 1, close), &f, o);
                    i = end + 1;
                    continue;
                }
            }
        }
        // Texto normal, o un marcador sin pareja que queda como texto.
        push_text(o, fmt, &c[i].to_string());
        i += 1;
    }
}

fn strip_ordered(s: &str) -> Option<&str> {
    let digits = s.chars().take_while(|c| c.is_ascii_digit()).count();
    if digits == 0 || digits > 9 {
        return None;
    }
    let rest = &s[digits..];
    rest.strip_prefix(". ").or_else(|| rest.strip_prefix(") "))
}

pub fn to_blocks(md: &str) -> Vec<Block> {
    let mut out: Vec<Block> = Vec::new();
    let mut n = 0usize;
    let mut push = |out: &mut Vec<Block>, mut b: Block| {
        if out.len() < MAX_BLOCKS {
            n += 1;
            b.id = format!("md{n}");
            out.push(b);
        }
    };
    let lines: Vec<&str> = md.lines().collect();
    let mut para: Vec<String> = Vec::new();
    let flush = |out: &mut Vec<Block>, para: &mut Vec<String>, push: &mut dyn FnMut(&mut Vec<Block>, Block)| {
        if !para.is_empty() {
            let mut rich: Vec<Span> = Vec::new();
            for (k, l) in para.iter().enumerate() {
                if k > 0 {
                    push_text(&mut rich, &Span::default(), "\n");
                }
                for sp in inline(l) {
                    push_text(&mut rich, &sp.clone(), &sp.t);
                }
            }
            push(out, Block { kind: "text", rich, ..Default::default() });
            para.clear();
        }
    };
    let mut i = 0;
    while i < lines.len() {
        let raw = lines[i].trim_end_matches('\r');
        let lead = raw.chars().take_while(|c| *c == ' ' || *c == '\t').map(|c| if c == '\t' { 4 } else { 1 }).sum::<usize>();
        let line = raw.trim_start();
        let indent = (lead / 2).min(8);
        if line.starts_with("```") || line.starts_with("~~~") {
            flush(&mut out, &mut para, &mut push);
            let fence = &line[..3];
            let lang: String = line[3..].trim().chars().filter(|c| c.is_ascii_alphanumeric() || "+#.-".contains(*c)).take(24).collect();
            let mut body = Vec::new();
            i += 1;
            while i < lines.len() && !lines[i].trim_start().starts_with(fence) {
                body.push(lines[i].trim_end_matches('\r'));
                i += 1;
            }
            push(&mut out, Block { kind: "code", text: body.join("\n"), lang: lang.to_lowercase(), ..Default::default() });
            i += 1;
            continue;
        }
        if line.is_empty() {
            flush(&mut out, &mut para, &mut push);
            i += 1;
            continue;
        }
        let block = if let Some(t) = line.strip_prefix("### ") {
            Some(Block { kind: "h3", rich: inline(t), ..Default::default() })
        } else if let Some(t) = line.strip_prefix("## ") {
            Some(Block { kind: "h2", rich: inline(t), ..Default::default() })
        } else if let Some(t) = line.strip_prefix("# ") {
            Some(Block { kind: "h1", rich: inline(t), ..Default::default() })
        } else if line == "---" || line == "***" || line == "___" {
            Some(Block { kind: "divider", ..Default::default() })
        } else if let Some(t) = line.strip_prefix("- [ ] ").or_else(|| line.strip_prefix("* [ ] ")) {
            Some(Block { kind: "todo", rich: inline(t), indent, ..Default::default() })
        } else if let Some(t) = line.strip_prefix("- [x] ").or_else(|| line.strip_prefix("- [X] ")).or_else(|| line.strip_prefix("* [x] ")) {
            Some(Block { kind: "todo", rich: inline(t), checked: true, indent, ..Default::default() })
        } else if let Some(t) = line.strip_prefix("- ").or_else(|| line.strip_prefix("* ")).or_else(|| line.strip_prefix("+ ")) {
            Some(Block { kind: "bullet", rich: inline(t), indent, ..Default::default() })
        } else if let Some(t) = strip_ordered(line) {
            Some(Block { kind: "number", rich: inline(t), indent, ..Default::default() })
        } else if let Some(t) = line.strip_prefix("> ").or_else(|| if line == ">" { Some("") } else { None }) {
            Some(Block { kind: "quote", rich: inline(t), ..Default::default() })
        } else if line.starts_with("![") && line.ends_with(')') {
            let close = line.find("](");
            close.and_then(|c| {
                let url = &line[c + 2..line.len() - 1];
                safe_url(url).then(|| Block { kind: "image", url: url.to_string(), caption: line[2..c].to_string(), ..Default::default() })
            })
        } else {
            None
        };
        match block {
            Some(b) => {
                flush(&mut out, &mut para, &mut push);
                push(&mut out, b);
            }
            None => para.push(line.to_string()),
        }
        i += 1;
    }
    flush(&mut out, &mut para, &mut push);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sp(t: &str) -> Span {
        Span { t: t.into(), ..Default::default() }
    }

    #[test]
    fn inline_formats_as_data() {
        let r = inline("**hola** y *x* `a<b`");
        assert_eq!(
            r,
            vec![
                Span { b: true, ..sp("hola") },
                sp(" y "),
                Span { i: true, ..sp("x") },
                sp(" "),
                Span { code: true, ..sp("a<b") }
            ]
        );
        assert_eq!(inline("<script>"), vec![sp("<script>")]); // texto literal, nunca una etiqueta
        assert_eq!(inline("[web](https://hashcod.com)"), vec![Span { href: "https://hashcod.com".into(), ..sp("web") }]);
        assert_eq!(inline("[mal](javascript:alert(1))"), vec![sp("mal")]);
        assert_eq!(inline("2 * 3 = 6"), vec![sp("2 * 3 = 6")]);
        assert_eq!(inline("~~no~~ __"), vec![Span { s: true, ..sp("no") }, sp(" __")]);
        assert_eq!(inline("**a _b_**"), vec![Span { b: true, ..sp("a ") }, Span { b: true, i: true, ..sp("b") }]);
    }

    #[test]
    fn blocks() {
        let md = "# Título\n\nUn párrafo\nque sigue\n\n- uno\n  - dos\n1. primero\n- [x] hecho\n- [ ] pendiente\n> cita\n---\n```rust\nfn main() {}\n```\n![logo](https://hashcod.com/logo.png)\n![x](http://inseguro/x.png)";
        let b = to_blocks(md);
        let kinds: Vec<&str> = b.iter().map(|b| b.kind).collect();
        assert_eq!(kinds, ["h1", "text", "bullet", "bullet", "number", "todo", "todo", "quote", "divider", "code", "image", "text"]);
        assert_eq!(b[1].rich, vec![sp("Un párrafo\nque sigue")]);
        assert_eq!(b[3].indent, 1);
        assert!(b[5].checked && !b[6].checked);
        assert_eq!(b[9].lang, "rust");
        assert_eq!(b[9].text, "fn main() {}");
        assert_eq!(b[10].url, "https://hashcod.com/logo.png");
        let ids: std::collections::HashSet<_> = b.iter().map(|b| b.id.clone()).collect();
        assert_eq!(ids.len(), b.len());
    }

    #[test]
    fn caps_blocks() {
        let md = "- x\n".repeat(5000);
        assert_eq!(to_blocks(&md).len(), MAX_BLOCKS);
    }
}
