//! hashcod-notes-index: lo ejecuta el motor de Notas (notes-engine) con la entrada por stdin y la respuesta en JSON por stdout.
//!   search     {"query": "...", "docs": [{"id","title","text"}], "limit": 30}  → [{"id","score","snippet"}]
//!   diff       {"a": "...", "b": "..."}                                       → [{"op": "eq|add|del", "text"}]
//!   md2blocks  Markdown                                                       → [bloques del editor]
use std::io::{self, Read, Write};

mod diff;
mod markdown;
mod search;

fn main() {
    let cmd = std::env::args().nth(1).unwrap_or_default();
    let mut input = String::new();
    if let Err(e) = io::stdin().take(8 << 20).read_to_string(&mut input) {
        eprintln!("entrada: {e}");
        std::process::exit(2);
    }
    let out = match cmd.as_str() {
        "search" => serde_json::from_str::<search::Request>(&input)
            .map_err(|e| e.to_string())
            .map(|r| serde_json::to_string(&search::search(&r)).unwrap()),
        "diff" => serde_json::from_str::<diff::Request>(&input)
            .map_err(|e| e.to_string())
            .map(|r| serde_json::to_string(&diff::diff_lines(&r.a, &r.b)).unwrap()),
        "md2blocks" => Ok(serde_json::to_string(&markdown::to_blocks(&input)).unwrap()),
        _ => Err("uso: hashcod-notes-index search|diff|md2blocks < entrada".to_string()),
    };
    match out {
        Ok(json) => {
            let _ = io::stdout().write_all(json.as_bytes());
        }
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(2);
        }
    }
}
