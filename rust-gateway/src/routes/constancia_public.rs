//! The public constancia pages router.php serves late, after `securityBootstrap('web')`:
//!
//! - `constanciaServePublic($uri)` (constancia.php): `/.well-known/did.json`, `/constancias`, `/verificar-lote`,
//!   `/verificar-manifiesto`, `/integraciones`, `/transparencia`, `/verify/HC-…`, `/badge/HC-….svg`;
//! - `constanciaDigitalSourceVocab()` (constancia-content-credential.php): `/vocab/digital-source-type`;
//! - `constanciaSdkServe($uri)` (constancia-sdk.php): `/sdk/hashcod-constancia.js` and `/sdk/hashcod-constancia-<v>.tgz`.
//!
//! These paths are not under `/api/`, so the handler runs router.php's steps before their dispatch point itself (see
//! `self_prelude`): the project-host check, TRACE, the VPN and RaaS-debt gates, the ML-DSA permit check, the web
//! security bootstrap and the blanket `OPTIONS` → 204. Nothing else in router.php applies to them.
//!
//! Before any of those steps can write anything (rate counters, bans), the handler works out whether it can answer the
//! way PHP would; where it cannot, the request goes to PHP untouched:
//! - a page whose PHP would write: the issuer domain not configured nor pinned yet on a public HTTPS host (PHP pins it),
//!   the database missing, not in WAL mode, missing tables PHP would create, needing a mirror restore or a mirror retry,
//!   PostgreSQL (`HASHCOD_SEAL_DATABASE_URL`), an issuer key PHP would generate, keys.json PHP would fetch from the mirror;
//! - `/verify/HC-…` of an existing constancia (PHP verifies its package with `openssl ts` and the APCu cache, and adds
//!   the HSC, OpenTimestamps, project and server sections): only the "not found" page is answered here;
//! - `/transparencia` once the ledger has an anchor (its head is checked with `openssl ts`);
//! - `/sdk/…whl` (built with libzip) and any `/sdk/` name that is not published (PHP goes on with its other routes).

use serde_json::{json, Map, Value};

use super::{Fut, Route};
use crate::core::constancia_public_db::{self, Db};
use crate::core::constancia_lib::{self as lib, h};
use crate::core::env::Env;
use crate::core::router_steps::{head_without_body, with_default_content_type};
use crate::core::{auth, gates, phpjson, security, Ctx, Reply, Step};
use crate::{step, State};

const TPL_INTEGRACIONES: &str = include_str!("constancia_public/integraciones.html");
const TPL_CONSTANCIAS: &str = include_str!("constancia_public/constancias.html");
const TPL_LOTE: &str = include_str!("constancia_public/verificar-lote.html");
const TPL_MANIFIESTO: &str = include_str!("constancia_public/verificar-manifiesto.html");
/// What the templates (PHP's output, see the tests) carry in place of the values filled in per request.
const DOMAIN_MARK: &str = "hcdomain.placeholder.test";
const JSV_MARK: &str = "0.0.0-hcjsv";
const PYV_MARK: &str = "0.98765.4321";
const COUNT_MARKS: [&str; 4] = ["9.111.111", "9.222.222", "9.333.333", "9.444.444"];

const PAGE_CSP: &str = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

#[derive(Debug, Clone, PartialEq)]
enum Page {
    DidJson,
    Constancias,
    Lote,
    Manifiesto,
    Integraciones,
    Transparencia,
    Verify(String),
    Badge(String),
    Vocab,
    Sdk(String),
}

/// `HC-\d{4}-\d{6}`.
fn is_number(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 14 && s.starts_with("HC-") && b[7] == b'-' && b[3..7].iter().all(u8::is_ascii_digit) && b[8..].iter().all(u8::is_ascii_digit)
}

