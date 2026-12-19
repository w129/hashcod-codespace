//! The mini neural network (neural-net.php): 9 nodes, 8 regions whose values are line integrals along their boundary,
//! one logistic output, trained online by one SGD step per finished session. Same maths in the same order (PHP floats
//! are IEEE doubles and the C library is the same), same files (`data_storage/neural/<ns>-<key>.json`, read-modify-write
//! under `flock`), same JSON.
//!
//! Only the local files are handled; with the shared store enabled the callers hand the request to PHP. Documents whose
//! content PHP would read through casts this does not reproduce are reported by `check_doc` before anything is written.

use std::path::PathBuf;

use serde_json::{json, Map, Value};

use super::phpjson::{self, NeedsPhp};
use super::state_files::{self, Locked};
use super::Ctx;

pub const N: usize = 9;
pub const R: usize = 8;
const LR: f64 = 0.6;
const CLIP: f64 = 5.0;

/// `neuralEnabled()`.
pub fn enabled() -> bool {
    std::env::var("L8_NEURAL").map(|v| v.to_ascii_lowercase() != "off").unwrap_or(true)
}

/* ------------------------------------------------------------ topology ------------------------------------------------------------ */

pub struct Region {
    pub key: Value,
    /// Boundary edges (a, b, share of the perimeter).
    pub edges: Vec<(usize, usize, f64)>,
}

pub struct Topology {
    pub regions: Vec<Region>,
}

/// `neuralTopology()`; `Err` where PHP throws (a missing or invalid file: an error page).
pub fn topology(ctx: &Ctx) -> Result<Topology, NeedsPhp> {
    let raw = std::fs::read(ctx.env.app_dir.join("config/neural-topology.json")).map_err(|_| NeedsPhp)?;
    let t = phpjson::decode(&raw)?.ok_or(NeedsPhp)?;
    let nodes = phpjson::get(&t, "nodes").ok_or(NeedsPhp)?;
    let regions = phpjson::get(&t, "regions").ok_or(NeedsPhp)?;
    if phpjson::count(nodes) != N || phpjson::count(regions) != R {
        return Err(NeedsPhp);
    }
    let mut pos: Vec<Option<(f64, f64)>> = vec![None; N];
    for n in phpjson::values(nodes) {
        let id = phpjson::get(n, "id").and_then(Value::as_u64).filter(|i| (*i as usize) < N).ok_or(NeedsPhp)? as usize;
        let x = phpjson::get(n, "x").and_then(Value::as_f64).ok_or(NeedsPhp)?;
        let y = phpjson::get(n, "y").and_then(Value::as_f64).ok_or(NeedsPhp)?;
        pos[id] = Some((x, y));
    }
    let mut out = Vec::new();
    for r in phpjson::values(regions) {
        let cycle: Vec<usize> = phpjson::values(phpjson::get(r, "cycle").ok_or(NeedsPhp)?)
            .iter()
            .map(|v| v.as_u64().map(|i| i as usize).filter(|i| *i < N).ok_or(NeedsPhp))
            .collect::<Result<_, _>>()?;
        let mut edges = Vec::new();
        for i in 0..cycle.len() {
            let (a, b) = (cycle[i], cycle[(i + 1) % cycle.len()]);
            let (pa, pb) = (pos[a].ok_or(NeedsPhp)?, pos[b].ok_or(NeedsPhp)?);
            edges.push((a, b, (pa.0 - pb.0).hypot(pa.1 - pb.1)));
        }
        let per = edges.iter().fold(0.0, |acc, e| acc + e.2);
        for e in edges.iter_mut() {
            e.2 /= per;
        }
        out.push(Region { key: phpjson::get(r, "key").cloned().unwrap_or(Value::Null), edges });
    }
    Ok(Topology { regions: out })
}

/* ------------------------------------------------------------ maths ------------------------------------------------------------ */

pub fn sigmoid(z: f64) -> f64 {
    if z >= 0.0 { 1.0 / (1.0 + (-z).exp()) } else { z.exp() / (1.0 + z.exp()) }
}

