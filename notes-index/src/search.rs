//! BM25 (k1 = 1.2, b = 0.75) sobre título (pesa 3 veces) y texto, sin acentos ni mayúsculas, con coincidencia por prefijo en
//! la última palabra (mientras se escribe) y un fragmento alrededor de la primera coincidencia.
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Deserialize)]
pub struct Doc {
    pub id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub text: String,
}

#[derive(Deserialize)]
pub struct Request {
    pub query: String,
    pub docs: Vec<Doc>,
    #[serde(default = "default_limit")]
    pub limit: usize,
}

fn default_limit() -> usize {
    30
}

#[derive(Serialize, Debug)]
pub struct Hit {
    pub id: String,
    pub score: f64,
    pub snippet: String,
}

pub fn fold(c: char) -> char {
    match c {
        'á' | 'à' | 'ä' | 'â' | 'Á' | 'À' | 'Ä' | 'Â' => 'a',
        'é' | 'è' | 'ë' | 'ê' | 'É' | 'È' | 'Ë' | 'Ê' => 'e',
        'í' | 'ì' | 'ï' | 'î' | 'Í' | 'Ì' | 'Ï' | 'Î' => 'i',
        'ó' | 'ò' | 'ö' | 'ô' | 'Ó' | 'Ò' | 'Ö' | 'Ô' => 'o',
        'ú' | 'ù' | 'ü' | 'û' | 'Ú' | 'Ù' | 'Ü' | 'Û' => 'u',
        'ñ' | 'Ñ' => 'n',
        'ç' | 'Ç' => 'c',
        _ => c.to_lowercase().next().unwrap_or(c),
    }
}