fn page(path: &str) -> Option<Page> {
    let path = gates::sync_path(path);
    Some(match path.as_str() {
        "/.well-known/did.json" => Page::DidJson,
        "/constancias" => Page::Constancias,
        "/verificar-lote" => Page::Lote,
        "/verificar-manifiesto" => Page::Manifiesto,
        "/integraciones" => Page::Integraciones,
        "/transparencia" => Page::Transparencia,
        "/vocab/digital-source-type" => Page::Vocab,
        p => {
            if let Some(n) = p.strip_prefix("/verify/").filter(|n| is_number(n)) {
                Page::Verify(n.to_string())
            } else if let Some(n) = p.strip_prefix("/badge/").and_then(|n| n.strip_suffix(".svg")).filter(|n| is_number(n)) {
                Page::Badge(n.to_string())
            } else if let Some(name) = p.strip_prefix("/sdk/") {
                Page::Sdk(name.to_string())
            } else {
                return None;
            }
        }
    })
}

pub fn route_for(path: &str) -> Option<Route> {
    page(path).map(|_| Route { handler: handle, max_body: 65_536 })
}

/// These routes run router.php's steps themselves (`routes::self_prelude`).
pub fn self_prelude(path: &str) -> bool {
    page(path).is_some()
}

/// What a page needs, read before any router step runs.
enum Prepared {
    Did(Value),
    Vocab(String),
    Badge { number: String, status: Option<String>, domain: String },
    /// An HTML page and the Cache-Control it sets (if any).
    Html(String, Option<&'static str>),
    Counted { html: String, kind: &'static str, db: Db },
    NotFound(String),
    Sdk { name: String, content_type: &'static str, body: Vec<u8> },
}

fn handle<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        step!(gates::project_hosts(ctx));
        if ctx.path.starts_with("//") {
            return Step::Php;
        }
        if let Some(reply) = gates::trace(ctx) {
            return Step::Halt(reply);
        }
        let path = gates::sync_path(&ctx.path);
        let Some(page) = page(&ctx.path) else { return Step::Php };
        let options = ctx.method.as_str() == "OPTIONS";
        // OPTIONS never reaches the page (204 after the bootstrap): nothing to prepare.
        let prepared = if options { None } else { Some(step!(prepare(ctx, page).await)) };

        step!(gates::vpn_gate(ctx, &path));
        step!(gates::raas_debt_gate(ctx, &path));
        step!(gates::pqa_permit(ctx, &path));
        step!(security::bootstrap(ctx, "web"));
        let Some(prepared) = prepared else {
            let mut r = std::mem::take(&mut ctx.out);
            r.status = 204;
            return Step::Halt(with_default_content_type(r));
        };
        let is_head = ctx.method.as_str() == "HEAD";
        let reply = respond(ctx, prepared).await;
        head_without_body(is_head, Step::Go(reply))
    })
}

/// Runs blocking SQLite work off the async workers.
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Step<T> + Send + 'static) -> Step<T> {
    tokio::task::spawn_blocking(f).await.unwrap_or(Step::Php)
}

