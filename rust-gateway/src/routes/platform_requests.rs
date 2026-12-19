//! `/api/platform-requests` (GET), moved from `platform-requests-api.php`: the visitor's own tokenization requests, read
//! from the edge function with the token of the signed period cookie.
//!
//! The period guard is `core::gates::platform_period_guard` (it hands the request to PHP until it is ported). After the
//! edge call, a request name that is neither a string, an integer, a boolean nor null (PHP's float-to-string cast is not
//! reproduced) and an answer serde_json cannot decode like PHP go to PHP; `tokenization.mine` only reads.

use serde_json::{json, Value};

use crate::core::platform_access as pa;
use crate::core::{auth, gates, hcs, security, Ctx, Reply, Step};
use crate::{step, State};

pub const PATH: &str = "/api/platform-requests";
const STATES: [&str; 5] = ["pending", "in_progress", "delayed", "awaiting_payment", "completed"];

pub fn route_for(path: &str) -> Option<super::Route> {
    (path == PATH).then_some(super::Route { handler: handle, max_body: 0 })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> super::Fut<'a> {
    Box::pin(run(state, ctx))
}

fn fail<T>(ctx: &Ctx, error: &str, status: u16) -> Step<T> {
    pa::halt(ctx, json!({"ok": false, "error": error}), status)
}

/// `/^HC-\d{4}-\d{6}$/D`.
fn is_constancia_number(v: &str) -> bool {
    let b = v.as_bytes();
    b.len() == 14 && v.starts_with("HC-") && b[7] == b'-' && b[3..7].iter().chain(&b[8..]).all(u8::is_ascii_digit)
}

/// `mb_substr((string)$v, 0, 255)`; `None` where the cast is not reproduced (floats; arrays would print a warning, which
/// is hidden, and give "Array").
fn name_of(v: Option<&Value>) -> Option<String> {
    let s = match v {
        None | Some(Value::Null) | Some(Value::Bool(false)) => String::new(),
        Some(Value::Bool(true)) => "1".into(),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => n.as_i64()?.to_string(),
        Some(Value::Array(_)) | Some(Value::Object(_)) => "Array".into(),
    };
    Some(s.chars().take(255).collect())
}

/// `(int)$v` of a decoded JSON value; `None` where PHP's conversion is not reproduced (floats out of range).
fn int_of(v: Option<&Value>) -> Option<i64> {
    Some(match v {
        None | Some(Value::Null) | Some(Value::Bool(false)) => 0,
        Some(Value::Bool(true)) => 1,
        Some(Value::Number(n)) => match n.as_i64() {
            Some(i) => i,
            None => {
                let f = n.as_f64()?;
                if !f.is_finite() || f.abs() >= 9.2e18 {
                    return None;
                }
                f.trunc() as i64
            }
        },
        Some(Value::String(s)) => hcs::int_of_str(s),
        Some(Value::Array(a)) => i64::from(!a.is_empty()),
        Some(Value::Object(m)) => i64::from(!m.is_empty()),
    })
}

fn string_or_null(v: Option<&Value>) -> Value {
    match v {
        Some(Value::String(s)) => json!(s),
        _ => Value::Null,
    }
}