/// PHP's `max($a, $b)` / `min($a, $b)` on two floats: the first argument wins a tie.
fn pmax(a: f64, b: f64) -> f64 {
    if b > a { b } else { a }
}

fn pmin(a: f64, b: f64) -> f64 {
    if b < a { b } else { a }
}

fn clamp01(v: f64) -> f64 {
    if v.is_finite() { pmax(0.0, pmin(1.0, v)) } else { 0.0 }
}

/// `neuralLn01($v, $cap)`.
fn ln01(v: f64, cap: f64) -> f64 {
    clamp01((1.0 + pmax(0.0, v)).ln() / (1.0 + cap).ln())
}

/// The model's parameters as PHP holds them (all read as doubles; ints in the JSON are exact).
#[derive(Debug, Clone)]
pub struct Params {
    pub w: [f64; N],
    pub v: [f64; R],
    pub b: f64,
}

pub struct Forward {
    pub z: [f64; R],
    pub s: [f64; R],
    pub p: f64,
}

/// `neuralForward($st, $x)`.
pub fn forward(st: &Params, x: &[f64; N], topo: &Topology) -> Forward {
    let (mut z, mut s) = ([0.0; R], [0.0; R]);
    let mut logit = st.b;
    for (k, r) in topo.regions.iter().enumerate() {
        let mut zk = 0.0;
        for &(a, b, l) in &r.edges {
            zk += 0.5 * (st.w[a] * x[a] + st.w[b] * x[b]) * l;
        }
        z[k] = zk;
        s[k] = zk.tanh();
        logit += st.v[k] * s[k];
    }
    Forward { z, s, p: sigmoid(logit) }
}

/// `neuralLr($steps)`.
pub fn lr(steps: i64) -> f64 {
    pmax(0.005, LR / (1.0 + steps as f64 / 50.0).sqrt())
}

fn clip(v: f64) -> f64 {
    pmax(-CLIP, pmin(CLIP, v))
}

/// The gradient step of `neuralStep` on the parameters; returns the sample's loss (the counters are updated by the
/// caller on the document).
pub fn step(st: &mut Params, x: &[f64; N], y: f64, topo: &Topology, lr: f64) -> f64 {
    let f = forward(st, x, topo);
    let dz0 = f.p - y;
    let mut dw = [0.0; N];
    let mut dv = [0.0; R];
    for (k, r) in topo.regions.iter().enumerate() {
        dv[k] = dz0 * f.s[k];
        let dzk = dz0 * st.v[k] * (1.0 - f.s[k].powf(2.0));
        for &(a, b, l) in &r.edges {
            dw[a] += dzk * 0.5 * x[a] * l;
            dw[b] += dzk * 0.5 * x[b] * l;
        }
    }
    for i in 0..N {
        st.w[i] = clip(st.w[i] - lr * dw[i]);
    }
    for k in 0..R {
        st.v[k] = clip(st.v[k] - lr * dv[k]);
    }
    st.b = clip(st.b - lr * dz0);
    let pp = pmin(1.0 - 1e-9, pmax(1e-9, f.p));
    -(y * pp.ln() + (1.0 - y) * (1.0 - pp).ln())
}

/// `neuralFeatures($in, $ctx)`: every value clamped to [0, 1].
pub fn features(input: &Value, pushes_24h: i64, minutes_since_deploy: Option<f64>) -> Result<[f64; N], NeedsPhp> {
    let f = |k: &str| phpjson::floatval(phpjson::get(input, k));
    Ok([
        ln01(pushes_24h as f64, 20.0),
        if phpjson::empty(phpjson::get(input, "periodo_activo")) { 0.0 } else { 1.0 },
        clamp01(f("periodo_dias")? / 60.0),
        ln01(f("acciones")?, 2000.0),
        ln01(f("ejecuciones")?, 50.0),
        match minutes_since_deploy {
            None => 0.0,
            Some(m) => clamp01((-pmax(0.0, m) / 60.0).exp()),
        },
        ln01(f("errores")?, 50.0),
        clamp01(f("latencia_ms")? / 5000.0),
        0.0,
    ])
}