async fn prepare(ctx: &Ctx, page: Page) -> Step<Prepared> {
    if let Page::Sdk(name) = page {
        return sdk(&ctx.env, &name);
    }
    let domain = step!(lib::domain(ctx));
    let env = ctx.env.clone();
    match page {
        Page::DidJson => Step::Go(Prepared::Did(step!(lib::did_document(&env, &domain)))),
        Page::Vocab => Step::Go(Prepared::Vocab(vocab(&domain))),
        Page::Integraciones => {
            let (jsv, pyv) = step!(sdk_versions(&env));
            if jsv.contains("{PYV}") {
                return Step::Php; // str_replace would substitute inside the version: not reproduced
            }
            Step::Go(Prepared::Html(TPL_INTEGRACIONES.replace(DOMAIN_MARK, &domain).replace(JSV_MARK, &h(&jsv)).replace(PYV_MARK, &pyv), None))
        }
        Page::Badge(number) => {
            blocking(move || {
                let db = step!(constancia_public_db::open(&env));
                match db.status(&number) {
                    Ok(Some(Some(status))) => Step::Go(Prepared::Badge { number, status: Some(status), domain }),
                    Ok(None) => Step::Go(Prepared::Badge { number, status: None, domain }),
                    _ => Step::Php,
                }
            })
            .await
        }
        Page::Verify(number) => {
            blocking(move || {
                let db = step!(constancia_public_db::open(&env));
                match db.status(&number) {
                    Ok(None) => Step::Go(Prepared::NotFound(not_found_page(&domain))),
                    _ => Step::Php, // an existing constancia: its verification stays in PHP
                }
            })
            .await
        }
        Page::Lote | Page::Manifiesto => {
            let (tpl, kind) = if page == Page::Lote { (TPL_LOTE, "batch_page") } else { (TPL_MANIFIESTO, "manifest_page") };
            let html = tpl.replace(DOMAIN_MARK, &domain);
            blocking(move || Step::Go(Prepared::Counted { html, kind, db: step!(constancia_public_db::open(&env)) })).await
        }
        Page::Constancias => {
            blocking(move || {
                let db = step!(constancia_public_db::open(&env));
                let counts = (|| -> constancia_public_db::Res<Option<[i64; 4]>> {
                    // constanciaOtsSchema() would create the table or add its column: only when both exist is it a read.
                    if !db.table_exists("ots_proofs")? || !db.column_exists("ots_proofs", "bitcoin_height")? {
                        return Ok(None);
                    }
                    Ok(Some([
                        db.count("SELECT COUNT(*) FROM constancias")?,
                        db.count("SELECT COUNT(*) FROM constancias WHERE status = 'vigente'")?,
                        db.count("SELECT COUNT(*) FROM constancias WHERE ai_use IN ('assisted', 'generated')")?,
                        db.count("SELECT COUNT(*) FROM ots_proofs WHERE status = 'complete'")?,
                    ]))
                })();
                let Ok(Some(c)) = counts else { return Step::Php };
                let mut html = TPL_CONSTANCIAS.replace(DOMAIN_MARK, &domain);
                for (mark, n) in COUNT_MARKS.iter().zip(c) {
                    html = html.replace(mark, &fmt(n));
                }
                Step::Go(Prepared::Html(html, Some("public, max-age=300")))
            })
            .await
        }
        Page::Transparencia => blocking(move || transparency(&env, &domain)).await,
        Page::Sdk(_) => unreachable!(),
    }
}

async fn respond(ctx: &mut Ctx, prepared: Prepared) -> Reply {
    let mut r = std::mem::take(&mut ctx.out);
    match prepared {
        Prepared::Did(doc) => {
            r.header("Content-Type", "application/did+json");
            r.header("Access-Control-Allow-Origin", "*");
            r.header("Cache-Control", "public, max-age=300");
            r.header("X-Content-Type-Options", "nosniff");
            r.body = lib::json_pretty(&doc, phpjson::SLASHES);
        }
        Prepared::Vocab(body) => {
            r.header("Content-Type", "application/json; charset=utf-8");
            r.header("Cache-Control", "public, max-age=86400");
            r.header("Access-Control-Allow-Origin", "*");
            r.header("X-Content-Type-Options", "nosniff");
            r.body = body.into_bytes();
        }
        Prepared::Sdk { name, content_type, body } => {
            let etag = format!("\"{}\"", &gates::sha256_hex(&body)[..32]);
            r.header("Content-Type", content_type);
            r.header("ETag", etag.clone());
            r.header("Cache-Control", "public, max-age=3600");
            r.header("Access-Control-Allow-Origin", "*");
            r.header("X-Content-Type-Options", "nosniff");
            if !name.ends_with(".js") {
                r.header("Content-Disposition", format!("attachment; filename=\"{name}\""));
            }
            if gates::server_var(ctx, "HTTP_IF_NONE_MATCH").as_deref() == Some(etag.as_str()) {
                r.status = 304;
                return r;
            }
            r.header("Content-Length", body.len().to_string());
            r.body = body;
        }
        other => {
            page_headers(&mut r, "text/html; charset=utf-8");
            match other {
                Prepared::Badge { number, status, domain } => {
                    r.header("Content-Type", "image/svg+xml; charset=utf-8");
                    r.header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'");
                    r.header("Cross-Origin-Resource-Policy", "cross-origin");
                    r.header("Access-Control-Allow-Origin", "*");
                    r.header("Cache-Control", "public, max-age=300");
                    r.header("X-Content-Type-Options", "nosniff");
                    if status.is_none() {
                        r.status = 404;
                    }
                    r.body = badge_svg(&number, status.as_deref(), &domain).into_bytes();
                }
                Prepared::Html(html, cache) => {
                    if let Some(cache) = cache {
                        r.header("Cache-Control", cache);
                    }
                    r.body = html.into_bytes();
                }
                Prepared::Counted { html, kind, db } => {
                    let day = gates_day();
                    let _ = tokio::task::spawn_blocking(move || db.count_hit(kind, &day)).await;
                    r.body = html.into_bytes();
                }
                Prepared::NotFound(html) => {
                    r.status = 404;
                    r.body = html.into_bytes();
                }
                _ => unreachable!(),
            }
        }
    }
    r
}

