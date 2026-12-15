mod catalog;
mod codegen;
mod codegen_extra;
mod schema;

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use crate::catalog::build_specs;
use crate::codegen::render_indicator;
use crate::schema::{
    format_size, sha256_hex, CatalogEntry, CatalogManifest, Category, CategorySummary,
    IndicatorSpec,
};

fn validate_specs(specs: &[IndicatorSpec]) -> Result<(), String> {
    if specs.len() != 200 {
        return Err(format!("Expected exactly 200 library indicators, got {}", specs.len()));
    }
    let mut seen = HashSet::new();
    for spec in specs {
        if !spec.class_name.starts_with("Rcc")
            || !spec.class_name.chars().all(|c| c.is_ascii_alphanumeric())
        {
            return Err(format!("Invalid class name: {}", spec.class_name));
        }
        if !seen.insert(spec.class_name.clone()) {
            return Err(format!("Duplicate class name: {}", spec.class_name));
        }
        if spec.display_name.trim().is_empty() || spec.about.trim().is_empty() {
            return Err(format!("Empty metadata in {}", spec.class_name));
        }
        // Round-trip through serde_json to validate typed Serde schema fidelity.
        let encoded = serde_json::to_string(spec)
            .map_err(|e| format!("Serde serialize failed for {}: {}", spec.class_name, e))?;
        let decoded: IndicatorSpec = serde_json::from_str(&encoded)
            .map_err(|e| format!("Serde deserialize failed for {}: {}", spec.class_name, e))?;
        if decoded.class_name != spec.class_name {
            return Err(format!("Serde round-trip mismatch for {}", spec.class_name));
        }
    }
    Ok(())
}

fn check_cs_braces_and_safety(class_name: &str, code: &str) -> Result<(), String> {
    if !code.contains(&format!("public class {class_name} : Indicator")) {
        return Err(format!("{class_name}: missing Indicator class declaration"));
    }
    if !code.contains("protected override void OnBarUpdate()") {
        return Err(format!("{class_name}: missing OnBarUpdate"));
    }
    if !code.contains("#region NinjaScript generated code. Neither change nor remove.") {
        return Err(format!("{class_name}: missing NinjaScript generated code region"));
    }
    if code.contains("CreateOrder") || code.contains("SubmitOrderUnmanaged") {
        return Err(format!("{class_name}: chart indicator must never submit orders"));
    }
    let mut depth: i32 = 0;
    let mut in_str = false;
    let mut escape = false;
    for ch in code.chars() {
        if in_str {
            if escape {
                escape = false;
            } else if ch == '\\' {
                escape = true;
            } else if ch == '"' {
                in_str = false;
            }
            continue;
        }
        match ch {
            '"' => in_str = true,
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth < 0 {
                    return Err(format!("{class_name}: unbalanced closing brace"));
                }
            }
            _ => {}
        }
    }
    if depth != 0 {
        return Err(format!("{class_name}: unbalanced braces (depth={depth})"));
    }
    Ok(())
}

fn count_lines(raw: &str) -> usize {
    if raw.is_empty() {
        return 0;
    }
    let newlines = raw.bytes().filter(|&b| b == b'\n').count();
    if raw.ends_with('\n') {
        newlines
    } else {
        newlines + 1
    }
}

fn core_entry(
    nt8_dir: &Path,
    file: &str,
    class_name: &str,
    name: &str,
    about: &str,
    featured: bool,
    tags: &[&str],
) -> Result<CatalogEntry, String> {
    let path = nt8_dir.join(file);
    let raw = fs::read_to_string(&path)
        .map_err(|e| format!("Unable to read core script {}: {}", path.display(), e))?;
    let bytes = raw.len();
    Ok(CatalogEntry {
        file: file.to_string(),
        class_name: class_name.to_string(),
        name: name.to_string(),
        about: about.to_string(),
        category: if featured { "core".to_string() } else { "base_rcc".to_string() },
        category_label: if featured {
            "Panel principal".to_string()
        } else {
            "Base RCC".to_string()
        },
        featured,
        is_overlay: true,
        tags: tags.iter().map(|t| (*t).to_string()).collect(),
        lines: count_lines(&raw),
        bytes,
        size_label: format_size(bytes),
        sha256: sha256_hex(raw.as_bytes()),
    })
}

