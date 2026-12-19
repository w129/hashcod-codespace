//! The read-only constancia API (constancia.php's `constanciaHandleApi`, reached through router.php and api.php):
//!
//!   GET  /api/constancia/ledger-head                          the signed, time-stamped head of the ledger (CORS *)
//!   GET  /api/constancia/public/HC-…[.cod|.jsonld|.ots|.content-credential.json]   verification JSON and downloads
//!   GET  /api/constancia/public/hsc/HC-…                      the HSC record (CORS *, 60/min per IP)
//!   GET  /api/constancia/public/transparency                  the transparency register (CORS *)
//!   POST /api/constancia/public/verify-batch                  anonymous batch verification (CORS *, 10/min per IP),
//!        and its OPTIONS preflight, which router.php answers itself
//!   GET  /api/constancia/mine, mine/requests, mine/requests/unseen, mine/projects (and GET mine/projects/file, which PHP
//!        answers with the same list), mine/file/HC-….{pdf,cod,jsonld,ots,content-credential.json}
//!   POST /api/constancia/mine/requests/seen                   marks the account's updates as seen (one upsert)
//!   and the 405 answers of these paths.
//!
//! Every answer is decided before router.php's and api.php's steps run (`core::api_php::preamble`), so PHP gets the
//! request untouched whenever it would do more than read: see `core::constancia_db::Store::open` (PostgreSQL, a missing
//! table, the mirror, the hourly maintenance slot, a key not generated yet) and, per path:
//!   - verify-batch with an `Authorization` header (integrator API keys: their own quota and usage counters);
//!   - a constancia linked to one of the owner's servers (mode B: hashcod-nodes-lib.php's store);
//!   - `mine` when the session has no rental in its cookie and PHP would look it up, or when pending Bitcoin anchors of
//!     the account are due (PHP bumps them and calls the calendars after the response);
//!   - a PDF that is not rendered yet (PHP renders it with Python and caches it);
//!   - the account writes (POST mine/requests, mine/projects, mine/projects/file, mine/seal): not ported.
//! Answers go through `core::api_php::finish` (api.php's `ob_gzhandler`).

use serde_json::{json, Map, Value};

use super::{Fut, Route};
use crate::core::api_php::{self, Output};
use crate::core::constancia as c;
use crate::core::constancia_db::{self as db, is_number, Row, Store};
use crate::core::router_steps::{pqa_require_permit_for_mutation, with_default_content_type};
use crate::core::{auth, phpjson, platform_access, raas_debt, security, Ctx, Reply, Step};
use crate::{step, State};

const PREFIX: &str = "/api/constancia/";
const BATCH: &str = "/api/constancia/public/verify-batch";

pub fn route_for(path: &str) -> Option<Route> {
    let sub = path.strip_prefix(PREFIX)?;
    let ok = matches!(
        sub,
        "ledger-head" | "public/transparency" | "public/verify-batch" | "mine" | "mine/requests" | "mine/requests/seen" | "mine/requests/unseen" | "mine/projects" | "mine/projects/file"
    ) || sub.strip_prefix("public/hsc/").is_some_and(is_number)
        || public_target(sub).is_some()
        || sub.starts_with("mine/file/");
    ok.then_some(Route { handler: handle, max_body: 1 << 20 })
}

/// `#^public/(HC-\d{4}-\d{6})(\.cod|\.jsonld|\.ots|\.content-credential\.json)?$#`: the number and the extension.
fn public_target(sub: &str) -> Option<(&str, &str)> {
    let rest = sub.strip_prefix("public/")?;
    let number = rest.get(..14).filter(|n| is_number(n))?;
    let ext = &rest[14..];
    matches!(ext, "" | ".cod" | ".jsonld" | ".ots" | ".content-credential.json").then_some((number, ext))
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx))
}

/* ---------------------------------------------------------------- the plan of an answer ---------------------------------------------------------------- */