/// `gmdate('Y-m-d')`.
fn gates_day() -> String {
    crate::core::router_steps::gmdate_c(auth::now()).map(|s| s[..10].to_string()).unwrap_or_default()
}

/// `constanciaPageHeaders($type)`.
fn page_headers(r: &mut Reply, content_type: &str) {
    r.header("Content-Type", content_type);
    r.header("Content-Security-Policy", PAGE_CSP);
    r.header("X-Content-Type-Options", "nosniff");
    r.header("Referrer-Policy", "no-referrer");
}

/// `number_format((int)$n, 0, ',', '.')`.
fn fmt(n: i64) -> String {
    gates::number_format(n as f64, 0, ",", ".")
}

/* ------------------------------------------------------------------ pages ------------------------------------------------------------------ */

fn not_found_page(domain: &str) -> String {
    let d = h(domain);
    format!(
        "<!doctype html><html lang=\"es\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta name=\"robots\" content=\"noindex\"><title>Verificación de constancia</title><link rel=\"stylesheet\" href=\"/components/constancia-verify.css?v=18\"></head><body><main class=\"cv\"><p class=\"cv-domain\" data-domain=\"{d}\">{d}</p><h1>Constancia no encontrada</h1><p>No existe una constancia con ese número en este dominio.</p></main></body></html>"
    )
}

/// `constanciaBadgeSvg($number, $status, $domain)`.
fn badge_svg(number: &str, status: Option<&str>, domain: &str) -> String {
    let (right, color) = match status {
        Some("vigente") => (format!("{number} · vigente"), "#1d7a46"),
        Some("revocada") => (format!("{number} · revocada"), "#b3261e"),
        _ => (format!("{number} · no encontrada"), "#6b6b66"),
    };
    let left = "Constancia Hashcod";
    let w = |t: &str| (t.chars().count() as f64 * 6.4).ceil() as i64 + 20;
    let lw = w(left) + 14;
    let rw = w(&right);
    let total = lw + rw;
    let title = match status {
        None => format!("{number} no existe en {domain}"),
        Some(s) => format!("Constancia {number} ({s}) verificable en https://{domain}/verify/{number}"),
    };
    // PHP's `/` gives an int when it divides exactly, else a float (here always .5).
    let left_x = {
        let d = lw - 14;
        if d % 2 == 0 { (14 + d / 2).to_string() } else { format!("{}.5", 14 + d.div_euclid(2)) }
    };
    let right_x = if rw % 2 == 0 { (lw + rw / 2).to_string() } else { format!("{}.5", lw + rw.div_euclid(2)) };
    let t = h(&title);
    format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{total}\" height=\"20\" role=\"img\" aria-label=\"{t}\"><title>{t}</title>\
<clipPath id=\"r\"><rect width=\"{total}\" height=\"20\" rx=\"4\"/></clipPath><g clip-path=\"url(#r)\">\
<rect width=\"{lw}\" height=\"20\" fill=\"#141413\"/><rect x=\"{lw}\" width=\"{rw}\" height=\"20\" fill=\"{color}\"/></g>\
<g fill=\"#fff\" font-family=\"Verdana,DejaVu Sans,Geneva,sans-serif\" font-size=\"11\">\
<path d=\"M8 5.5l3.2 1.2v2.6c0 2.1-1.4 3.6-3.2 4.2-1.8-.6-3.2-2.1-3.2-4.2V6.7z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"1.1\"/><path d=\"M6.6 9.4l1 1 1.9-2\" fill=\"none\" stroke=\"#fff\" stroke-width=\"1.1\"/>\
<text x=\"{left_x}\" y=\"14\" text-anchor=\"middle\">{}</text>\
<text x=\"{right_x}\" y=\"14\" text-anchor=\"middle\">{}</text></g></svg>",
        h(left),
        h(&right)
    )
}