/* ------------------------------------------------------------ documents ------------------------------------------------------------ */

/// `neuralDir()`: `L8_NEURAL_DIR`, else `data_storage/neural` (made when missing).
fn dir(ctx: &Ctx) -> PathBuf {
    let d = match std::env::var("L8_NEURAL_DIR") {
        Ok(v) if !v.is_empty() => PathBuf::from(v),
        _ => ctx.env.app_dir.join("data_storage/neural"),
    };
    state_files::mkdir_0700(&d);
    d
}

/// The file of a document: `preg_replace('/[^A-Za-z0-9_-]/', '', "$ns-$key")`.
pub fn doc_path(ctx: &Ctx, ns: &str, key: &str) -> PathBuf {
    let name: String = format!("{ns}-{key}").chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-').collect();
    dir(ctx).join(format!("{name}.json"))
}

fn decode_doc(raw: &[u8]) -> Result<Option<Value>, NeedsPhp> {
    if raw.is_empty() {
        return Ok(None);
    }
    Ok(phpjson::decode(raw)?.filter(phpjson::is_array))
}

/// `neuralRead($ns, $key)`.
pub fn read(ctx: &Ctx, ns: &str, key: &str) -> Result<Option<Value>, NeedsPhp> {
    match std::fs::read(doc_path(ctx, ns, key)) {
        Ok(raw) => Ok(phpjson::decode(&raw)?.filter(phpjson::is_array)),
        Err(_) => Ok(None),
    }
}

/// `neuralUpdate($ns, $key, $fn)` on a file: `$fn` returns `None` to leave the document as it is. Returns the new value
/// (or the unchanged one), `None` when the file cannot be opened.
pub fn update(ctx: &Ctx, ns: &str, key: &str, f: impl FnOnce(Option<Value>) -> Result<Option<Value>, NeedsPhp>) -> Result<Option<Value>, NeedsPhp> {
    let path = doc_path(ctx, ns, key);
    let Some(mut h) = Locked::open(&path) else { return Ok(None) };
    let current = decode_doc(&h.read_all())?;
    match f(current.clone())? {
        None => Ok(current),
        Some(new) => {
            h.replace(&phpjson::encode(&new, phpjson::UNICODE));
            state_files::chmod(&path, 0o600);
            Ok(Some(new))
        }
    }
}

/// A list of numbers as PHP indexes it (`$a[0]` … `$a[n-1]`), or `None` when it is not one.
fn number_list(v: Option<&Value>, n: usize) -> Option<Vec<f64>> {
    let v = v?;
    let items: Vec<&Value> = match v {
        Value::Array(a) => a.iter().collect(),
        Value::Object(m) if m.keys().enumerate().all(|(i, k)| *k == i.to_string()) => m.values().collect(),
        _ => return None,
    };
    if items.len() != n {
        return None;
    }
    items.iter().map(|x| x.as_f64()).collect()
}

/// `neuralValidState($s)`, with the extra condition that PHP would index its arrays as lists (checked by `check_doc`).
pub fn valid_state(s: Option<&Value>) -> bool {
    let Some(s) = s.filter(|s| phpjson::is_array(s)) else { return false };
    let lists = [("w", N), ("v", R), ("x_ema", N)];
    for (k, n) in lists {
        match phpjson::get(s, k) {
            Some(v) if phpjson::is_array(v) && phpjson::count(v) == n => {}
            _ => return false,
        }
    }
    let mut all: Vec<Option<&Value>> = Vec::new();
    for (k, _) in lists {
        all.extend(phpjson::values(phpjson::get(s, k).expect("checked")).into_iter().map(Some));
    }
    all.push(phpjson::get(s, "b"));
    all.iter().all(|x| matches!(x, Some(Value::Number(n)) if n.as_f64().is_some_and(|f| f.is_finite() && f.abs() <= 1e3)))
}

