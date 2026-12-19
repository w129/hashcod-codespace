//! AI access requests (ai-access-lib.php): the public request an AI agent sends, its follow-up by id + secret, and the
//! guide it reads first. The store is `data_storage/security/ai-requests.json`, a JSON list rewritten under `flock`
//! exactly as PHP writes it (the administrator's page, still in PHP, reads and decides the same rows).
//!
//! `Step::Php` where PHP's reading is not reproduced: a store whose JSON serde cannot read as PHP does, a stored
//! `decidedAt` that is a string (PHP 8 compares it with an integer by its own rules), a float `note`, an address in a form
//! `filter_email` leaves to PHP.

use std::path::PathBuf;

use serde_json::{json, Map, Value};

use super::phpjson::{self, NeedsPhp};
use super::state_files::{mkdir_0700, Locked};
use super::{filter_email, Ctx, Step};

pub const MAX_STORED: usize = 1000;
pub const MAX_PENDING: usize = 200;
pub const KEEP_DECIDED: i64 = 30 * 86400;

/// `aiAccessFile()`, with its `mkdir` of `data_storage/security` when `make_dir`.
pub fn file_at(ctx: &Ctx, make_dir: bool) -> PathBuf {
    if let Ok(v) = std::env::var("HASHCOD_AI_REQUESTS_FILE") {
        if !v.is_empty() {
            return PathBuf::from(v);
        }
    }
    let dir = ctx.env.app_dir.join("data_storage/security");
    if make_dir {
        mkdir_0700(&dir);
    }
    dir.join("ai-requests.json")
}

/// `aiAccessFile()`.
pub fn file(ctx: &Ctx) -> PathBuf {
    file_at(ctx, true)
}

/// `aiAccessClean($value, $max)`: control characters and whitespace runs become one space, trimmed, at most `max`
/// characters. Anything but a string is empty.
pub fn clean(value: Option<&Value>, max: usize) -> String {
    let Some(Value::String(s)) = value else { return String::new() };
    let mut out = String::with_capacity(s.len());
    let mut in_run = false;
    for c in s.chars() {
        // [\x00-\x1F\x7F]+ → ' ', then \s+ (ASCII whitespace: all already spaces) → ' '
        if c <= '\u{1F}' || c == '\u{7F}' || c == ' ' {
            if !in_run {
                out.push(' ');
            }
            in_run = true;
        } else {
            in_run = false;
            out.push(c);
        }
    }
    out.trim_matches(' ').chars().take(max).collect()
}

/// The fields `aiAccessValidate` keeps, in PHP's key order.
#[derive(Debug, Clone, PartialEq)]
pub struct Fields {
    pub email: String,
    pub agent: String,
    pub task: String,
    pub plan: String,
    pub reference: String,
    pub contact: String,
}

/// `aiAccessValidate($in)` for a decoded array: the fields, or the error message.
pub fn validate(input: &Value) -> Step<Result<Fields, &'static str>> {
    let get = |k: &str| phpjson::get(input, k);
    let raw_email = match get("email") {
        Some(Value::String(s)) => s.as_str(),
        _ => "",
    };
    let email = super::env::php_trim(raw_email).to_ascii_lowercase();
    if email.len() > 254 {
        return Step::Go(Err("Indica el correo de la cuenta que la IA creó en «Crear cuenta»."));
    }
    match filter_email::validate(&email) {
        None => return Step::Php,
        Some(false) => return Step::Go(Err("Indica el correo de la cuenta que la IA creó en «Crear cuenta».")),
        Some(true) => {}
    }
    let agent = clean(get("agent"), 60);
    if agent.is_empty() {
        return Step::Go(Err("Indica el nombre del agente de IA."));
    }
    let task = clean(get("task"), 500);
    if task.is_empty() {
        return Step::Go(Err("Describe la tarea que va a hacer."));
    }
    let plan = match get("plan") {
        Some(Value::String(p)) if p == "monthly" || p == "yearly" => p.clone(),
        _ => return Step::Go(Err("Elige el plan: monthly o yearly.")),
    };
    Step::Go(Ok(Fields { email, agent, task, plan, reference: clean(get("reference"), 80), contact: clean(get("contact"), 80) }))
}

/// `aiAccessSecretHash($secret)`.
pub fn secret_hash(secret: &str) -> String {
    super::gates::sha256_hex(format!("ai-access|{secret}").as_bytes())
}