enum Op {
    Set(&'static str, String),
    Remove(&'static str),
}

enum Out {
    /// `constanciaJson($payload, $status)`.
    Json(Value, u16),
    /// Headers already in the plan, then `echo $body`.
    Raw(Vec<u8>),
}

enum Write {
    /// `constanciaRequestsMarkSeen($pdo, $uid)`.
    Seen(String),
    /// `constanciaCountHit('batch_api', $n)`.
    Hits(i64),
}

struct Rate {
    bucket: &'static str,
    limit: u32,
    fail_headers: Vec<Op>,
    fail: Value,
}

#[derive(Default)]
struct Plan {
    pre: Vec<Op>,
    rate: Option<Rate>,
    post: Vec<Op>,
    write: Option<Write>,
    out: Option<Out>,
    /// raasDebtNoDownload() runs first (mine/file).
    debt_check: bool,
}

impl Plan {
    fn json(payload: Value, status: u16) -> Plan {
        Plan { out: Some(Out::Json(payload, status)), ..Default::default() }
    }
    fn error(msg: &str, status: u16) -> Plan {
        Plan::json(json!({"ok": false, "error": msg}), status)
    }
    fn with_post(mut self, ops: Vec<Op>) -> Plan {
        self.post.extend(ops);
        self
    }
}

fn apply(r: &mut Reply, ops: Vec<Op>) {
    for op in ops {
        match op {
            Op::Set(n, v) => r.header(n, v),
            Op::Remove(n) => r.remove_header(n),
        }
    }
}

/// `constanciaJson($payload, $code)` on top of the headers sent so far.
fn constancia_json(mut r: Reply, payload: &Value, status: u16) -> Reply {
    r.status = status;
    r.header("Content-Type", "application/json; charset=utf-8");
    let cached = r.headers.iter().any(|(n, _)| n.eq_ignore_ascii_case("cache-control"));
    if !cached || status >= 400 {
        r.header("Cache-Control", "no-store");
    }
    r.header("X-Content-Type-Options", "nosniff");
    r.body = phpjson::encode(payload, phpjson::UNICODE_SLASHES);
    r
}

/* ---------------------------------------------------------------- serve ---------------------------------------------------------------- */

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if api_php::needs_php(ctx) || ctx.method == hyper::Method::HEAD || ctx.path != crate::core::gates::sync_path(&ctx.path) {
        return Step::Php;
    }
    if ctx.method == hyper::Method::OPTIONS {
        return options(state, ctx).await;
    }
    let sub = ctx.path[PREFIX.len()..].to_string();
    // SQLite reads and the `openssl ts` checks block: off the async workers when the runtime has several.
    let prepared = blocking(|| {
        let mut store = Store::open(ctx).ok()?;
        let plan = prepare(&mut store, ctx, &sub).ok()??;
        Some((store, plan))
    });
    let Some((mut store, plan)) = prepared else { return Step::Php };
    if plan.debt_check {
        // decided on a copy first: PHP's debt lookup must not need PHP after the request was counted
        let mut probe = platform_access::probe_copy(ctx);
        if matches!(raas_debt::no_download(&mut probe, None), Step::Php) {
            return Step::Php;
        }
    }
    step!(api_php::preamble(state, ctx).await);
    if plan.debt_check {
        step!(raas_debt::no_download(ctx, None));
    }
    let mut r = std::mem::take(&mut ctx.out);
    apply(&mut r, plan.pre);
    if let Some(rate) = plan.rate {
        let allowed = step!(security::rate_allow_sliding(ctx, rate.bucket, rate.limit, 60, None)).allowed;
        if !allowed {
            apply(&mut r, rate.fail_headers);
            return Step::Go(api_php::finish(ctx, constancia_json(r, &rate.fail, 429), Output::Buffered));
        }
    }
    store.commit_pin();
    apply(&mut r, plan.post);
    match plan.write {
        Some(Write::Seen(uid)) => {
            let now = db::now();
            let done = store.conn.execute(
                "INSERT INTO seal_request_seen (owner_uid, seen_at) VALUES (?1, ?2) ON CONFLICT(owner_uid) DO UPDATE SET seen_at = excluded.seen_at",
                rusqlite::params![uid, now],
            );
            if done.is_err() {
                return Step::Php; // PDO throws in PHP (an uncaught 500): not reproduced
            }
            let reply = constancia_json(r, &json!({"ok": true, "seenAt": now}), 200);
            return Step::Go(api_php::finish(ctx, reply, Output::Buffered));
        }
        Some(Write::Hits(n)) => {
            // A counter never fails the request and waits at most 250 ms for the lock (constanciaCountHit).
            let _ = store.conn.busy_timeout(std::time::Duration::from_millis(250));
            let _ = store.conn.execute(
                "INSERT INTO public_hits (day, kind, count) VALUES (?1, ?2, ?3) ON CONFLICT (day, kind) DO UPDATE SET count = public_hits.count + excluded.count",
                rusqlite::params![c::gmdate_day(db::now()), "batch_api", n],
            );
        }
        None => {}
    }
    let reply = match plan.out {
        Some(Out::Json(v, status)) => constancia_json(r, &v, status),
        Some(Out::Raw(body)) => {
            r.body = body;
            r
        }
        None => return Step::Php,
    };
    Step::Go(api_php::finish(ctx, reply, Output::Buffered))
}

fn blocking<T>(f: impl FnOnce() -> T) -> T {
    match tokio::runtime::Handle::try_current() {
        Ok(h) if h.runtime_flavor() == tokio::runtime::RuntimeFlavor::MultiThread => tokio::task::block_in_place(f),
        _ => f(),
    }
}

/// router.php's answer to `OPTIONS` (api.php is never reached): its generic 204, or for the batch API the open CORS
/// preflight.
async fn options(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if ctx.path != BATCH {
        return api_php::preamble(state, ctx).await.map_go_unreachable();
    }
    step!(pqa_require_permit_for_mutation(ctx, BATCH));
    step!(security::bootstrap(ctx, "web"));
    let mut r = std::mem::take(&mut ctx.out);
    r.remove_header("Access-Control-Allow-Credentials");
    r.header("Access-Control-Allow-Origin", "*");
    r.header("Access-Control-Allow-Methods", "POST, OPTIONS");
    r.header("Access-Control-Allow-Headers", "Content-Type, Authorization");
    r.header("Access-Control-Max-Age", "600");
    r.status = 204;
    Step::Halt(with_default_content_type(r))
}

trait GoUnreachable {
    fn map_go_unreachable(self) -> Step<Reply>;
}
impl GoUnreachable for Step<()> {
    /// `preamble` always halts on `OPTIONS` (router.php's 204); a `Go` would mean PHP must decide.
    fn map_go_unreachable(self) -> Step<Reply> {
        match self {
            Step::Halt(r) => Step::Halt(r),
            _ => Step::Php,
        }
    }
}

/* ---------------------------------------------------------------- per path ---------------------------------------------------------------- */

type P = Result<Option<Plan>, c::NeedsPhp>;

fn prepare(store: &mut Store, ctx: &Ctx, sub: &str) -> P {
    let method = ctx.method.as_str().to_string();
    let get = method == "GET";
    if sub == "ledger-head" {
        if !get {
            return Ok(Some(Plan::error("Método no permitido", 405)));
        }
        let Some(anchor) = store.anchor_public()? else { return Ok(Some(Plan::error("Aún no hay ancla pública.", 404))) };
        let mut payload = Map::new();
        payload.insert("ok".into(), Value::Bool(true));
        for (k, v) in anchor {
            payload.entry(k).or_insert(v);
        }
        return Ok(Some(Plan::json(Value::Object(payload), 200).with_post(vec![
            Op::Set("Access-Control-Allow-Origin", "*".into()),
            Op::Set("Cache-Control", "public, max-age=60".into()),
        ])));
    }
    if let Some(number) = sub.strip_prefix("public/hsc/") {
        if !get {
            return Ok(Some(Plan::error("Método no permitido", 405)));
        }
        let row = store.row(
            "SELECT number, visibility, status, digest, fingerprint, ledger_hash FROM constancias WHERE number = ?1 AND visibility = 'public'",
            &[&number],
        )?;
        let hsc = match row {
            Some(r) => store.hsc_record(&r)?,
            None => None,
        };
        let mut plan = match hsc {
            None => Plan::error("HSC público no encontrado.", 404),
            Some(mut h) => {
                h["ownership"] = store.hsc_owner(number)?;
                Plan::json(json!({"ok": true, "hsc": h}), 200).with_post(vec![Op::Set("Access-Control-Allow-Origin", "*".into())])
            }
        };
        plan.rate = Some(Rate { bucket: "constancia_hsc_public", limit: 60, fail_headers: vec![], fail: json!({"ok": false, "error": "Demasiadas consultas."}) });
        return Ok(Some(plan));
    }
    if sub == "public/verify-batch" {
        return verify_batch(store, ctx);
    }
    if sub == "public/transparency" {
        if !get {
            return Ok(Some(Plan::error("Método no permitido", 405)));
        }
        let data = store.transparency()?;
        return Ok(Some(Plan::json(data, 200).with_post(vec![
            Op::Set("Access-Control-Allow-Origin", "*".into()),
            Op::Set("Cache-Control", "public, max-age=60".into()),
        ])));
    }
    if let Some((number, ext)) = public_target(sub) {
        if !get {
            return Ok(Some(Plan::error("Método no permitido", 405)));
        }
        let Some(row) = store.row_by_number(number)? else { return Ok(Some(Plan::error("Constancia no encontrada", 404))) };
        let private = !row.get("visibility").is("public");
        if !ext.is_empty() && private {
            return Ok(Some(Plan::error("Constancia privada", 403)));
        }
        return Ok(Some(match ext {
            ".content-credential.json" => content_credential(store, &row, true)?,
            ".ots" => match store.ots_proof(number)? {
                None => Plan::error("El anclaje en Bitcoin aún no está disponible para esta constancia.", 404),
                Some((p, proof)) => ots_send(&p, proof),
            },
            ".jsonld" => {
                let files = c::read_cod(&row.get("cod").bytes())?.unwrap_or_default();
                let credential = c::cod_file(&files, "credential.json").unwrap_or(b"").to_vec();
                if credential.is_empty() {
                    Plan::error("Paquete incompleto", 500)
                } else {
                    raw(
                        vec![
                            Op::Set("Content-Type", "application/vc+ld+json; charset=utf-8".into()),
                            Op::Set("Content-Disposition", format!("attachment; filename=\"{}.credential.jsonld\"", row.s("number"))),
                            Op::Set("Content-Length", credential.len().to_string()),
                            Op::Set("Access-Control-Allow-Origin", "*".into()),
                            Op::Set("X-Content-Type-Options", "nosniff".into()),
                        ],
                        credential,
                    )
                }
            }
            ".cod" => {
                let cod = row.get("cod").bytes();
                raw(
                    vec![
                        Op::Set("Content-Type", "application/octet-stream".into()),
                        Op::Set("Content-Disposition", format!("attachment; filename=\"{}.cod\"", row.s("number"))),
                        Op::Set("Content-Length", cod.len().to_string()),
                        Op::Set("X-Content-Type-Options", "nosniff".into()),
                    ],
                    cod,
                )
            }
            _ => {
                let q = api_php::query_bytes(&ctx.query).ok_or(c::NeedsPhp)?;
                let h = match q.get("h") {
                    Some(v) => {
                        let s = String::from_utf8(v.clone()).ok();
                        s.filter(|s| c::is_hex(s, 32))
                    }
                    None => None,
                };
                Plan::json(store.public_view(&row, h.as_deref())?, 200)
            }
        }));
    }
    if sub == "mine" || sub.starts_with("mine/") {
        return mine(store, ctx, sub);
    }
    Ok(None)
}

fn raw(ops: Vec<Op>, body: Vec<u8>) -> Plan {
    Plan { post: ops, out: Some(Out::Raw(body)), ..Default::default() }
}

/// `constanciaOtsSend($proof)`.
fn ots_send(p: &Row, proof: Vec<u8>) -> Plan {
    raw(
        vec![
            Op::Set("Content-Type", "application/vnd.opentimestamps.v1".into()),
            Op::Set("Content-Disposition", format!("attachment; filename=\"{}.credential.jsonld.ots\"", p.s("number"))),
            Op::Set("Content-Length", proof.len().to_string()),
            Op::Set("Access-Control-Allow-Origin", "*".into()),
            Op::Set("X-Content-Type-Options", "nosniff".into()),
        ],
        proof,
    )
}

/// `constanciaContentCredentialSend($row, $public)`.
fn content_credential(store: &Store, row: &Row, public: bool) -> Result<Plan, c::NeedsPhp> {
    let Some(doc) = store.content_credential(row)? else { return Ok(Plan::error("No se pudo generar la credencial de contenido.", 500)) };
    let bytes = c::jcs(&doc)?.into_bytes();
    let mut ops = vec![
        Op::Set("Content-Type", "application/vc+ld+json; charset=utf-8".into()),
        Op::Set("Content-Disposition", format!("attachment; filename=\"{}.content-credential.json\"", row.s("number"))),
        Op::Set("Content-Length", bytes.len().to_string()),
        Op::Set("Cache-Control", if public { "public, max-age=300" } else { "private, no-store" }.into()),
    ];
    if public {
        ops.push(Op::Set("Access-Control-Allow-Origin", "*".into()));
    }
    ops.push(Op::Set("X-Content-Type-Options", "nosniff".into()));
    Ok(raw(ops, bytes))
}

/// `constanciaVerifyBatch($method)` for anonymous callers.
fn verify_batch(store: &mut Store, ctx: &Ctx) -> P {
    let pre = vec![
        Op::Remove("Access-Control-Allow-Credentials"),
        Op::Remove("Vary"),
        Op::Set("Access-Control-Allow-Origin", "*".into()),
        Op::Set("Access-Control-Allow-Methods", "POST, OPTIONS".into()),
        Op::Set("Access-Control-Allow-Headers", "Content-Type, Authorization".into()),
        Op::Set("Access-Control-Max-Age", "600".into()),
    ];
    if ctx.method != hyper::Method::POST {
        let mut p = Plan::error("Método no permitido", 405);
        p.pre = pre;
        return Ok(Some(p));
    }
    if ctx.headers.contains_key(hyper::header::AUTHORIZATION) {
        return Ok(None); // integrator API keys
    }
    store.require("table", "public_hits")?;
    let mut plan = Plan { pre, ..Default::default() };
    plan.pre.push(Op::Set("X-RateLimit-Limit", "10".into()));
    plan.rate = Some(Rate {
        bucket: "constancia_verify_batch",
        limit: 10,
        fail_headers: vec![Op::Set("Retry-After", "60".into())],
        fail: json!({"ok": false, "error": "Demasiadas verificaciones. Espera un minuto (o usa una clave de API)."}),
    });
    // constanciaBody(65536)
    let ct = ctx.header("content-type").unwrap_or_default().to_ascii_lowercase();
    let body = if ct.starts_with("application/json") && ctx.body.len() <= 65536 { phpjson::decode(&ctx.body)?.filter(phpjson::is_array) } else { None };
    let items = body.as_ref().and_then(|b| match b {
        Value::Object(m) => m.get("items"),
        _ => None,
    });
    let list: Option<Vec<&Value>> = match items {
        Some(Value::Array(a)) => Some(a.iter().collect()),
        Some(Value::Object(m)) if m.keys().enumerate().all(|(i, k)| *k == i.to_string()) => Some(m.values().collect()),
        _ => None,
    };
    let Some(list) = list.filter(|l| !l.is_empty() && l.len() <= 50) else {
        plan.out = Some(Out::Json(json!({"ok": false, "error": "Envía JSON {\"items\": [...]} con 1 a 50 constancias."}), 400));
        return Ok(Some(plan));
    };
    plan.write = Some(Write::Hits(list.len() as i64));
    let mut results = Vec::new();
    let mut views: Vec<(String, Option<(Row, Value)>)> = Vec::new();
    for item in list {
        let number = match item {
            Value::String(s) => s.clone(),
            v if phpjson::is_array(v) => crate::core::router_steps::php_string(db::dig(v, &["number"])).ok_or(c::NeedsPhp)?,
            _ => String::new(),
        };
        let sha = match item {
            v if phpjson::is_array(v) => match v.get("sha512").filter(|s| !s.is_null()) {
                Some(s) => Some(crate::core::router_steps::php_string(Some(s)).ok_or(c::NeedsPhp)?.to_ascii_lowercase()),
                None => None,
            },
            _ => None,
        };
        if !is_number(&number) {
            results.push(json!({"number": number.chars().take(32).collect::<String>(), "found": false, "error": "invalid_number"}));
            continue;
        }
        if let Some(s) = &sha {
            if !c::is_hex(s, 128) {
                results.push(json!({"number": number, "found": false, "error": "invalid_sha512"}));
                continue;
            }
        }
        if !views.iter().any(|(n, _)| *n == number) {
            let entry = match store.row_by_number(&number)? {
                Some(row) => {
                    let view = store.public_view(&row, None)?;
                    Some((row, view))
                }
                None => None,
            };
            views.push((number.clone(), entry));
        }
        let Some((_, Some((_, view)))) = views.iter().find(|(n, _)| *n == number) else {
            results.push(json!({"number": number, "found": false}));
            continue;
        };
        let verify_ok = view["verify"].get("ok") == Some(&Value::Bool(true));
        let ledger = view["ledgerIntact"] == Value::Bool(true);
        let checks: Vec<Value> = view["verify"]
            .get("checks")
            .and_then(Value::as_array)
            .map(|a| a.iter().map(|ch| json!({"id": ch["id"], "ok": ch["ok"] == Value::Bool(true)})).collect())
            .unwrap_or_default();
        let public = view["visibility"].as_str() == Some("public");
        let mut out = json!({
            "number": number, "found": true, "status": view["status"], "visibility": view["visibility"],
            "valid": verify_ok && ledger && view["status"].as_str() == Some("vigente"),
            "checks": checks, "ledgerIntact": ledger, "genTimeUtc": view["genTimeUtc"], "fingerprint": view["fingerprint"],
            "verifyUrl": store.verify_url(&number, None),
        });
        if let Some(s) = &sha {
            out["fileMatch"] = if !public {
                Value::Null
            } else {
                let digest = crate::core::router_steps::php_string(view["asset"].get("digest")).ok_or(c::NeedsPhp)?;
                let in_files = view["asset"].get("files").map(phpjson::values).unwrap_or_default().iter().any(|f| {
                    phpjson::is_array(f) && f.get("sha512").and_then(Value::as_str) == Some(s.as_str())
                });
                Value::Bool(c::hash_equals(&digest, s) || in_files)
            };
        }
        if public && view.get("aiProvenance").is_some_and(|v| !v.is_null()) {
            out["aiProvenance"] = view["aiProvenance"].clone();
        }
        results.push(out);
    }
    plan.out = Some(Out::Json(json!({"ok": true, "count": results.len(), "results": results}), 200));
    Ok(Some(plan))
}

/* ---------------------------------------------------------------- account ---------------------------------------------------------------- */

fn mine(store: &mut Store, ctx: &Ctx, sub: &str) -> P {
    let method = ctx.method.as_str();
    let post_ok = ["mine/requests", "mine/requests/seen", "mine/projects", "mine/projects/file", "mine/servers", "mine/seal"].contains(&sub);
    if method != "GET" && !(post_ok && method == "POST") {
        return Ok(Some(Plan::error("Método no permitido", 405)));
    }
    if method == "POST" && sub != "mine/requests/seen" {
        return Ok(None); // the account's writes stay in PHP
    }
    let session = match auth::auth_session(ctx) {
        Step::Go(s) => s,
        _ => return Ok(None),
    };
    let Some(session) = session else {
        return Ok(Some(Plan::json(json!({"ok": false, "code": "signin_required", "error": "Inicia sesión con tu cuenta para ver tus constancias."}), 401)));
    };
    let uid = session.uid.clone();
    if sub == "mine/projects" || sub == "mine/projects/file" {
        store.require_project_schema()?;
        let mut out = Vec::new();
        for project in store.rows("SELECT * FROM projects WHERE owner_uid = ?1 ORDER BY created_at DESC", &[&uid])? {
            if let Some(row) = store.row_by_number(&project.s("number"))? {
                out.push(project_out(store, ctx, &project, &row)?);
            }
        }
        let limits = project_limits(ctx)?;
        return Ok(Some(Plan::json(
            json!({"ok": true, "projects": out, "limits": limits, "domain": store.projects_domain_name(), "ready": projects_ready(ctx)?}),
            200,
        )));
    }
    if sub == "mine/requests/unseen" {
        require_requests(store)?;
        let unseen = requests_unseen(store, &uid)?;
        return Ok(Some(Plan::json(json!({"ok": true, "unseen": unseen}), 200).with_post(vec![
            Op::Set("Cache-Control", "private, max-age=60".into()),
            Op::Set("Vary", "Cookie".into()),
        ])));
    }
    if sub == "mine/requests/seen" {
        if method != "POST" {
            return Ok(Some(Plan::error("Método no permitido", 405)));
        }
        if !auth::origin_allowed(ctx) || ctx.header("sec-fetch-site").as_deref() == Some("cross-site") {
            return Ok(Some(Plan::error("Same-origin request required.", 403)));
        }
        require_requests(store)?;
        return Ok(Some(Plan { write: Some(Write::Seen(uid)), ..Default::default() }));
    }
    if sub == "mine/requests" {
        require_requests(store)?;
        let seen = seen_at(store, &uid)?;
        let mut list = Vec::new();
        for r in store.rows("SELECT * FROM seal_requests WHERE owner_uid = ?1 ORDER BY created_at DESC LIMIT 50", &[&uid])? {
            let mut o = request_out(&r)?;
            o["isNew"] = Value::Bool(!r.get("status").is("pending") && r.get("updated_at").int() > seen);
            list.push(o);
        }
        return Ok(Some(Plan::json(json!({"ok": true, "requests": list, "limits": {"pending": 5, "month": 20}}), 200)));
    }
    if sub == "mine" {
        if matches!(crate::core::gates::rental_active(ctx), Step::Php | Step::Halt(_)) {
            return Ok(None);
        }
        let rental = session.rental.as_ref().filter(|r| r.expires_at > auth::now());
        store.require_ots_schema()?;
        let mut items = Vec::new();
        let mut waiting = Vec::new();
        for row in for_account(store, &uid, &session.email, None)? {
            let credential = phpjson::decode(&row.get("credential_json").bytes())?.filter(db::php_truthy).unwrap_or(Value::Array(vec![]));
            let subject = db::dig(&credential, &["credentialSubject"]).cloned().unwrap_or(Value::Array(vec![]));
            let declaration = db::dig(&subject, &["declaration"]).cloned().unwrap_or(Value::Array(vec![]));
            let qsl = subject.get("qsl").filter(|q| phpjson::is_array(q)).cloned().unwrap_or(Value::Null);
            let number = row.s("number");
            let fingerprint = row.s("fingerprint");
            let ots = store.ots_proof(&number)?;
            let height = match &ots {
                Some((p, _)) if p.get("status").is("complete") => Value::from(p.get("bitcoin_height").int()),
                _ => Value::Null,
            };
            if ots.is_some() && height.is_null() {
                waiting.push(number.clone());
            }
            let verify = store.verify_url(&number, None);
            let mut m = Map::new();
            for (k, v) in &row.0 {
                if k != "credential_json" {
                    m.insert(k.clone(), v.json()?);
                }
            }
            m.insert("otsReady".into(), Value::Bool(ots.is_some()));
            m.insert("otsHeight".into(), height);
            m.insert("verifyUrl".into(), Value::String(store.verify_url(&number, Some(&fingerprint))));
            let ai = row.s("ai_use");
            m.insert("aiUseLabel".into(), db::ai_use_label(&ai).map(Value::from).unwrap_or(row.get("ai_use").json()?));
            m.insert("aiProvenance".into(), db::dig(&declaration, &["aiProvenance"]).cloned().unwrap_or(Value::Null));
            m.insert("aiProvenanceFiles".into(), db::dig(&declaration, &["aiProvenanceFiles"]).cloned().unwrap_or(Value::Null));
            m.insert("qsl".into(), qsl);
            m.insert(
                "badgeSnippet".into(),
                Value::String(format!(
                    "<a href=\"{verify}\" target=\"_blank\" rel=\"noopener\"><img src=\"https://{}/badge/{number}.svg\" alt=\"Constancia {number} verificable en Hashcod\" height=\"20\"></a>",
                    store.domain()
                )),
            );
            items.push(Value::Object(m));
        }
        if !waiting.is_empty() {
            // constanciaOtsPendingDue($pdo, 3600): the due ones are bumped and checked after the response by PHP
            let due = store.rows("SELECT number FROM ots_proofs WHERE status = 'pending' AND updated_at <= ?1 ORDER BY updated_at LIMIT 200", &[&(db::now() - 3600)])?;
            if due.iter().any(|d| waiting.contains(&d.s("number"))) {
                return Ok(None);
            }
        }
        let rental_v = rental.map(|r| json!({"plan": r.plan, "hours": r.hours, "startedAt": r.started_at, "expiresAt": r.expires_at})).unwrap_or(Value::Null);
        return Ok(Some(Plan::json(json!({"ok": true, "items": items, "canIssue": rental.is_some(), "rental": rental_v}), 200)));
    }
    if let Some(rest) = sub.strip_prefix("mine/file/") {
        let q = api_php::query_bytes(&ctx.query).ok_or(c::NeedsPhp)?;
        let inline = q.contains_key("inline");
        let mut plan = file(store, &uid, &session.email, rest, inline)?.ok_or(c::NeedsPhp)?;
        plan.debt_check = !(inline && sub.ends_with(".pdf"));
        return Ok(Some(plan));
    }
    Ok(None)
}

/// mine/file/{N}.{ots|content-credential.json|pdf|cod|jsonld}, only for a constancia of this account.
fn file(store: &Store, uid: &str, email: &str, rest: &str, inline: bool) -> Result<Option<Plan>, c::NeedsPhp> {
    let not_found = || Plan::error("Constancia no encontrada", 404);
    let Some(number) = rest.get(..14).filter(|n| is_number(n)) else { return Ok(Some(not_found())) };
    let ext = &rest[14..];
    if !matches!(ext, ".ots" | ".content-credential.json" | ".pdf" | ".cod" | ".jsonld") {
        return Ok(Some(not_found()));
    }
    if for_account(store, uid, email, Some(number))?.is_empty() {
        return Ok(Some(not_found()));
    }
    let Some(row) = store.row_by_number(number)? else { return Ok(None) };
    Ok(Some(match ext {
        ".ots" => match store.ots_proof(number)? {
            Some((p, proof)) => ots_send(&p, proof),
            None => Plan::error("El anclaje en Bitcoin aún no está disponible.", 404),
        },
        ".content-credential.json" => content_credential(store, &row, false)?,
        ".jsonld" => {
            let files = c::read_cod(&row.get("cod").bytes())?.unwrap_or_default();
            let bytes = c::cod_file(&files, "credential.json").unwrap_or(b"").to_vec();
            if bytes.is_empty() {
                Plan::error("Paquete incompleto", 500)
            } else {
                raw(
                    vec![
                        Op::Set("Content-Type", "application/vc+ld+json; charset=utf-8".into()),
                        Op::Set("Content-Disposition", format!("attachment; filename=\"{number}.credential.jsonld\"")),
                        Op::Set("Content-Length", bytes.len().to_string()),
                        Op::Set("Cache-Control", "private, no-store".into()),
                        Op::Set("X-Content-Type-Options", "nosniff".into()),
                    ],
                    bytes,
                )
            }
        }
        _ => {
            let is_pdf = ext == ".pdf";
            let bytes = if is_pdf {
                // constanciaStoredPdf(): only a PDF already rendered and cached (PHP renders a missing one)
                let fp = db::substr(&row.s("fingerprint"), 16);
                let path = store.data_dir.join("pdf").join(format!("{number}.v2.{fp}.pdf"));
                if !path.is_file() {
                    return Ok(None);
                }
                std::fs::read(&path).map_err(|_| c::NeedsPhp)?
            } else {
                row.get("cod").bytes()
            };
            let e = &ext[1..];
            raw(
                vec![
                    Op::Set("Content-Type", if is_pdf { "application/pdf" } else { "application/octet-stream" }.into()),
                    Op::Set("Content-Disposition", format!("{}; filename=\"{number}.{e}\"", if inline && is_pdf { "inline" } else { "attachment" })),
                    Op::Set("Content-Length", bytes.len().to_string()),
                    Op::Set("Cache-Control", "private, no-store".into()),
                    Op::Set("X-Content-Type-Options", "nosniff".into()),
                ],
                bytes,
            )
        }
    }))
}

/// `constanciaForAccount($pdo, $uid, $email, $number)`.
fn for_account(store: &Store, uid: &str, email: &str, number: Option<&str>) -> Result<Vec<Row>, c::NeedsPhp> {
    store.require("table", "constancia_owners")?;
    let sql = format!(
        "SELECT c.number, c.holder_name, c.asset_name, c.asset_type, c.version, c.visibility, c.status, c.tsa_gen_time, c.fingerprint, c.ai_use, c.credential_json, o.assigned_at
        FROM constancias c JOIN constancia_owners o ON o.number = c.number
        WHERE c.status = 'vigente' AND (o.owner_uid = ?1 OR (o.owner_uid IS NULL AND o.owner_email = ?2)){} ORDER BY o.assigned_at DESC LIMIT 200",
        if number.is_some() { " AND c.number = ?3" } else { "" }
    );
    let email = email.to_ascii_lowercase();
    match number {
        Some(n) => store.rows(&sql, &[&uid, &email, &n]),
        None => store.rows(&sql, &[&uid, &email]),
    }
}

fn require_requests(store: &Store) -> Result<(), c::NeedsPhp> {
    store.require("table", "seal_requests")?;
    store.require("table", "seal_request_seen")
}

fn seen_at(store: &Store, uid: &str) -> Result<i64, c::NeedsPhp> {
    Ok(store.row("SELECT seen_at FROM seal_request_seen WHERE owner_uid = ?1", &[&uid])?.map(|r| {
        let v = r.get("seen_at");
        if v.truthy() { v.int() } else { 0 }
    }).unwrap_or(0))
}

fn requests_unseen(store: &Store, uid: &str) -> Result<i64, c::NeedsPhp> {
    let seen = seen_at(store, uid)?;
    store.count("SELECT COUNT(*) FROM seal_requests WHERE owner_uid = ?1 AND status <> 'pending' AND updated_at > ?2", &[&uid, &seen])
}

/// `constanciaRequestOut($row, false)`.
fn request_out(row: &Row) -> Result<Value, c::NeedsPhp> {
    let p = phpjson::decode(&row.get("payload_json").bytes())?.filter(db::php_truthy).unwrap_or(Value::Array(vec![]));
    let status = row.s("status");
    let label = match status.as_str() {
        "pending" => Value::from("Pendiente"),
        "issued" => Value::from("Emitida"),
        "rejected" => Value::from("Rechazada"),
        _ => row.get("status").json()?,
    };
    let field = |k: &str| match &p {
        Value::Object(m) => m.get(k).filter(|v| !v.is_null()).cloned(),
        _ => None,
    };
    let files = match field("manifest") {
        Some(m) if phpjson::is_array(&m) => phpjson::count(&m) as i64,
        _ => 1,
    };
    Ok(json!({
        "id": row.get("id").json()?, "status": row.get("status").json()?, "statusLabel": label, "number": row.get("number").json()?,
        "reason": row.get("reason").json()?, "createdAt": row.get("created_at").int(), "updatedAt": row.get("updated_at").int(),
        "assetName": field("assetName").unwrap_or("".into()), "version": field("version").unwrap_or("".into()), "files": files,
    }))
}

/// `max(1, (int)(constanciaEnv($name) ?: $default))`.
fn env_int(ctx: &Ctx, name: &str, default: i64) -> Result<i64, c::NeedsPhp> {
    let v = db::cenv(ctx, name, "")?;
    let n = if v.is_empty() || v == "0" { default } else { phpjson::intval_str(&v)? };
    Ok(n.max(1))
}

/// `constanciaProjectLimits()`.
fn project_limits(ctx: &Ctx) -> Result<Value, c::NeedsPhp> {
    Ok(json!({
        "files": env_int(ctx, "HASHCOD_PROJECT_MAX_FILES", 200)?, "fileBytes": env_int(ctx, "HASHCOD_PROJECT_MAX_FILE_BYTES", 25 * 1048576)?,
        "projectBytes": env_int(ctx, "HASHCOD_PROJECT_MAX_BYTES", 100 * 1048576)?, "perAccount": env_int(ctx, "HASHCOD_PROJECT_MAX_PER_ACCOUNT", 3)?,
    }))
}

/// `constanciaProjectsReady()` (the ledger is SQLite here, so the database store is only the forced one).
fn projects_ready(ctx: &Ctx) -> Result<bool, c::NeedsPhp> {
    let flag = db::cenv(ctx, "HASHCOD_PROJECT_REQUIRE_STORE", "")?;
    let required = if !flag.is_empty() { flag == "1" } else { !crate::core::router_steps::php_trim(&std::env::var("RAILWAY_ENVIRONMENT_ID").unwrap_or_default()).is_empty() };
    if !required {
        return Ok(true);
    }
    // constanciaProjectStore()
    let endpoint = db::cenv(ctx, "HASHCOD_PROJECT_S3_ENDPOINT", "")?;
    let endpoint = endpoint.trim_end_matches('/');
    let bucket = db::cenv(ctx, "HASHCOD_PROJECT_S3_BUCKET", "")?;
    let key = db::cenv(ctx, "HASHCOD_PROJECT_S3_KEY_ID", "")?;
    let secret = db::cenv(ctx, "HASHCOD_PROJECT_S3_SECRET", "")?;
    let ep_ok = endpoint.len() > 8 && endpoint[..8].eq_ignore_ascii_case("https://") && {
        let rest = &endpoint[8..];
        let (host, port) = match rest.split_once(':') {
            Some((h, p)) => (h, Some(p)),
            None => (rest, None),
        };
        !host.is_empty()
            && host.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')
            && port.map_or(true, |p| (1..=5).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_digit()))
    };
    let bucket_ok = bucket.len() >= 3
        && bucket.len() <= 63
        && bucket.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'-')
        && !matches!(bucket.as_bytes()[0], b'.' | b'-')
        && !matches!(bucket.as_bytes()[bucket.len() - 1], b'.' | b'-');
    if ep_ok && bucket_ok && !key.is_empty() && !secret.is_empty() {
        return Ok(true);
    }
    Ok(db::cenv(ctx, "HASHCOD_PROJECT_STORE", "")?.to_ascii_lowercase() == "db")
}