async fn run(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    let client_ip = step!(security::client_ip(ctx));
    // The period guard (no Pro, so no peak counters) only reads: ask it first whether PHP must answer, so the security
    // layer's counters are not moved for a request PHP then serves.
    if let Step::Php = gates::platform_period_guard(state, &mut pa::probe_copy(ctx), false, true).await {
        return Step::Php;
    }
    if ctx.method.as_str().to_ascii_uppercase() != "GET" {
        return fail(ctx, "Method not allowed.", 405);
    }
    if pa::server_var(ctx, "HTTP_ORIGIN").is_some() && !auth::origin_allowed(ctx) {
        return fail(ctx, "Same-origin request required.", 403);
    }
    if pa::cross_site(ctx) {
        return fail(ctx, "Same-origin request required.", 403);
    }
    step!(pa::bootstrap_status(ctx));
    step!(gates::platform_period_guard(state, ctx, false, true).await);
    let token = match step!(auth::period_data(ctx)).as_ref().and_then(|d| pa::get(d, "token")) {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(t)) => t.clone(),
        Some(other) => pa::php_str(Some(other)),
    };
    let response = step!(hcs::call(&state.edge, ctx, &client_ip, "tokenization.mine", Some(&json!({"token": token})), hcs::AccountPro::NoAccount).await);
    let data = step!(hcs::decode_php(&response.raw));
    let ok = data.as_ref().and_then(|d| pa::get(d, "ok")).and_then(Value::as_bool);
    let (Some(data), Some(ok)) = (data.as_ref(), ok) else { return fail(ctx, "No se pudo consultar tus solicitudes.", 503) };
    if !ok {
        let status = if [403, 429].contains(&response.status) { response.status } else { 503 };
        return fail(ctx, "No se pudo consultar tus solicitudes.", status);
    }
    let rows: Vec<&Value> = match pa::get(data, "requests") {
        Some(Value::Array(items)) => items.iter().take(25).collect(),
        Some(Value::Object(map)) => map.values().take(25).collect(),
        _ => Vec::new(),
    };
    let mut requests = Vec::new();
    for row in rows {
        if !(row.is_object() || row.is_array()) {
            continue;
        }
        let Some(id) = pa::get(row, "id").and_then(Value::as_str).filter(|id| pa::is_receipt(id)) else { continue };
        let Some(name) = name_of(pa::get(row, "name")) else { return Step::Php };
        let status = match pa::get(row, "status") {
            Some(Value::String(s)) if STATES.contains(&s.as_str()) => s.clone(),
            _ => "pending".into(),
        };
        let certificate = pa::get(row, "certificateId").and_then(Value::as_str).filter(|c| pa::is_receipt(c)).map_or(Value::Null, |c| json!(c));
        let constancia = pa::get(row, "constanciaNumber").and_then(Value::as_str).filter(|c| is_constancia_number(c)).map_or(Value::Null, |c| json!(c));
        requests.push(json!({
            "id": id, "name": name, "status": status,
            "createdAt": string_or_null(pa::get(row, "createdAt")), "updatedAt": string_or_null(pa::get(row, "updatedAt")),
            "certificateId": certificate, "constanciaNumber": constancia,
        }));
    }
    let quota = match pa::get(data, "quota") {
        Some(q @ (Value::Object(_) | Value::Array(_))) => q.clone(),
        _ => json!([]),
    };
    let Some(used) = int_of(pa::get(&quota, "used")) else { return Step::Php };
    Step::Go(std::mem::take(&mut ctx.out).hcs_json(&json!({"ok": true, "quota": {"used": used.max(0), "limit": 25}, "requests": requests}), 200))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn php_shapes() {
        assert!(is_constancia_number("HC-2026-000123"));
        assert!(!is_constancia_number("HC-2026-00012"));
        assert!(!is_constancia_number("HC-2026-0001234"));
        assert!(!is_constancia_number("hc-2026-000123"));
        assert_eq!(name_of(Some(&json!(12))).unwrap(), "12");
        assert_eq!(name_of(Some(&json!([1]))).unwrap(), "Array");
        assert!(name_of(Some(&json!(1.5))).is_none());
        assert_eq!(name_of(Some(&json!("ñ".repeat(300)))).unwrap().chars().count(), 255);
        assert_eq!(int_of(Some(&json!("12abc"))), Some(12));
        assert_eq!(int_of(Some(&json!(-3.9))), Some(-3));
        assert_eq!(int_of(Some(&json!({"a": 1}))), Some(1));
        assert_eq!(int_of(Some(&json!(1e300))), None);
    }
}

#[cfg(test)]
mod parity {
    use super::super::platform_period::harness::*;
    use super::*;

    /// Until `core::gates::platform_period_guard` is ported it hands every request to PHP, and so does this route, before
    /// the security layer counts it.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn waits_for_the_period_guard() {
        let Some(_guard) = quiet_env().await else { return };
        let pair = Pair::new(&[]).await;
        let h = browser("10.37.0.1");
        let probe = pair.rust(handle, "GET", PATH, &refs(&h), b"").await;
        let mut ctx = pa::probe_copy(&crate::core::Ctx {
            method: hyper::Method::GET,
            path: PATH.into(),
            query: String::new(),
            headers: Default::default(),
            remote_addr: "127.0.0.1".parse().unwrap(),
            cookies: Default::default(),
            body: vec![],
            out: Reply::new(),
            env: pair.state.env.clone(),
        });
        if let Step::Php = gates::platform_period_guard(&pair.state, &mut ctx, false, true).await {
            assert!(probe.is_none());
        }
    }
}