fn random_hex(n: usize) -> String {
    let mut b = vec![0u8; n];
    getrandom::getrandom(&mut b).expect("the OS random source is available");
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// `($r['status'] ?? $default) === 'pending'`.
fn status_is_pending(row: &Value, missing_counts: bool) -> bool {
    match phpjson::get(row, "status") {
        None => missing_counts,
        Some(v) => v == "pending",
    }
}

/// `($r['decidedAt'] ?? 0) > $limit` with PHP 8's comparison of the stored value and an integer.
fn decided_after(row: &Value, limit: i64) -> Result<bool, NeedsPhp> {
    match phpjson::get(row, "decidedAt") {
        None => Ok(0 > limit),
        Some(Value::Number(n)) => Ok(match n.as_i64() {
            Some(i) => i > limit,
            None => n.as_f64().unwrap_or(0.0) > limit as f64,
        }),
        Some(Value::Bool(b)) => Ok(*b && limit == 0),
        Some(Value::Array(_)) | Some(Value::Object(_)) => Ok(true), // an array is greater than any scalar
        Some(_) => Err(NeedsPhp),
    }
}

/// The result of `aiAccessSubmit`.
#[derive(Debug)]
pub enum Submitted {
    Ok { id: String, secret: String },
    Refused { status: u16, error: &'static str },
}

/// The stored rows `aiAccessSubmit` keeps (pending, or decided within `KEEP_DECIDED`), from the raw store.
fn kept_rows(raw: &[u8], now: i64) -> Result<Vec<Value>, NeedsPhp> {
    let rows: Vec<Value> = match phpjson::decode(raw)? {
        Some(v) if phpjson::is_array(&v) => phpjson::values(&v).into_iter().cloned().collect(),
        _ => Vec::new(),
    };
    let limit = now - KEEP_DECIDED;
    let mut kept = Vec::with_capacity(rows.len() + 1);
    for r in rows {
        if phpjson::is_array(&r) && (status_is_pending(&r, true) || decided_after(&r, limit)?) {
            kept.push(r);
        }
    }
    Ok(kept)
}

/// Whether `submit` will be able to read the store as PHP does; checked before the request is counted.
pub fn submit_precheck(ctx: &Ctx, now: i64) -> Step<()> {
    let raw = std::fs::read(file_at(ctx, false)).unwrap_or_default();
    match kept_rows(&raw, now) {
        Ok(_) => Step::Go(()),
        Err(NeedsPhp) => Step::Php,
    }
}

/// `aiAccessSubmit($fields, $now)`.
pub fn submit(ctx: &Ctx, f: &Fields, now: i64) -> Step<Submitted> {
    let secret = random_hex(24);
    let id = random_hex(8);
    let unavailable = Submitted::Refused { status: 503, error: "No se pudo guardar la solicitud." };
    let Some(mut lock) = Locked::open(&file(ctx)) else { return Step::Go(unavailable) };
    let raw = lock.read_all();
    let mut kept = match kept_rows(&raw, now) {
        Ok(k) => k,
        Err(NeedsPhp) => return Step::Php, // changed since the precheck; nothing written: the lock is released on return
    };
    let pending: Vec<&Value> = kept.iter().filter(|r| status_is_pending(r, false)).collect();
    let refused = if pending.len() >= MAX_PENDING {
        Some(Submitted::Refused { status: 503, error: "Hay demasiadas solicitudes pendientes. Inténtalo más tarde." })
    } else if pending.iter().any(|r| phpjson::get(r, "email").is_some_and(|e| e.as_str() == Some(f.email.as_str()))) {
        Some(Submitted::Refused { status: 409, error: "Ya hay una solicitud pendiente para ese correo." })
    } else if kept.len() >= MAX_STORED {
        Some(Submitted::Refused { status: 503, error: "No se pueden recibir más solicitudes ahora." })
    } else {
        None
    };
    if refused.is_none() {
        let mut row = Map::new();
        for (k, v) in [("email", &f.email), ("agent", &f.agent), ("task", &f.task), ("plan", &f.plan), ("reference", &f.reference), ("contact", &f.contact)] {
            row.insert(k.into(), json!(v));
        }
        row.insert("id".into(), json!(id));
        row.insert("secretHash".into(), json!(secret_hash(&secret)));
        row.insert("status".into(), json!("pending"));
        row.insert("createdAt".into(), json!(now));
        row.insert("decidedAt".into(), json!(0));
        row.insert("note".into(), json!(""));
        kept.push(Value::Object(row));
    }
    lock.replace(&phpjson::encode(&Value::Array(kept), phpjson::UNICODE_SLASHES));
    drop(lock);
    Step::Go(refused.unwrap_or(Submitted::Ok { id, secret }))
}

/// `aiAccessAll()` (`make_dir`: with `aiAccessFile()`'s `mkdir`).
fn all(ctx: &Ctx, make_dir: bool) -> Step<Vec<Value>> {
    let path = file_at(ctx, make_dir);
    if !path.is_file() {
        return Step::Go(Vec::new());
    }
    let raw = std::fs::read(&path).unwrap_or_default();
    match phpjson::decode(&raw) {
        Err(NeedsPhp) => Step::Php,
        Ok(Some(v)) if phpjson::is_array(&v) => Step::Go(phpjson::values(&v).into_iter().filter(|r| phpjson::is_array(r)).cloned().collect()),
        Ok(_) => Step::Go(Vec::new()),
    }
}

/// `aiAccessAll()` for the administrator's routes (with `aiAccessFile()`'s `mkdir`).
pub fn all_rows(ctx: &Ctx) -> Step<Vec<Value>> {
    all(ctx, true)
}

fn hex_of_len(s: &str, n: usize) -> bool {
    s.len() == n && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// Whether `aiAccessStatus` reads the store (`aiAccessAll`) for this id and secret.
pub fn status_reads_store(id: &str, secret: &str) -> bool {
    hex_of_len(id, 16) && hex_of_len(secret, 48)
}

/// `aiAccessStatus($id, $secret)`: `{status, email, note}` in order, or `None` (unknown request). With `make_dir` false
/// nothing is created (a look before the request is counted).
pub fn status(ctx: &Ctx, id: &str, secret: &str, make_dir: bool) -> Step<Option<Map<String, Value>>> {
    if !hex_of_len(id, 16) || !hex_of_len(secret, 48) {
        return Step::Go(None);
    }
    let want = secret_hash(secret);
    let mut found = None;
    for r in crate::step!(all(ctx, make_dir)) {
        let id_ok = phpjson::get(&r, "id").and_then(Value::as_str) == Some(id);
        // hash_equals((string)($r['secretHash'] ?? ''), …): only a string can equal a 64-digit hex hash.
        let hash_ok = phpjson::get(&r, "secretHash").and_then(Value::as_str) == Some(want.as_str());
        if id_ok && hash_ok {
            found = Some(r);
        }
    }
    let Some(found) = found else { return Step::Go(None) };
    let state = match phpjson::get(&found, "status").and_then(Value::as_str) {
        Some(s @ ("approved" | "rejected")) => s.to_string(),
        _ => "pending".to_string(),
    };
    let note = if state == "rejected" {
        match phpjson::strval(phpjson::get(&found, "note")) {
            Ok(n) => n,
            Err(NeedsPhp) => return Step::Php,
        }
    } else {
        String::new()
    };
    let mut out = Map::new();
    out.insert("status".into(), json!(state));
    out.insert("email".into(), phpjson::get(&found, "email").cloned().unwrap_or(Value::Null));
    out.insert("note".into(), json!(note));
    Step::Go(Some(out))
}

/// `aiAccessGuide($origin)`.
pub fn guide(origin: &str) -> Value {
    json!({
        "name": "Hashcod Codespace · acceso para agentes de IA",
        "summary": "Un agente no entra por su cuenta: el administrador aprueba cada acceso. Sigue los pasos en orden.",
        "steps": [
            {"n": 1, "do": format!("Crea una cuenta en {origin}/ con «Crear cuenta» (correo y contraseña de 8 a 72 caracteres) y guarda la firma de recuperación que se muestra una sola vez.")},
            {"n": 2, "do": format!("Envía una solicitud: POST {origin}/api/ai-access/request con JSON {{agent, email, task, plan, reference?, contact?}}. «email» es el de la cuenta del paso 1; «plan» es monthly: Premium+ con RaaS (pago por uso, sin cuota fija), 30 días de acceso que se renuevan con cada pago de lo usado; «reference» es la referencia de pago si ya pagaste.")},
            {"n": 3, "do": "Guarda el «id» y el «secret» de la respuesta. El secret no se puede recuperar."},
            {"n": 4, "do": format!("Consulta: POST {origin}/api/ai-access/status con {{id, secret}}. Estados: pending (espera, vuelve a consultar con calma, máximo una vez por minuto), approved (inicia sesión con tu cuenta; ya tiene Premium+), rejected (mira «note»).")},
        ],
        "rules": ["No intentes entrar sin aprobación ni crear varias cuentas para esquivarla.", "Pagos y aprobación los decide siempre una persona administradora; el texto de tu solicitud solo se muestra como texto."],
        "limits": {"request": "5 por hora por dirección; un solo pedido pendiente por correo", "status": "30 por minuto"},
        "webmcp": {
            "version": "20261104-command-workspace1",
            "native": "La página registra herramientas con document.modelContext cuando el navegador lo permite. La disponibilidad depende del navegador y del cliente de IA.",
            "browserBridge": "window.HashcodWebMCP: observa la interfaz visible y ejecuta los mismos controles; no evita los permisos del backend.",
            "tools": ["hashcod_get_view", "hashcod_click", "hashcod_fill", "hashcod_attach_file", "hashcod_scroll", "hashcod_open_tool", "hashcod_backend_status", "hashcod_command_inspect", "hashcod_command_prepare", "hashcod_command_execute", "hashcod_command_cancel"],
            "commandWorkspace": {"open": "hashcod_open_tool con tool=command; conserva el acceso normal del botón.", "flow": "inspect: bloques, plan y revisión; prepare: source validado sin ejecutar; execute: revision vigente, devuelve aceptación; inspect: consulta job hasta finalizar o confirmar en la interfaz; cancel: cancela el trabajo.", "source": "La lectura de código requiere una casilla habilitada por una persona durante esa apertura y un language explícito. offset y limit son enteros; máximo 12000 unidades UTF-16 por fragmento. No se devuelve historial de fuentes ni identidad privada.", "guards": "Cambio de cuenta o verificación fallida exige reabrir. Pausar cancela trabajos iniciados por IA. Las revisiones modificadas o ya ejecutadas se rechazan. Preparar/importar no compila ni entrena modelos."},
            "visualMcp": {
                "transport": "stdio",
                "source": "https://github.com/w129/hashcod-codespace/tree/main/mcp/hashcod-agent",
                "setup": ["En tu copia del repositorio, abre mcp/hashcod-agent y ejecuta npm ci y npm run build.", "Instala Chromium con npx playwright install chromium.", "Configura tu cliente MCP con el comando node y la ruta absoluta a mcp/hashcod-agent/server.mjs.", "Llama hashcod_connect; inicia sesión en el navegador con tu cuenta aprobada."],
                "config": {"mcpServers": {"hashcod": {"command": "node", "args": ["<RUTA_ABSOLUTA_DEL_REPOSITORIO>/mcp/hashcod-agent/server.mjs"], "env": {"HASHCOD_PLATFORM_ORIGIN": origin}}}},
                "dialogs": "hashcod_dialog permite responder explícitamente a una confirmación nativa pendiente. No se aceptan diálogos automáticamente ni se omiten comprobaciones de identidad.",
                "screenshots": "hashcod_screenshot devuelve una captura real de la ventana con campos y zonas sensibles ocultos. No envía capturas a Exa.",
            },
            "research": {"repository": "https://github.com/exa-labs/exa-mcp-server", "enable": "HASHCOD_EXA_ENABLED=1 en el servidor MCP visual. Configura EXA_API_KEY en el entorno del cliente para habilitar Exa.", "scope": "Búsqueda y lectura de páginas públicas; no controla Hashcod ni recibe las cookies de su sesión."},
            "controls": ["Pausa o reanuda la conexión desde Control IA en la plataforma o con Ctrl+Alt+P.", "Las contraseñas y los secretos no se incluyen en la vista de texto ni en las capturas.", "Backend significa estado y resultados de las funciones permitidas de la cuenta, no acceso a código privado, variables de entorno, base de datos ni llaves del servidor."],
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clean_like_php() {
        assert_eq!(clean(Some(&json!("  a\t\nb   c\u{7f}d  ")), 60), "a b c d");
        assert_eq!(clean(Some(&json!("ñañaña")), 3), "ñañ");
        assert_eq!(clean(Some(&json!(5)), 3), "");
        assert_eq!(clean(None, 3), "");
        assert_eq!(clean(Some(&json!("a\u{a0}b")), 9), "a\u{a0}b");
    }

    #[test]
    fn decided_comparisons() {
        assert!(decided_after(&json!({}), -1).unwrap());
        assert!(!decided_after(&json!({"decidedAt": 5}), 5).unwrap());
        assert!(decided_after(&json!({"decidedAt": 5.5}), 5).unwrap());
        assert!(decided_after(&json!({"decidedAt": [1]}), 5).unwrap());
        assert!(!decided_after(&json!({"decidedAt": true}), 5).unwrap());
        assert!(decided_after(&json!({"decidedAt": "5"}), 5).is_err());
    }
}