/// `neuralDefaultState()`.
pub fn default_state() -> Value {
    let list = |v: f64, n: usize| Value::Array(vec![phpjson::num(v); n]);
    json!({"version": 1, "w": list(1.0, N), "v": list(0.1, R), "b": phpjson::num(0.0), "steps": 0, "clean": 0, "dropped": 0,
        "loss_ema": null, "x_ema": list(0.0, N), "x_n": 0, "updated_at": null})
}

/// `neuralLoadState()`.
pub fn load_state(ctx: &Ctx) -> Result<Value, NeedsPhp> {
    let s = read(ctx, "neural", "model")?;
    Ok(if valid_state(s.as_ref()) { s.expect("valid") } else { default_state() })
}

fn int_or_null(v: Option<&Value>) -> bool {
    matches!(v, None | Some(Value::Null)) || v.and_then(Value::as_i64).is_some()
}

/// Whether a document holds only what this port reads exactly as PHP does. `Err` sends the request to PHP before
/// anything is written.
pub fn check_doc(ctx: &Ctx, ns: &str, key: &str) -> Result<(), NeedsPhp> {
    let path = doc_path(ctx, ns, key);
    let Ok(raw) = std::fs::read(&path) else { return Ok(()) };
    let Some(d) = phpjson::decode(&raw)?.filter(phpjson::is_array) else { return Ok(()) };
    let ok = match (ns, key) {
        ("neural", "model") => {
            !valid_state(Some(&d))
                || (["w", "v", "x_ema"].iter().zip([N, R, N]).all(|(k, n)| number_list(phpjson::get(&d, k), n).is_some())
                    && ["steps", "clean", "dropped", "x_n"].iter().all(|k| int_or_null(phpjson::get(&d, k)))
                    && matches!(phpjson::get(&d, "loss_ema"), None | Some(Value::Number(_))))
        }
        ("neural", "ctx") => {
            matches!(phpjson::get(&d, "pushes"), Some(p) if phpjson::values(p).iter().all(|t| t.is_number()) && phpjson::is_array(p))
                && int_or_null(phpjson::get(&d, "last_push"))
        }
        ("neural-sess", _) => match phpjson::get(&d, "in") {
            None => true,
            Some(input) => {
                phpjson::is_array(input)
                    && ["acciones", "ejecuciones", "errores", "latencia_ms", "periodo_dias"].iter().all(|k| phpjson::floatval(phpjson::get(input, k)).is_ok())
            }
        },
        _ => true,
    };
    if ok { Ok(()) } else { Err(NeedsPhp) }
}

/* ------------------------------------------------------------ learning ------------------------------------------------------------ */

/// `neuralContext($now)`: pushes in the last 24 h and minutes since the last one.
pub fn context(ctx: &Ctx, now: i64) -> Result<(i64, Option<f64>), NeedsPhp> {
    let c = read(ctx, "neural", "ctx")?;
    let (pushes, last) = match &c {
        Some(c) => (
            phpjson::get(c, "pushes").map(|p| phpjson::values(p).into_iter().filter(|t| t.as_f64().is_some_and(|t| t > (now - 86400) as f64)).count() as i64).unwrap_or(0),
            phpjson::intval(phpjson::get(c, "last_push"))?,
        ),
        None => (0, 0),
    };
    Ok((pushes, (last > 0).then(|| pmax(0.0, (now - last) as f64 / 60.0))))
}

/// `neuralNoteRepoEvent($ts)`.
pub fn note_repo_event(ctx: &Ctx, ts: i64) -> Result<(), NeedsPhp> {
    update(ctx, "neural", "ctx", |c| {
        let mut c = c.unwrap_or_else(|| json!({"pushes": [], "last_push": 0}));
        let mut pushes: Vec<Value> = phpjson::values(phpjson::get(&c, "pushes").ok_or(NeedsPhp)?).into_iter().cloned().collect();
        pushes.push(json!(ts));
        let mut pushes: Vec<Value> = pushes.into_iter().filter(|t| t.as_f64().is_some_and(|t| t > (ts - 86400) as f64)).collect();
        let skip = pushes.len().saturating_sub(200);
        pushes = pushes.split_off(skip);
        let last = phpjson::intval(phpjson::get(&c, "last_push"))?.max(ts);
        let m = c.as_object_mut().ok_or(NeedsPhp)?;
        m.insert("pushes".into(), Value::Array(pushes));
        m.insert("last_push".into(), json!(last));
        Ok(Some(c))
    })?;
    Ok(())
}