/// A PHP array key as `array_keys()` gives it back: a canonical decimal integer string becomes an int.
fn php_key(k: &str) -> Value {
    let canonical = !k.is_empty()
        && (k == "0" || {
            let d = k.strip_prefix('-').unwrap_or(k);
            !d.is_empty() && !d.starts_with('0') && d.bytes().all(|b| b.is_ascii_digit())
        });
    match k.parse::<i64>() {
        Ok(i) if canonical => Value::from(i),
        _ => Value::String(k.to_string()),
    }
}

/// `constanciaProjectOut($pdo, $project, $row)`.
fn project_out(store: &Store, ctx: &Ctx, project: &Row, row: &Row) -> Result<Value, c::NeedsPhp> {
    let number = project.s("number");
    let files = store.rows("SELECT path, sha512, size FROM project_files WHERE number = ?1 ORDER BY path", &[&number])?;
    // constanciaProjectCommitted($row)
    let mut committed: Vec<(String, String)> = Vec::new();
    if row.get("manifest_json").truthy() {
        let decoded = phpjson::decode(&row.get("manifest_json").bytes())?;
        let items: Vec<Value> = match decoded {
            None => Vec::new(),
            Some(v) if phpjson::is_array(&v) => phpjson::values(&v).into_iter().cloned().collect(),
            Some(other) => vec![other],
        };
        for f in items {
            let Value::Object(m) = &f else { continue };
            let (Some(p), Some(s)) = (m.get("path").filter(|v| !v.is_null()), m.get("sha512").filter(|v| !v.is_null())) else { continue };
            let p = crate::core::router_steps::php_string(Some(p)).ok_or(c::NeedsPhp)?;
            let s = crate::core::router_steps::php_string(Some(s)).ok_or(c::NeedsPhp)?.to_ascii_lowercase();
            match committed.iter_mut().find(|(k, _)| *k == p) {
                Some(slot) => slot.1 = s,
                None => committed.push((p, s)),
            }
        }
    } else {
        committed.push((String::new(), row.s("digest").to_ascii_lowercase()));
    }
    let have: Vec<String> = files.iter().map(|f| f.s("path")).collect();
    let missing: Vec<Value> = if committed.iter().any(|(k, _)| k.is_empty()) {
        if files.is_empty() { vec![Value::from("(el archivo de la constancia)")] } else { vec![] }
    } else {
        committed.iter().filter(|(k, _)| !have.contains(k)).map(|(k, _)| php_key(k)).collect()
    };
    let monthly = {
        let v = db::cenv(ctx, "HASHCOD_PROJECT_MONTHLY_GB", "")?;
        let simple = !v.is_empty() && v.bytes().all(|b| b.is_ascii_digit() || b == b'.') && v.bytes().filter(|&b| b == b'.').count() <= 1 && !v.starts_with('.') && !v.ends_with('.');
        let gb = if v.is_empty() || v == "0" {
            5.0
        } else if simple {
            v.parse::<f64>().map_err(|_| c::NeedsPhp)?
        } else {
            return Err(c::NeedsPhp);
        };
        phpjson::float_to_int((gb * 1_000_000_000.0).max(1.0))
    };
    let month = c::gmdate_month(db::now());
    let usage = store.row("SELECT bytes, hits FROM project_usage WHERE number = ?1 AND month = ?2", &[&number, &month])?;
    let (ub, uh) = usage.map(|u| (u.get("bytes").int(), u.get("hits").int())).unwrap_or((0, 0));
    let status_taken = project.get("status").is("taken_down");
    Ok(json!({
        "number": project.get("number").json()?, "slug": project.get("slug").json()?,
        "url": format!("https://{}.{}", project.s("slug"), store.projects_domain_name()), "status": project.get("status").json()?,
        "constanciaStatus": row.get("status").json()?,
        "files": files.iter().map(|f| Ok(json!({"path": f.get("path").json()?, "size": f.get("size").int()}))).collect::<Result<Vec<_>, c::NeedsPhp>>()?,
        "usage": {"month": month, "bytes": ub, "hits": uh, "limit": monthly, "over": ub >= monthly},
        "takedownReason": if status_taken { Value::String(project.s("takedown_reason")) } else { Value::Null },
        "missing": missing, "bytes": files.iter().map(|f| f.get("size").int()).sum::<i64>(),
        "createdAt": project.get("created_at").int(), "updatedAt": project.get("updated_at").int(),
        "committed": committed.iter().map(|(p, s)| json!({"path": if p.is_empty() { Value::Null } else { Value::String(p.clone()) }, "sha512": s})).collect::<Vec<_>>(),
    }))
}

#[cfg(test)]
#[path = "constancia_tests.rs"]
mod tests;