fn find_repo_root() -> PathBuf {
    let cwd = std::env::current_dir().expect("cwd");
    if cwd.join("ninjatrader8-page.php").is_file() {
        return cwd;
    }
    let parent2 = cwd.parent().and_then(|p| p.parent());
    if let Some(root) = parent2 {
        if root.join("ninjatrader8-page.php").is_file() {
            return root.to_path_buf();
        }
    }
    panic!("Run nt8-serde-catalog from repository root or tools/nt8-serde-catalog");
}

fn main() {
    let root = find_repo_root();
    let nt8_dir = root.join("ninjatrader8");
    let scripts_dir = nt8_dir.join("scripts");
    fs::create_dir_all(&scripts_dir).expect("create ninjatrader8/scripts");

    let specs = build_specs();
    validate_specs(&specs).expect("validate 200 specs via Serde");

    let mut entries = Vec::with_capacity(206);
    entries.push(
        core_entry(
            &nt8_dir,
            "TraderAssistant.cs",
            "TraderAssistant",
            "Trader Assistant",
            "Consola de riesgo sobre el gráfico: tamaño por porcentaje o fijo, stop, objetivo OCO, break even, trailing, límite diario, copytrading y diario CSV.",
            true,
            &["panel", "riesgo", "oco", "diario"],
        )
        .expect("core TraderAssistant"),
    );
    entries.push(
        core_entry(
            &nt8_dir,
            "PropGuardShield.cs",
            "PropGuardShield",
            "PropGuardShield",
            "Escudo de Trailing Drawdown dinámico (HWM), psicología operativa anti-overtrading/anti-revenge con Cooldown, regla de consistencia, horario, filtro de noticias (CPI/FOMC/NFP) y auditoría CSV.",
            true,
            &["panel", "propfirm", "drawdown", "psicologia", "consistencia", "noticias"],
        )
        .expect("core PropGuardShield"),
    );
    entries.push(
        core_entry(
            &nt8_dir,
            "TraderAssistantV2.cs",
            "TraderAssistantV2",
            "Trader Assistant V2",
            "Panel oscuro tipo Chart Trader con autorización por sesión y ventana de confirmación en cada orden, stop/objetivo por ATR, break even, trailing, filtros de volatilidad y sesión, reloj de mercados y diario con sugerencias aprobadas por ti.",
            true,
            &["panel", "confirmacion", "atr", "diario"],
        )
        .expect("core TraderAssistantV2"),
    );
    entries.push(
        core_entry(
            &nt8_dir,
            "RccPriorDay.cs",
            "RccPriorDay",
            "RCC Día previo",
            "Dibuja el máximo, el mínimo y el cierre del día anterior.",
            false,
            &["niveles", "diaprevio", "overlay"],
        )
        .expect("core RccPriorDay"),
    );
    entries.push(
        core_entry(
            &nt8_dir,
            "RccApertura.cs",
            "RccApertura",
            "RCC Apertura",
            "Dibuja el precio de apertura de la sesión.",
            false,
            &["apertura", "sesion", "overlay"],
        )
        .expect("core RccApertura"),
    );
    entries.push(
        core_entry(
            &nt8_dir,
            "RccContratos.cs",
            "RccContratos",
            "RCC Contratos",
            "Escribe cuántos contratos caben en el riesgo, con el valor del punto del instrumento.",
            false,
            &["riesgo", "contratos", "sizing"],
        )
        .expect("core RccContratos"),
    );

    for spec in &specs {
        let code = render_indicator(spec);
        check_cs_braces_and_safety(&spec.class_name, &code)
            .unwrap_or_else(|err| panic!("Validation failed: {err}"));
        let file_name = format!("{}.cs", spec.class_name);
        let out_path = scripts_dir.join(&file_name);
        fs::write(&out_path, &code)
            .unwrap_or_else(|e| panic!("Write failed for {}: {}", out_path.display(), e));
        let bytes = code.len();
        entries.push(CatalogEntry {
            file: file_name,
            class_name: spec.class_name.clone(),
            name: spec.display_name.clone(),
            about: spec.about.clone(),
            category: spec.category.key().to_string(),
            category_label: spec.category.label_es().to_string(),
            featured: false,
            is_overlay: spec.is_overlay,
            tags: spec.tags.clone(),
            lines: count_lines(&code),
            bytes,
            size_label: format_size(bytes),
            sha256: sha256_hex(code.as_bytes()),
        });
    }

    let mut categories = vec![
        CategorySummary {
            key: "core".into(),
            label: "Panel principal".into(),
            count: entries.iter().filter(|e| e.category == "core").count(),
        },
        CategorySummary {
            key: "base_rcc".into(),
            label: "Base RCC".into(),
            count: entries.iter().filter(|e| e.category == "base_rcc").count(),
        },
    ];
    for cat in Category::all() {
        let key = cat.key();
        categories.push(CategorySummary {
            key: key.to_string(),
            label: cat.label_es().to_string(),
            count: entries.iter().filter(|e| e.category == key).count(),
        });
    }

    let manifest = CatalogManifest {
        schema_version: 1,
        generator: "tools/nt8-serde-catalog (Rust + serde-rs/serde)".into(),
        serde_repo: "https://github.com/serde-rs/serde.git".into(),
        total_scripts: entries.len(),
        library_scripts: specs.len(),
        categories,
        scripts: entries,
    };

    let json = serde_json::to_string_pretty(&manifest).expect("serialize manifest");
    // Verify the emitted JSON parses back cleanly via Serde.
    let parsed: CatalogManifest = serde_json::from_str(&json).expect("deserialize manifest");
    assert_eq!(parsed.total_scripts, 206);
    assert_eq!(parsed.library_scripts, 200);

    let catalog_path = nt8_dir.join("scripts-catalog.json");
    fs::write(&catalog_path, format!("{json}\n")).expect("write scripts-catalog.json");
    println!(
        "OK nt8-serde-catalog: generated {} scripts into {} and wrote {} ({} total)",
        parsed.library_scripts,
        scripts_dir.display(),
        catalog_path.display(),
        parsed.total_scripts
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_and_validates_all_200_scripts() {
        let specs = build_specs();
        validate_specs(&specs).expect("200 specs valid");
        for cat in Category::all() {
            let count = specs.iter().filter(|s| s.category == *cat).count();
            assert_eq!(count, 20, "Category {:?} must have 20 scripts", cat);
        }
        for spec in &specs {
            let code = render_indicator(spec);
            check_cs_braces_and_safety(&spec.class_name, &code)
                .unwrap_or_else(|e| panic!("Invalid C# for {}: {}", spec.class_name, e));
            assert!(
                code.contains("namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns")
                    && code.contains("namespace NinjaTrader.NinjaScript.Strategies"),
                "{} must emit canonical MarketAnalyzerColumns and Strategies regions",
                spec.class_name
            );
            assert!(
                !code.contains("public enum "),
                "{} must not declare enums inside NinjaTrader.NinjaScript.Indicators",
                spec.class_name
            );
            if let Some(on_bar) = code.split("protected override void OnBarUpdate()").nth(1) {
                let on_bar_body = on_bar.split("#region NinjaScript generated code").next().unwrap_or(on_bar);
                assert!(
                    !on_bar_body.contains("new SolidColorBrush"),
                    "{} must not allocate unfrozen SolidColorBrush inside OnBarUpdate",
                    spec.class_name
                );
            }
            if code.contains("new SolidColorBrush") {
                assert!(
                    code.contains(".Freeze();"),
                    "{} must call .Freeze() on SolidColorBrush instances",
                    spec.class_name
                );
            }
            assert!(
                code.contains("public bool MostrarGuia { get; set; }")
                    && code.contains("card.Resources[typeof(TextBlock)] = textStyle;")
                    && code.contains("UserControlCollection.Add(guideCard);")
                    && code.contains("UserControlCollection.Remove(guideCard);")
                    && code.contains("State == State.Historical")
                    && code.contains("State == State.Terminated")
                    && !code.contains("Draw.TextFixed("),
                "{} must render dark-skin-proof WPF white/black card with clean lifecycle and no legacy Draw.TextFixed",
                spec.class_name
            );
            assert!(
                !code.contains("AddPlot(Brushes.") && !code.contains("new Stroke(Brushes.Black,"),
                "{} must use crisp 2px+ high-contrast Strokes for all plots",
                spec.class_name
            );
        }
    }

    #[test]
    fn sha256_matches_standard_vector() {
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
}