fn sid_ok(sid: &str) -> bool {
    phpjson::dollar_match(sid, |s| (16..=32).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))
}

/// `neuralPulse($sid, $kind, $in, $now)`: `true` when it trained (PHP's non-null result).
pub fn pulse(ctx: &Ctx, topo: &Topology, sid: &str, kind: &str, input: &Value, now: i64, gmdate: &str) -> Result<bool, NeedsPhp> {
    if !sid_ok(sid) || !(kind == "hb" || kind == "bye") {
        return Ok(false);
    }
    let clamp = |k: &str, hi: f64| -> Result<i64, NeedsPhp> {
        // (int)min($hi, max(0, $in[$k] ?? 0)) for numbers (other types are ruled out by the caller).
        let v = match phpjson::get(input, k) {
            None => 0.0,
            Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
            Some(_) => return Err(NeedsPhp),
        };
        Ok(phpjson::float_to_int(pmin(hi, pmax(0.0, v))))
    };
    let inp = json!({
        "acciones": clamp("acciones", 1e6)?, "ejecuciones": clamp("ejecuciones", 1e5)?, "errores": clamp("errores", 1e5)?,
        "latencia_ms": clamp("latencia_ms", 60000.0)?, "periodo_activo": !phpjson::empty(phpjson::get(input, "periodo_activo")),
        "periodo_dias": clamp("periodo_dias", 60.0)?,
    });
    let sess = update(ctx, "neural-sess", sid, |s| {
        if let Some(s) = &s {
            if !phpjson::empty(phpjson::get(s, "closed")) {
                return Ok(None);
            }
        }
        let first = s.as_ref().and_then(|s| phpjson::get(s, "first").cloned()).unwrap_or_else(|| json!(now));
        Ok(Some(json!({"in": inp, "first": first, "last": now, "closed": kind == "bye", "pending_train": kind == "bye"})))
    })?;
    if kind == "bye" && sess.as_ref().is_some_and(|s| !phpjson::empty(phpjson::get(s, "pending_train"))) {
        return finalize(ctx, topo, sid, 1.0, now, gmdate);
    }
    Ok(false)
}

/// `neuralFinalize($sid, $y, $now)`: `true` when it trained.
pub fn finalize(ctx: &Ctx, topo: &Topology, sid: &str, y: f64, now: i64, gmdate: &str) -> Result<bool, NeedsPhp> {
    let mut taken: Option<Value> = None;
    update(ctx, "neural-sess", sid, |s| {
        let Some(mut s) = s else { return Ok(None) };
        if phpjson::empty(phpjson::get(&s, "pending_train")) {
            return Ok(None);
        }
        taken = Some(phpjson::get(&s, "in").cloned().unwrap_or(Value::Null));
        let m = s.as_object_mut().ok_or(NeedsPhp)?;
        m.insert("pending_train".into(), json!(false));
        m.insert("closed".into(), json!(true));
        Ok(Some(s))
    })?;
    let Some(taken) = taken else { return Ok(false) };
    let (pushes, minutes) = context(ctx, now)?;
    let x = features(&taken, pushes, minutes)?;
    update(ctx, "neural", "model", |st| {
        let mut st = if valid_state(st.as_ref()) { st.expect("valid") } else { default_state() };
        train_document(&mut st, &x, y, topo, gmdate)?;
        Ok(Some(st))
    })?;
    Ok(true)
}

fn get_list(st: &Value, k: &str, n: usize) -> Result<Vec<f64>, NeedsPhp> {
    number_list(phpjson::get(st, k), n).ok_or(NeedsPhp)
}

