//! Diferencias por líneas con la subsecuencia común más larga (LCS). Con textos muy grandes, devuelve todo quitado y
//! todo agregado en vez de gastar memoria sin límite.
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
pub struct Request {
    pub a: String,
    pub b: String,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Line {
    pub op: &'static str,
    pub text: String,
}

const MAX_CELLS: usize = 4_000_000;

pub fn diff_lines(a: &str, b: &str) -> Vec<Line> {
    let a: Vec<&str> = a.lines().collect();
    let b: Vec<&str> = b.lines().collect();
    // Prefijo y sufijo comunes fuera de la tabla: lo normal es que cambie poco.
    let mut pre = 0;
    while pre < a.len() && pre < b.len() && a[pre] == b[pre] {
        pre += 1;
    }
    let mut suf = 0;
    while suf < a.len() - pre && suf < b.len() - pre && a[a.len() - 1 - suf] == b[b.len() - 1 - suf] {
        suf += 1;
    }
    let (am, bm) = (&a[pre..a.len() - suf], &b[pre..b.len() - suf]);
    let mut out: Vec<Line> = a[..pre].iter().map(|t| Line { op: "eq", text: t.to_string() }).collect();
    let (n, m) = (am.len(), bm.len());
    if (n + 1) * (m + 1) > MAX_CELLS {
        out.extend(am.iter().map(|t| Line { op: "del", text: t.to_string() }));
        out.extend(bm.iter().map(|t| Line { op: "add", text: t.to_string() }));
    } else {
        let w = m + 1;
        let mut t = vec![0u32; (n + 1) * w];
        for i in (0..n).rev() {
            for j in (0..m).rev() {
                t[i * w + j] = if am[i] == bm[j] { t[(i + 1) * w + j + 1] + 1 } else { t[(i + 1) * w + j].max(t[i * w + j + 1]) };
            }
        }
        let (mut i, mut j) = (0, 0);
        while i < n && j < m {
            if am[i] == bm[j] {
                out.push(Line { op: "eq", text: am[i].to_string() });
                i += 1;
                j += 1;
            } else if t[(i + 1) * w + j] >= t[i * w + j + 1] {
                out.push(Line { op: "del", text: am[i].to_string() });
                i += 1;
            } else {
                out.push(Line { op: "add", text: bm[j].to_string() });
                j += 1;
            }
        }
        out.extend(am[i..].iter().map(|t| Line { op: "del", text: t.to_string() }));
        out.extend(bm[j..].iter().map(|t| Line { op: "add", text: t.to_string() }));
    }
    out.extend(a[a.len() - suf..].iter().map(|t| Line { op: "eq", text: t.to_string() }));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ops(v: &[Line]) -> String {
        v.iter().map(|l| format!("{}{}", &l.op[..1], l.text)).collect::<Vec<_>>().join("|")
    }

    #[test]
    fn basic() {
        assert_eq!(ops(&diff_lines("a\nb\nc", "a\nx\nc")), "ea|db|ax|ec");
        assert_eq!(ops(&diff_lines("", "nuevo")), "anuevo");
        assert_eq!(ops(&diff_lines("igual", "igual")), "eigual");
        assert_eq!(ops(&diff_lines("a\nb\nc\nd", "b\nd\ne")), "da|eb|dc|ed|ae");
    }

    #[test]
    fn huge_falls_back() {
        let a: String = (0..3000).map(|i| format!("a{i}\n")).collect();
        let b: String = (0..3000).map(|i| format!("b{i}\n")).collect();
        let d = diff_lines(&a, &b);
        assert_eq!(d.len(), 6000);
        assert_eq!(d[0].op, "del");
        assert_eq!(d[5999].op, "add");
    }
}
