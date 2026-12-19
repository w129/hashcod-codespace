//! `/servidor/*` and `/denunciar` (hashcod-nodes-install.php, docs/SERVERS.md): the public installers of Hashcod servers
//! (they carry only the platform address and a one-time pairing code), the files of the agent they download, and the
//! public abuse-report form.
//!
//! router.php serves them right after the `/api/vpn-gate` check, before the VPN gate and every later step: the handler
//! runs the steps before that point itself (`routes::self_prelude`): the isolated hosts and TRACE. Files are read from
//! the app directory (`local-agent/`), as PHP reads them.
//!
//! Left to PHP: a query string with array keys (PHP's `(string)` of an array), and a platform domain setting only PHP's
//! `secretGet` reads (the shared store).

use base64::Engine;

use super::{Fut, Route};
use crate::core::ussd_webhook::query_unusual;
use crate::core::{auth, gates, Ctx, Reply, Step};
use crate::{step, State};

/// `HNI_AGENT_FILES`.
const AGENT_FILES: [&str; 7] = ["agent.js", "node-link.js", "gateway.js", "tunnel.js", "package.json", "terminal-server.js", "package-lock.json"];

/// `HNODES_ALPHABET`.
const ALPHABET: &[u8] = b"23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/// `HNODES_REPORT_REASONS`.
const REASONS: [(&str, &str); 7] = [
    ("phishing", "Suplantación o robo de datos"), ("malware", "Virus o software malicioso"), ("scam", "Estafa o fraude"),
    ("illegal", "Contenido ilegal"), ("copyright", "Derechos de autor"), ("spam", "Spam"), ("other", "Otro motivo"),
];

/// Extensions Caddy serves itself as static files (its `@static` matcher), except under `/servidor/*`.
const CADDY_STATIC: [&str; 16] = [".css", ".js", ".mjs", ".svg", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".woff", ".woff2", ".wasm", ".ttf", ".map", ".webmanifest"];

pub fn route_for(path: &str) -> Option<Route> {
    if path.starts_with("//") {
        return None;
    }
    let sync = gates::sync_path(path);
    let lower = path.to_ascii_lowercase();
    // Under /l8/servidor/… Caddy answers static extensions itself (its exception is /servidor/* only).
    if sync.starts_with("/servidor/") && !path.starts_with("/servidor/") && CADDY_STATIC.iter().any(|e| lower.ends_with(e)) {
        return None;
    }
    (sync.starts_with("/servidor/") || sync == "/denunciar").then_some(Route { handler, max_body: 65536 })
}

pub fn self_prelude(path: &str) -> bool {
    route_for(path).is_some()
}

fn handler<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        let head = ctx.method.as_str() == "HEAD";
        let cut = |mut r: Reply| {
            // PHP's built-in server sends no body to HEAD.
            if head {
                r.body.clear();
            }
            r
        };
        match serve(ctx) {
            Step::Go(r) => Step::Go(cut(r)),
            Step::Halt(r) => Step::Halt(cut(r)),
            Step::Php => Step::Php,
        }
    })
}