/// `constanciaDigitalSourceVocab()`'s body.
fn vocab(domain: &str) -> String {
    let terms: Vec<Value> = [
        ("digitalCreation", "Creado por una persona con herramientas digitales, sin IA generativa."),
        ("compositeWithTrainedAlgorithmicMedia", "Obra humana que incorpora contenido generado por IA (asistido)."),
        ("trainedAlgorithmicMedia", "Generado por un modelo de IA a partir de un prompt."),
    ]
    .iter()
    .map(|(term, label)| json!({"id": format!("https://{domain}/vocab/digital-source-type#{term}"), "term": term, "iptcTerm": term, "definition": label}))
    .collect();
    let mut doc = Map::new();
    doc.insert("id".into(), Value::String(format!("https://{domain}/vocab/digital-source-type")));
    doc.insert("title".into(), Value::String("Tipo de origen digital (términos IPTC, usados también por C2PA)".into()));
    doc.insert("terms".into(), Value::Array(terms));
    String::from_utf8(lib::json_pretty(&Value::Object(doc), phpjson::UNICODE_SLASHES)).unwrap()
}

/// `constanciaTransparencyData()` and `constanciaTransparencyPage()` while the ledger has no anchor yet.
fn transparency(env: &Env, domain: &str) -> Step<Prepared> {
    let db = step!(constancia_public_db::open(env));
    let data = (|| -> constancia_public_db::Res<Option<String>> {
        // constanciaAnchorSchema() and constanciaOtsSchema() must find everything they create already there (reads only).
        for (kind, name) in [("table", "ledger_anchors"), ("trigger", "ledger_anchors_no_update"), ("trigger", "ledger_anchors_no_delete"), ("index", "ledger_anchors_position"), ("table", "ots_proofs")] {
            if !db.object_exists(kind, name)? {
                return Ok(None);
            }
        }
        if !db.column_exists("ots_proofs", "bitcoin_height")? || db.count("SELECT COUNT(*) FROM ledger_anchors")? > 0 {
            return Ok(None); // an anchored head is verified with openssl: PHP
        }
        let total = db.count("SELECT COUNT(*) FROM constancias")?;
        let revoked = db.count("SELECT COUNT(*) FROM constancias WHERE status = 'revocada'")?;
        let entries = db.count("SELECT COUNT(*) FROM ledger")?;
        let anchored = db.count("SELECT COUNT(*) FROM ots_proofs")?;
        let confirmed = db.count("SELECT COUNT(*) FROM ots_proofs WHERE status = 'complete'")?;
        let Some(brk) = db.ledger_check()? else { return Ok(None) };
        Ok(Some(transparency_page(domain, entries, brk, [total, total - revoked, revoked, anchored, confirmed])))
    })();
    match data {
        Ok(Some(html)) => Step::Go(Prepared::Html(html, Some("public, max-age=60"))),
        _ => Step::Php,
    }
}