/// The model update of `neuralFinalize` on the stored document: `neuralStep` (parameters, counters, loss average,
/// `updated_at`), then the running mean of the inputs.
fn train_document(st: &mut Value, x: &[f64; N], y: f64, topo: &Topology, gmdate: &str) -> Result<(), NeedsPhp> {
    let w = get_list(st, "w", N)?;
    let v = get_list(st, "v", R)?;
    let mut p = Params { w: w.try_into().map_err(|_| NeedsPhp)?, v: v.try_into().map_err(|_| NeedsPhp)?, b: phpjson::get(st, "b").and_then(Value::as_f64).ok_or(NeedsPhp)? };
    let int = |st: &Value, k: &str| -> Result<i64, NeedsPhp> {
        match phpjson::get(st, k) {
            None => Ok(0),
            Some(v) => v.as_i64().ok_or(NeedsPhp),
        }
    };
    let steps = int(st, "steps")?;
    let rate = lr(steps);
    let loss = step(&mut p, x, y, topo, rate);
    let loss_ema = match phpjson::get(st, "loss_ema") {
        None => loss,
        Some(prev) => 0.95 * prev.as_f64().ok_or(NeedsPhp)? + 0.05 * loss,
    };
    let (clean, dropped) = (int(st, "clean")?, int(st, "dropped")?);
    let x_n = int(st, "x_n")? + 1;
    let a = 1.0 / x_n.min(50) as f64;
    let x_ema = get_list(st, "x_ema", N)?;
    let m: &mut Map<String, Value> = st.as_object_mut().ok_or(NeedsPhp)?;
    m.insert("w".into(), Value::Array(p.w.iter().map(|f| phpjson::num(*f)).collect()));
    m.insert("v".into(), Value::Array(p.v.iter().map(|f| phpjson::num(*f)).collect()));
    m.insert("b".into(), phpjson::num(p.b));
    m.insert("steps".into(), json!(steps + 1));
    if y > 0.5 {
        m.insert("clean".into(), json!(clean + 1));
    } else {
        m.insert("dropped".into(), json!(dropped + 1));
    }
    m.insert("loss_ema".into(), phpjson::num(loss_ema));
    m.insert("updated_at".into(), json!(gmdate));
    m.insert("x_n".into(), json!(x_n));
    let ema: Vec<Value> = x_ema.iter().zip(x.iter()).map(|(e, v)| phpjson::num((1.0 - a) * e + a * v)).collect();
    m.insert("x_ema".into(), Value::Array(ema));
    Ok(())
}

/// `neuralDropped($prevSid, $now)`: `true` when it trained.
pub fn dropped(ctx: &Ctx, topo: &Topology, prev: &str, now: i64, gmdate: &str) -> Result<bool, NeedsPhp> {
    if !sid_ok(prev) {
        return Ok(false);
    }
    let Some(s) = read(ctx, "neural-sess", prev)? else { return Ok(false) };
    if !phpjson::empty(phpjson::get(&s, "closed")) {
        return Ok(false);
    }
    update(ctx, "neural-sess", prev, |s| {
        let Some(mut s) = s else { return Ok(None) };
        if !phpjson::empty(phpjson::get(&s, "closed")) {
            return Ok(None);
        }
        s.as_object_mut().ok_or(NeedsPhp)?.insert("pending_train".into(), json!(true));
        Ok(Some(s))
    })?;
    finalize(ctx, topo, prev, 0.0, now, gmdate)
}

fn round_num(v: f64, places: i32) -> Value {
    phpjson::num(phpjson::round(v, places))
}