pub(crate) fn serve(ctx: &mut Ctx) -> Step<Reply> {
    step!(gates::project_hosts(ctx));
    if ctx.path.starts_with("//") {
        return Step::Php;
    }
    if let Some(reply) = gates::trace(ctx) {
        return Step::Halt(reply);
    }
    if query_unusual(&ctx.query) {
        return Step::Php;
    }
    let path = gates::sync_path(&ctx.path);
    if path == "/denunciar" {
        return report_page(ctx);
    }
    if ctx.method.as_str() != "GET" {
        return Step::Go(send(ctx, 405, b"M\xc3\xa9todo no permitido\n".to_vec(), "text/plain; charset=utf-8", None));
    }
    let code = normalize_code(&ctx.get("code").unwrap_or_default());
    let template = |ctx: &mut Ctx, file: &str, code: &str| {
        let body = std::fs::read(ctx.env.app_dir.join("local-agent/install").join(file)).unwrap_or_default();
        let origin = origin(ctx);
        send(ctx, 200, strtr(&body, &origin, code), "text/plain; charset=utf-8", None)
    };
    let reply = match path.as_str() {
        "/servidor/instalar.ps1" => template(ctx, "install.ps1", &code),
        "/servidor/instalar.sh" => template(ctx, "install.sh", &code),
        "/servidor/terminal.ps1" => template(ctx, "terminal.ps1", ""),
        "/servidor/terminal.sh" => template(ctx, "terminal.sh", ""),
        "/servidor/desinstalar.ps1" => template(ctx, "uninstall.ps1", ""),
        "/servidor/desinstalar.sh" => template(ctx, "uninstall.sh", ""),
        "/servidor/instalar.cmd" => {
            let url = format!("{}/servidor/instalar.ps1{}", origin(ctx), if code.is_empty() { String::new() } else { format!("?code={code}") });
            let repair = ctx.get("repair").as_deref() == Some("1") && code.is_empty();
            let cmd = format!(
                "@echo off\r\nchcp 65001 >nul\r\ntitle {} servidor Hashcod\r\necho {} el servidor de Hashcod en este equipo...\r\npowershell -NoProfile -ExecutionPolicy Bypass -Command \"irm '{url}' | iex\"\r\necho.\r\npause\r\n",
                if repair { "Reparar" } else { "Instalador del" },
                if repair { "Reparando" } else { "Instalando" },
            );
            let name = if repair { "Reparar-servidor-Hashcod.cmd" } else { "Instalar-servidor-Hashcod.cmd" };
            send(ctx, 200, cmd.into_bytes(), "application/octet-stream", Some(name))
        }
        _ => {
            let file = path.strip_prefix("/servidor/agente/").filter(|f| !f.is_empty() && f.bytes().all(|b| b.is_ascii_lowercase() || b == b'.' || b == b'-'));
            match file.filter(|f| AGENT_FILES.contains(f)) {
                Some(f) => {
                    let body = std::fs::read(ctx.env.app_dir.join("local-agent").join(f)).unwrap_or_default();
                    let kind = if f.ends_with(".json") { "application/json; charset=utf-8" } else { "text/javascript; charset=utf-8" };
                    send(ctx, 200, body, kind, None)
                }
                None => send(ctx, 404, b"No encontrado\n".to_vec(), "text/plain; charset=utf-8", None),
            }
        }
    };
    Step::Go(reply)
}

/// `hniSend($body, $type, $download)` (after any `http_response_code`).
fn send(ctx: &mut Ctx, status: u16, body: Vec<u8>, kind: &str, download: Option<&str>) -> Reply {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.header("Content-Type", kind);
    r.header("Cache-Control", "no-store");
    r.header("X-Content-Type-Options", "nosniff");
    r.header("X-Robots-Tag", "noindex");
    if let Some(name) = download {
        r.header("Content-Disposition", format!("attachment; filename=\"{name}\""));
    }
    r.header("Content-Length", body.len().to_string());
    r.body = body;
    r
}

/// `hnodesNormalizeCode($raw)`.
fn normalize_code(raw: &str) -> String {
    let mut c: String = raw.chars().filter(char::is_ascii_alphanumeric).collect::<String>().to_ascii_uppercase();
    if c.starts_with("HCN") {
        c = c[3..].to_string();
    }
    if c.len() == 8 && c.bytes().all(|b| ALPHABET.contains(&b)) {
        format!("HCN-{}-{}", &c[..4], &c[4..])
    } else {
        String::new()
    }
}