pub fn tokens(s: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    for c in s.chars() {
        if c.is_alphanumeric() {
            cur.push(fold(c));
        } else if !cur.is_empty() {
            out.push(std::mem::take(&mut cur));
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

const K1: f64 = 1.2;
const B: f64 = 0.75;
const TITLE_WEIGHT: usize = 3;

pub fn search(req: &Request) -> Vec<Hit> {
    let q = tokens(&req.query);
    if q.is_empty() || req.docs.is_empty() {
        return vec![];
    }
    // Frecuencias por documento (el título cuenta TITLE_WEIGHT veces).
    let docs: Vec<HashMap<String, usize>> = req
        .docs
        .iter()
        .map(|d| {
            let mut tf: HashMap<String, usize> = HashMap::new();
            for t in tokens(&d.title) {
                *tf.entry(t).or_default() += TITLE_WEIGHT;
            }
            for t in tokens(&d.text) {
                *tf.entry(t).or_default() += 1;
            }
            tf
        })
        .collect();
    let lens: Vec<f64> = docs.iter().map(|tf| tf.values().sum::<usize>() as f64).collect();
    let avg = (lens.iter().sum::<f64>() / lens.len() as f64).max(1.0);
    let n = docs.len() as f64;
    let last = q.len() - 1;
    // Para cada término de la consulta: qué palabras del documento coinciden (exacta, o prefijo si es la última).
    let matches = |qi: usize, term: &str, word: &str| word == term || (qi == last && term.chars().count() >= 2 && word.starts_with(term));
    let mut hits: Vec<Hit> = Vec::new();
    for (i, tf) in docs.iter().enumerate() {
        let mut score = 0.0;
        let mut all = true;
        for (qi, term) in q.iter().enumerate() {
            let f: usize = tf.iter().filter(|(w, _)| matches(qi, term, w)).map(|(_, c)| *c).sum();
            if f == 0 {
                all = false;
                continue;
            }
            let df = docs.iter().filter(|d| d.keys().any(|w| matches(qi, term, w))).count() as f64;
            let idf = ((n - df + 0.5) / (df + 0.5) + 1.0).ln();
            let f = f as f64;
            score += idf * (f * (K1 + 1.0)) / (f + K1 * (1.0 - B + B * lens[i] / avg));
        }
        if score > 0.0 {
            if all {
                score *= 1.5; // todas las palabras presentes pesa más que una sola repetida
            }
            hits.push(Hit { id: req.docs[i].id.clone(), score: (score * 1000.0).round() / 1000.0, snippet: snippet(&req.docs[i].text, &q) });
        }
    }
    hits.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap().then_with(|| a.id.cmp(&b.id)));
    hits.truncate(req.limit.clamp(1, 200));
    hits
}

/// Fragmento de ~160 caracteres alrededor de la primera palabra que coincide, en texto plano y sin cortar palabras.
pub fn snippet(text: &str, q: &[String]) -> String {
    let chars: Vec<char> = text.chars().map(|c| if c == '\n' { ' ' } else { c }).collect();
    let folded: String = chars.iter().map(|&c| fold(c)).collect();
    let folded: Vec<char> = folded.chars().collect();
    let mut at = None;
    'outer: for i in 0..folded.len() {
        if i > 0 && folded[i - 1].is_alphanumeric() {
            continue;
        }
        for t in q {
            let tc: Vec<char> = t.chars().collect();
            if i + tc.len() <= folded.len() && folded[i..i + tc.len()] == tc[..] {
                at = Some(i);
                break 'outer;
            }
        }
    }
    let start = at.map(|i| i.saturating_sub(50)).unwrap_or(0);
    let mut s = start;
    while s > 0 && s < chars.len() && chars[s - 1].is_alphanumeric() {
        s -= 1;
    }
    let mut e = (s + 160).min(chars.len());
    while e < chars.len() && chars[e].is_alphanumeric() && e - s < 180 {
        e += 1;
    }
    let mut out: String = chars[s..e].iter().collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ");
    if s > 0 {
        out = format!("…{out}");
    }
    if e < chars.len() {
        out.push('…');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(id: &str, title: &str, text: &str) -> Doc {
        Doc { id: id.into(), title: title.into(), text: text.into() }
    }

    #[test]
    fn ranks_title_and_accents() {
        let req = Request {
            query: "reunion".into(),
            docs: vec![
                d("a", "Compras", "Leche y pan. Mencionar la reunión al final."),
                d("b", "Reunión semanal", "Temas de la reunión del lunes"),
                d("c", "Viaje", "Nada que ver"),
            ],
            limit: 10,
        };
        let h = search(&req);
        assert_eq!(h.len(), 2);
        assert_eq!(h[0].id, "b");
        assert!(h[1].snippet.contains("reunión"), "{}", h[1].snippet);
    }

    #[test]
    fn prefix_on_last_word_only() {
        let req = Request { query: "plan presu".into(), docs: vec![d("x", "Plan", "presupuesto 2027"), d("y", "", "plantas")], limit: 5 };
        let h = search(&req);
        assert_eq!(h[0].id, "x");
        assert!(h.iter().all(|h| h.id != "y"), "«plan» no es prefijo salvo en la última palabra");
    }

    #[test]
    fn idf_prefers_rare_terms() {
        let mut docs: Vec<Doc> = (0..10).map(|i| d(&format!("c{i}"), "", "código común")).collect();
        docs.push(d("rare", "", "código K7Q único"));
        let h = search(&Request { query: "código k7q".into(), docs, limit: 3 });
        assert_eq!(h[0].id, "rare");
    }

    #[test]
    fn snippet_window() {
        let long = format!("{} objetivo final {}", "palabra ".repeat(40), "cola ".repeat(40));
        let s = snippet(&long, &["objetivo".into()]);
        assert!(s.starts_with('…') && s.ends_with('…') && s.contains("objetivo"));
        assert!(s.chars().count() <= 185);
    }

    #[test]
    fn empty_query() {
        assert!(search(&Request { query: "  ¿? ".into(), docs: vec![d("a", "x", "y")], limit: 5 }).is_empty());
    }
}