fn transparency_page(domain: &str, entries: i64, brk: Option<i64>, c: [i64; 5]) -> String {
    let base = format!("https://{domain}");
    let issuer = format!("did:web:{domain}");
    let tile = |label: &str, value: &str, sub: &str| {
        format!("<div class=\"cvt-tile\"><span>{}</span><b>{}</b>{}</div>", h(label), h(value), if sub.is_empty() { String::new() } else { format!("<small>{}</small>", h(sub)) })
    };
    let state = match brk {
        None => format!("<p class=\"cv-state ok\" role=\"status\">Cadena del libro íntegra: {} asientos verificados ahora mismo.</p>", fmt(entries)),
        Some(seq) => format!("<p class=\"cv-state bad\" role=\"status\">ATENCIÓN: la cadena del libro se rompe en el asiento {}.</p>", h(&seq.to_string())),
    };
    let today = gates_day();
    let mut out = String::new();
    out.push_str("<!doctype html><html lang=\"es\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Transparencia · Constancias Hashcod</title>");
    out.push_str("<link rel=\"stylesheet\" href=\"/components/constancia-verify.css?v=18\"></head><body><main class=\"cv cvd cvt\">");
    out.push_str(&format!("<p class=\"cv-domain\">Dominio verificado: <strong>{}</strong> <small>(emisor {})</small></p>", h(domain), h(&issuer)));
    out.push_str("<h1>Registro público de transparencia</h1>");
    out.push_str("<p class=\"cv-lead\">Cada constancia emitida o revocada se apunta en un <b>libro de solo-anexión</b> encadenado por hashes. Su cabeza se firma y se sella en el tiempo por autoridades externas, así que cualquiera puede comprobar que el historial no se reescribió. Aquí no hay datos de titulares ni de archivos.</p>");
    out.push_str(&state);
    out.push_str("<section class=\"cvt-tiles\">");
    out.push_str(&tile("Constancias emitidas", &fmt(c[0]), &format!("{} vigentes", fmt(c[1]))));
    out.push_str(&tile("Revocadas", &fmt(c[2]), ""));
    out.push_str(&tile("Ancladas en Bitcoin", &fmt(c[3]), "OpenTimestamps"));
    out.push_str(&tile("Confirmadas en Bitcoin", &fmt(c[4]), "en un bloque"));
    out.push_str("</section>");
    out.push_str("<section><h2>Cabeza firmada del libro</h2>");
    out.push_str("<p class=\"cv-private\">Aún no hay una cabeza firmada (se crea con la primera constancia).</p>");
    out.push_str("</section><section><h2>Historial de anclas</h2>");
    out.push_str("<p class=\"cv-private\">Sin anclas todavía.</p>");
    let b = h(&base);
    out.push_str("</section><details class=\"cv-offline\" open><summary>Cómo comprobar que el libro no se reescribió</summary><ol>");
    out.push_str(&format!("<li><b>Guarda la cabeza de hoy:</b> <code>curl -s {b}/api/constancia/ledger-head &gt; cabeza-{today}.json</code>. Es pública y está firmada.</li>"));
    out.push_str(&format!("<li><b>Firma:</b> la cabeza es una credencial <code>eddsa-jcs-2022</code>; verifícala con la clave de <code>{b}/.well-known/did.json</code>, como una constancia.</li>"));
    out.push_str("<li><b>Fecha:</b> su huella SHA-512 está sellada por dos autoridades de sellado de tiempo (RFC 3161) independientes de esta plataforma (<code>openssl ts -verify</code>).</li>");
    out.push_str("<li><b>Solo crece:</b> mañana, el número de asientos debe ser igual o mayor y cada ancla del historial debe seguir existiendo con el mismo hash. Si un hash anterior cambia o desaparece, el libro se reescribió.</li>");
    out.push_str(&format!("<li><b>Constancias concretas:</b> cada una lleva además su propia prueba OpenTimestamps anclada en Bitcoin (<code>ots verify</code>) y su verificación en <code>{b}/verify/HC-…</code>.</li>"));
    out.push_str("</ol></details><p class=\"cv-cli\"><a href=\"/integraciones\">Integrar en tus sistemas</a> · <a href=\"/verificar-lote\">Verificar lote</a></p></main></body></html>");
    out
}