/// `neuralStatus()`.
pub fn status(ctx: &Ctx, topo: &Topology, now: i64) -> Result<Map<String, Value>, NeedsPhp> {
    let st = load_state(ctx)?;
    let (pushes, minutes) = context(ctx, now)?;
    let mut x: [f64; N] = get_list(&st, "x_ema", N)?.try_into().map_err(|_| NeedsPhp)?;
    x[0] = ln01(pushes as f64, 20.0);
    x[5] = match minutes {
        None => 0.0,
        Some(m) => clamp01((-m / 60.0).exp()),
    };
    let p = Params {
        w: get_list(&st, "w", N)?.try_into().map_err(|_| NeedsPhp)?,
        v: get_list(&st, "v", R)?.try_into().map_err(|_| NeedsPhp)?,
        b: phpjson::get(&st, "b").and_then(Value::as_f64).ok_or(NeedsPhp)?,
    };
    let f = forward(&p, &x, topo);
    let mut desglose = Map::new();
    for (k, r) in topo.regions.iter().enumerate() {
        let key = phpjson::strval(Some(&r.key))?;
        desglose.insert(key, json!({"integral_cruda": round_num(f.z[k], 4), "salida_activada": round_num(f.s[k], 4), "peso": round_num(p.v[k], 4)}));
    }
    let raw = |k: &str| st.get(k).cloned().unwrap_or(Value::Null);
    let mut out = Map::new();
    out.insert("pasos_entrenados".into(), raw("steps"));
    out.insert("sesiones".into(), json!({"limpias": raw("clean"), "caidas": raw("dropped")}));
    out.insert("perdida_media".into(), match phpjson::get(&st, "loss_ema") {
        None => Value::Null,
        Some(l) => round_num(l.as_f64().ok_or(NeedsPhp)?, 4),
    });
    out.insert("pesos_nodos".into(), Value::Array(p.w.iter().map(|w| round_num(*w, 4)).collect()));
    out.insert("sesgo".into(), round_num(p.b, 4));
    out.insert("entrada_tipica".into(), Value::Array(x.iter().map(|v| round_num(*v, 4)).collect()));
    out.insert("contexto".into(), json!({"pushes_24h": pushes, "minutos_desde_deploy": minutes.map(|m| round_num(m, 1))}));
    out.insert("evaluacion_actual".into(), json!({"prediccion_global": round_num(f.p, 4), "desglose_secuencia_grupos": Value::Object(desglose)}));
    out.insert("actualizado".into(), raw("updated_at"));
    Ok(out)
}

/// `neuralVerifyWebhook($body, $signature, $secret, $timestamp, $now)`.
pub fn verify_webhook(body: &[u8], signature: &str, secret: &str, timestamp: i64, now: i64) -> bool {
    use hmac::{Hmac, Mac};
    if secret.is_empty() || (now - timestamp).abs() > 600 {
        return false;
    }
    let ok = |s: &str| s.len() == 71 && s.starts_with("sha256=") && s[7..].bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
    if !phpjson::dollar_match(signature, ok) {
        return false;
    }
    let given = &signature[7..71];
    let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(secret.as_bytes()).expect("any key length");
    mac.update(format!("{timestamp}.").as_bytes());
    mac.update(body);
    let expected: String = mac.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect();
    expected == given
}

use sha2::Sha256;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maths() {
        assert_eq!(sigmoid(0.0), 0.5);
        assert!((sigmoid(-800.0)).is_finite());
        assert_eq!(lr(0), 0.6);
        assert_eq!(lr(1_000_000_000), 0.005);
        assert_eq!(clip(7.0), 5.0);
        assert_eq!(clip(-7.0), -5.0);
        assert_eq!(ln01(-3.0, 20.0), 0.0);
        assert!(valid_state(Some(&default_state())));
        assert!(!valid_state(Some(&json!({"w": [1], "v": [], "x_ema": [], "b": 0}))));
        let now = 1_797_642_058;
        let body = b"{\"event\":\"push\"}";
        use hmac::{Hmac, Mac};
        let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(b"s3cret").unwrap();
        mac.update(format!("{now}.").as_bytes());
        mac.update(body);
        let sig: String = mac.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect();
        assert!(verify_webhook(body, &format!("sha256={sig}"), "s3cret", now, now + 5));
        assert!(verify_webhook(body, &format!("sha256={sig}\n"), "s3cret", now, now + 5));
        assert!(!verify_webhook(body, &format!("sha256={sig}"), "s3cret", now, now + 601));
        assert!(!verify_webhook(body, &format!("sha256={sig}"), "other", now, now));
    }
}