/// `hniOrigin()`.
fn origin(ctx: &Ctx) -> String {
    let mut host = gates::server_var(ctx, "HTTP_HOST").unwrap_or_default().to_lowercase();
    let (name, port) = match host.rsplit_once(':') {
        Some((n, p)) if !p.is_empty() && p.len() <= 5 && p.bytes().all(|b| b.is_ascii_digit()) => (n.to_string(), Some(p.to_string())),
        _ => (host.clone(), None),
    };
    let valid = !name.is_empty() && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'-');
    if !valid {
        host = "hashcodcodespace.dev".into();
    }
    let (n, p) = match host.split_once(':') {
        Some((n, p)) => (n.to_string(), Some(p)),
        None => (host.clone(), None),
    };
    let loopback = (n == "127.0.0.1" || n == "localhost") && p.map_or(true, |p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()));
    let _ = port;
    format!("{}{host}", if auth::is_https(ctx) || !loopback { "https://" } else { "http://" })
}

/// `strtr($body, ['__PLATFORM__' => $origin, '__CODE__' => $code])`: one pass, the longer key first at each place.
fn strtr(body: &[u8], origin: &str, code: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(body.len() + 64);
    let mut i = 0;
    while i < body.len() {
        if body[i..].starts_with(b"__PLATFORM__") {
            out.extend_from_slice(origin.as_bytes());
            i += 12;
        } else if body[i..].starts_with(b"__CODE__") {
            out.extend_from_slice(code.as_bytes());
            i += 8;
        } else {
            out.push(body[i]);
            i += 1;
        }
    }
    out
}

/// `htmlspecialchars($v, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8')`.
fn esc(v: &str) -> String {
    let mut out = String::with_capacity(v.len());
    for c in v.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#039;"),
            _ => out.push(c),
        }
    }
    out
}

/// `preg_match('/^<class>{min,max}$/', $v)` without `/D`: the class may be followed by one final newline.
fn matches_class(v: &str, min: usize, max: usize, class: impl Fn(u8) -> bool) -> bool {
    let core = v.strip_suffix('\n').unwrap_or(v);
    (min..=max).contains(&core.len()) && core.bytes().all(class)
}

/// `hncfDomain()`.
fn domain(ctx: &Ctx) -> Step<String> {
    let Ok(secret) = ctx.env.secret("HASHCOD_NODES_DOMAIN") else { return Step::Php };
    let v = if secret.is_empty() { std::env::var("HASHCOD_NODES_DOMAIN").unwrap_or_default() } else { secret };
    let d = crate::core::ussd_webhook::trim(&v).to_lowercase();
    let label = |l: &str| !l.is_empty() && l.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    let parts: Vec<&str> = d.split('.').collect();
    Step::Go(if parts.len() >= 2 && parts.iter().all(|l| label(l)) { d } else { "hashcodcodespace.dev".into() })
}