/* ------------------------------------------------------------------ SDK ------------------------------------------------------------------ */

const SDK_JS_FILES: [&str; 5] = ["package.json", "index.js", "index.d.ts", "cli.js", "README.md"];

/// `constanciaSdkVersions()`: [js, py]. `Php` for a JS version that is not a string.
fn sdk_versions(env: &Env) -> Step<(String, String)> {
    let pkg = std::fs::read(env.app_dir.join("sdk/js/package.json")).unwrap_or_default();
    let js = match phpjson::decode(&pkg) {
        Ok(Some(v)) if phpjson::is_array(&v) => match phpjson::get(&v, "version") {
            None | Some(Value::Null) => String::new(),
            Some(Value::String(s)) => s.clone(),
            Some(_) => return Step::Php,
        },
        Ok(_) => String::new(),
        Err(_) => return Step::Php,
    };
    let toml = std::fs::read(env.app_dir.join("sdk/python/pyproject.toml")).unwrap_or_default();
    let toml = String::from_utf8_lossy(&toml);
    // preg_match('/^version = "([0-9.]+)"$/m', …): the first line that is exactly that.
    let py = toml
        .split('\n')
        .find_map(|line| line.strip_prefix("version = \"").and_then(|r| r.strip_suffix('"')).filter(|v| !v.is_empty() && v.bytes().all(|b| b.is_ascii_digit() || b == b'.')))
        .unwrap_or("")
        .to_string();
    Step::Go((js, py))
}

fn sdk(env: &Env, name: &str) -> Step<Prepared> {
    let (js, _py) = step!(sdk_versions(env));
    let read = |rel: &str| std::fs::read(env.app_dir.join(rel)).ok();
    if name == "hashcod-constancia.js" {
        let Some(body) = read("sdk/js/index.js") else { return Step::Php };
        return Step::Go(Prepared::Sdk { name: name.into(), content_type: "application/javascript; charset=utf-8", body });
    }
    if name == format!("hashcod-constancia-{js}.tgz") {
        let mut tar = Vec::new();
        for f in SDK_JS_FILES {
            let Some(data) = read(&format!("sdk/js/{f}")) else { return Step::Php };
            tar.extend(tar_header(&format!("package/{f}"), data.len(), if f == "cli.js" { 0o755 } else { 0o644 }));
            tar.extend_from_slice(&data);
            tar.extend(std::iter::repeat_n(0u8, (512 - data.len() % 512) % 512));
        }
        tar.extend([0u8; 1024]);
        let Some(body) = crate::core::zlib_gzip::gzencode9(&tar) else { return Step::Php };
        return Step::Go(Prepared::Sdk { name: name.into(), content_type: "application/gzip", body });
    }
    // The wheel (built with libzip) and names that are not published: PHP.
    Step::Php
}

/// `constanciaSdkTarHeader($name, $size, $mode)`.
fn tar_header(name: &str, size: usize, mode: u32) -> Vec<u8> {
    let mut h = Vec::with_capacity(512);
    let pad = |h: &mut Vec<u8>, s: &[u8], n: usize| {
        h.extend_from_slice(s);
        h.extend(std::iter::repeat_n(0u8, n.saturating_sub(s.len())));
    };
    pad(&mut h, name.as_bytes(), 100);
    h.extend(format!("{mode:07o}\0{:07o}\0{:07o}\0", 0, 0).bytes());
    h.extend(format!("{size:011o}\0{:011o}\0", 499_162_500).bytes());
    h.extend(b"        0");
    h.extend([0u8; 100]);
    h.extend(b"ustar\x0000");
    h.extend([0u8; 32 + 32 + 8 + 8 + 155]);
    h.resize(512, 0);
    let sum: u32 = h.iter().map(|b| *b as u32).sum();
    let check = format!("{sum:06o}\0 ");
    h[148..156].copy_from_slice(check.as_bytes());
    h
}

#[cfg(test)]
mod tests;