/// `hniReportPage()`.
fn report_page(ctx: &mut Ctx) -> Step<Reply> {
    let mut raw = [0u8; 16];
    getrandom::getrandom(&mut raw).expect("the OS random source is available");
    let nonce = base64::engine::general_purpose::STANDARD.encode(raw);
    let domain = step!(domain(ctx));
    let s = ctx.get("s");
    let number: i64 = match &s {
        Some(v) if matches_class(v, 1, 7, |b| b.is_ascii_digit()) => v.trim_end_matches('\n').parse().unwrap_or(0),
        _ => 0,
    };
    let p = ctx.get("p");
    let slug = match &p {
        Some(v) if matches_class(v, 3, 40, |b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') => v.clone(),
        _ => String::new(),
    };
    let prefill = if number > 0 { format!("s{number}.{domain}") } else if !slug.is_empty() { format!("{slug}.p.{domain}") } else { String::new() };
    let options: String = REASONS.iter().map(|(k, label)| format!("<option value=\"{}\">{}</option>", esc(k), esc(label))).collect();
    let d = esc(&domain);
    let mut r = std::mem::take(&mut ctx.out);
    r.status = 200;
    r.header("Content-Type", "text/html; charset=utf-8");
    r.header("Cache-Control", "no-store");
    r.header("X-Content-Type-Options", "nosniff");
    r.header("Referrer-Policy", "no-referrer");
    r.header(
        "Content-Security-Policy",
        format!("default-src 'none'; style-src 'nonce-{nonce}'; script-src 'nonce-{nonce}'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"),
    );
    r.body = REPORT_PAGE
        .replace("{NONCE}", &nonce)
        .replace("{DOMAIN}", &d)
        .replace("{PREFILL}", &esc(&prefill))
        .replace("{OPTIONS}", &options)
        .into_bytes();
    Step::Go(r)
}

/// The page `hniReportPage` prints, with `{NONCE}`, `{DOMAIN}` (escaped), `{PREFILL}` (escaped) and `{OPTIONS}`.
const REPORT_PAGE: &str = concat!(
    r#"<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">"#,
    r#"<title>Denunciar un servidor o proyecto · Hashcod</title><style nonce="{NONCE}">"#,
    r#":root{color-scheme:light dark;--bg:#f5f5f4;--card:#fff;--ink:#171717;--muted:#6b6b6b;--line:#e7e5e4;--field:#fafafa;--accent:#171717;--accent-ink:#fff;--bad:#b42318;--good:#15803d}"#,
    r#"@media (prefers-color-scheme:dark){:root{--bg:#0c0c0c;--card:#171717;--ink:#f5f5f5;--muted:#a3a3a3;--line:#2a2a2a;--field:#111;--accent:#f5f5f5;--accent-ink:#111;--bad:#f97066;--good:#4ade80}}"#,
    r#"*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:16px;background:var(--bg);color:var(--ink);font:400 15px/1.55 Inter,system-ui,-apple-system,"Segoe UI",sans-serif}"#,
    r#"main{width:min(560px,100%);padding:28px;border:1px solid var(--line);border-radius:18px;background:var(--card);box-shadow:0 18px 60px #0000000f}"#,
    r#".eb{display:block;color:var(--muted);font:700 10px/1 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:.08em;text-transform:uppercase}"#,
    r#"h1{margin:8px 0 6px;font-size:23px;letter-spacing:-.025em}p{margin:0 0 14px;color:var(--muted)}label{display:block;margin:14px 0 6px;font-size:13px;font-weight:600}"#,
    r#"label small{font-weight:400;color:var(--muted)}input,select,textarea{width:100%;min-height:44px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--field);color:var(--ink);font:inherit}"#,
    r#"textarea{min-height:120px;resize:vertical}input:focus-visible,select:focus-visible,textarea:focus-visible,button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}"#,
    r#"button{width:100%;min-height:46px;margin-top:18px;border:0;border-radius:12px;background:var(--accent);color:var(--accent-ink);font:650 14px/1 system-ui,sans-serif;font-family:inherit;cursor:pointer}"#,
    r#"button[disabled]{opacity:.6;cursor:progress}.msg{min-height:20px;margin:12px 0 0;font-size:13.5px}.msg.bad{color:var(--bad)}.msg.good{color:var(--good)}"#,
    r#".note{margin-top:16px;padding-top:12px;border-top:1px solid var(--line);font-size:12.5px}.done{display:none}.sent .form{display:none}.sent .done{display:block}"#,
    r#"</style></head><body><main id="box"><span class="eb">Hashcod · Seguridad</span>"#,
    r#"<div class="form"><h1>Denunciar un servidor o proyecto</h1><p>Los servidores <b>s&lt;número&gt;.{DOMAIN}</b> y los proyectos <b>&lt;nombre&gt;.p.{DOMAIN}</b> son de usuarios de Hashcod. Si uno publica algo dañino, cuéntanos y lo revisamos.</p>"#,
    r#"<form id="f" novalidate><label for="server">Dirección del servidor o proyecto</label><input id="server" name="server" required maxlength="200" placeholder="s12.{DOMAIN}" value="{PREFILL}">"#,
    r#"<label for="reason">Motivo</label><select id="reason" name="reason" required><option value="">Elige un motivo…</option>{OPTIONS}</select>"#,
    r#"<label for="url">Página concreta <small>(opcional)</small></label><input id="url" name="url" maxlength="500" placeholder="https://s12.{DOMAIN}/…">"#,
    r#"<label for="details">¿Qué pasa?</label><textarea id="details" name="details" required minlength="10" maxlength="2000" placeholder="Describe lo que viste: qué pide la página, a quién suplanta, qué descarga…"></textarea>"#,
    r#"<label for="contact">Tu correo <small>(opcional, solo para avisarte)</small></label><input id="contact" name="contact" type="email" maxlength="254" autocomplete="email">"#,
    r#"<button type="submit" id="send">Enviar denuncia</button><p class="msg" id="msg" role="status" aria-live="polite"></p></form>"#,
    r#"<p class="note">El administrador de Hashcod revisa cada denuncia y puede suspender el servidor o retirar el proyecto al instante.</p></div>"#,
    r#"<div class="done" role="status"><h1>Gracias, recibimos tu denuncia</h1><p>El administrador de Hashcod la revisará. Si es grave, el servidor se suspende o el proyecto se retira y deja de responder.</p></div>"#,
    r#"</main><script nonce="{NONCE}">(function(){var f=document.getElementById("f"),b=document.getElementById("send"),m=document.getElementById("msg");"#,
    r#"f.addEventListener("submit",function(ev){ev.preventDefault();m.className="msg";m.textContent="";var d={server:f.server.value.trim(),reason:f.reason.value,url:f.url.value.trim(),details:f.details.value.trim(),contact:f.contact.value.trim()};"#,
    r#"if(!d.server){m.className="msg bad";m.textContent="Escribe la dirección del servidor o proyecto.";f.server.focus();return;}if(!d.reason){m.className="msg bad";m.textContent="Elige un motivo.";f.reason.focus();return;}"#,
    r#"if(d.details.length<10){m.className="msg bad";m.textContent="Cuéntanos un poco más (al menos 10 caracteres).";f.details.focus();return;}"#,
    r#"b.disabled=true;b.textContent="Enviando…";fetch("/api/nodes/report",{method:"POST",credentials:"omit",headers:{"Content-Type":"application/json","X-Requested-With":"XMLHttpRequest"},body:JSON.stringify(d)})"#,
    r#".then(function(r){return r.json();}).then(function(x){if(x&&x.ok){document.getElementById("box").className="sent";return;}m.className="msg bad";m.textContent=(x&&x.error)||"No se pudo enviar. Inténtalo de nuevo.";})"#,
    r#".catch(function(){m.className="msg bad";m.textContent="No se pudo enviar. Revisa tu conexión.";}).finally(function(){b.disabled=false;b.textContent="Enviar denuncia";});});})();</script></body></html>"#,
);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_and_paths() {
        assert_eq!(normalize_code("hcn-abcd-2345"), "HCN-ABCD-2345");
        assert_eq!(normalize_code("ABCD2345"), "HCN-ABCD-2345");
        assert_eq!(normalize_code("ABCD2340"), "");
        assert_eq!(normalize_code("ABCD234"), "");
        assert!(route_for("/servidor/instalar.ps1").is_some() && route_for("/denunciar").is_some() && route_for("/l8/servidor/agente/package.json").is_some());
        assert!(route_for("/l8/servidor/agente/agent.js").is_none() && route_for("/servidor/agente/agent.js").is_some());
        assert!(route_for("/denunciar/").is_none() && route_for("/servidorx").is_none());
        assert_eq!(strtr(b"a__PLATFORM__b__CODE____CODE", "X", "Y"), b"aXbY__CODE".to_vec());
        assert!(matches_class("12\n", 1, 7, |b| b.is_ascii_digit()) && !matches_class("12\n\n", 1, 7, |b| b.is_ascii_digit()));
    }
}
