//! HIN (Hashcod Integral Net) networks, as the PHP libraries build, train, prune, sign and export them: hin-lib.php
//! (topology, maths, package, validation), hin-prune-lib.php (demo dataset, SGD, Optimal Brain Damage / Surgeon),
//! hin-export-lib.php (the two-layer linear form), hin-card-sign.php (signed cards stored under data_storage/hin_cards),
//! hin-factory-gate-lib.php (the rotating gate code) and hin-package-lib.php (the signed export .zip).
//!
//! The arithmetic is done in the same order as PHP, with the same libm functions (tanh, exp, log, sqrt, hypot, pow),
//! PHP's `round()`, `max()`/`min()` (first argument kept on ties) and `mt_rand()`, so every float comes out bit for bit
//! as PHP computes it (tests compare with the real PHP code).

use std::io::Write;
use std::path::PathBuf;

use hmac::{Hmac, Mac};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use super::phpjson::{self, num};
use super::{Ctx, Step};

pub const MIN_N: i64 = 3;
pub const MAX_N: i64 = 13;
const MIN_Y: f64 = 0.1;
const MAX_Y: f64 = 2.0;
const BASE_LR: f64 = 0.6;
const LR_FLOOR: f64 = 0.005;
const BASE_CLIP: f64 = 5.0;
const CLIP_CEILING: f64 = 7.5;

/// PHP's `max($a, $b)` on floats: `$b` only when strictly greater.
pub fn pmax(a: f64, b: f64) -> f64 {
    if b > a { b } else { a }
}

/// PHP's `min($a, $b)` on floats: `$b` only when strictly smaller.
pub fn pmin(a: f64, b: f64) -> f64 {
    if b < a { b } else { a }
}

fn round(v: f64, places: i32) -> f64 {
    phpjson::round(v, places)
}

/* ------------------------------------------------------------------ name ------------------------------------------------------------------ */

/// `hinNumber($v)`.
pub fn number(v: f64) -> String {
    let s = super::gates::number_format(v, 2, ".", "");
    s.trim_end_matches('0').trim_end_matches('.').to_string()
}

pub fn name(n: i64, y: f64) -> String {
    format!("HIN {n}mrn {}Ymrn", number(y))
}

pub fn file_name(n: i64, y: f64) -> String {
    format!("HIN-{n}mrn-{}Ymrn", number(y))
}

/// `hinRangesOk($n, $y)` for an int and a float.
pub fn ranges_ok(n: i64, y: f64) -> bool {
    (MIN_N..=MAX_N).contains(&n) && y.is_finite() && y >= MIN_Y - 1e-9 && y <= MAX_Y + 1e-9
}

/// `hinParseName($name) !== null`.
fn parse_name_ok(name: &str) -> bool {
    let Some(rest) = name.strip_prefix("HIN") else { return false };
    let mut chars = rest.as_bytes();
    if !matches!(chars.first(), Some(b' ' | b'-')) {
        return false;
    }
    chars = &chars[1..];
    let nd = chars.iter().take_while(|c| c.is_ascii_digit()).count();
    if !(1..=2).contains(&nd) {
        return false;
    }
    let n: i64 = std::str::from_utf8(&chars[..nd]).unwrap().parse().unwrap();
    chars = &chars[nd..];
    let Some(r) = chars.strip_prefix(b"mrn") else { return false };
    if !matches!(r.first(), Some(b' ' | b'-')) {
        return false;
    }
    let r = &r[1..];
    // \d(?:\.\d{1,2})?Ymrn$ (D: no final newline)
    let Some(r2) = r.strip_suffix(b"Ymrn") else { return false };
    let ok = match r2 {
        [d] => d.is_ascii_digit(),
        [d, b'.', rest @ ..] => d.is_ascii_digit() && (1..=2).contains(&rest.len()) && rest.iter().all(u8::is_ascii_digit),
        _ => false,
    };
    if !ok {
        return false;
    }
    let y: f64 = std::str::from_utf8(r2).unwrap().parse().unwrap();
    ranges_ok(n, y)
}

pub fn band(y: f64) -> &'static str {
    if y <= 0.5 {
        "lento y estable"
    } else if y < 1.0 {
        "moderado"
    } else if y <= 1.5 {
        "rápido"
    } else {
        "agresivo"
    }
}

pub fn clip(y: f64) -> f64 {
    BASE_CLIP * pmin(y, CLIP_CEILING / BASE_CLIP)
}

fn lr(steps: i64, y: f64) -> f64 {
    pmax(LR_FLOOR, BASE_LR / (1.0 + steps as f64 / 50.0).sqrt()) * y
}

/* ------------------------------------------------------------------ topology ------------------------------------------------------------------ */

#[derive(Clone, Debug)]
pub struct Node {
    pub id: usize,
    pub x: f64,
    pub y: f64,
    pub label: String,
}

#[derive(Clone, Debug)]
pub struct Region {
    pub key: String,
    pub cycle: Vec<usize>,
    pub cx: f64,
    pub cy: f64,
    /// `hinPrepare`'s boundary edges with their share of the perimeter (empty before it runs).
    pub edges: Vec<(usize, usize, f64)>,
}

#[derive(Clone, Debug)]
pub struct Topology {
    pub nodes: Vec<Node>,
    pub edges: Vec<(usize, usize)>,
    pub regions: Vec<Region>,
}

/// `hinTopologyBuild($n)` (n already in range).
pub fn topology_build(n: usize) -> Topology {
    let mut pos: Vec<[f64; 2]> = vec![[200.0, 20.0], [40.0, 260.0], [360.0, 260.0]];
    let mut faces: Vec<[usize; 3]> = vec![[0, 1, 2]];
    let mut edges: Vec<(usize, usize)> = vec![(0, 1), (0, 2), (1, 2)];
    for k in 3..n {
        let f = (k * 5 + 1) % faces.len();
        let [a, b, c] = faces[f];
        pos.push([(pos[a][0] + pos[b][0] + pos[c][0]) / 3.0, (pos[a][1] + pos[b][1] + pos[c][1]) / 3.0]);
        faces[f] = [a, b, k];
        faces.push([b, c, k]);
        faces.push([c, a, k]);
        edges.extend([(a, k), (b, k), (c, k)]);
    }
    let nodes = pos.iter().enumerate().map(|(i, p)| Node { id: i, x: round(p[0], 1), y: round(p[1], 1), label: format!("N{i}") }).collect();
    let regions = faces
        .iter()
        .enumerate()
        .map(|(i, cycle)| {
            let sum = |d: usize| cycle.iter().fold(0.0f64, |acc, &v| acc + pos[v][d]);
            Region { key: format!("R{}", i + 1), cycle: cycle.to_vec(), cx: round(sum(0) / 3.0, 1), cy: round(sum(1) / 3.0, 1), edges: Vec::new() }
        })
        .collect();
    Topology { nodes, edges, regions }
}

/// `hinPrepare($topo)`. `None` where PHP throws (a degenerate region).
pub fn prepare(mut topo: Topology) -> Option<Topology> {
    let pos: Vec<[f64; 2]> = topo.nodes.iter().map(|nd| [nd.x, nd.y]).collect();
    for r in &mut topo.regions {
        let m = r.cycle.len();
        r.edges = (0..m)
            .map(|i| {
                let (a, b) = (r.cycle[i], r.cycle[(i + 1) % m]);
                (a, b, (pos[a][0] - pos[b][0]).hypot(pos[a][1] - pos[b][1]))
            })
            .collect();
        let per = r.edges.iter().fold(0.0f64, |acc, e| acc + e.2);
        if per <= 0.0 {
            return None;
        }
        for e in &mut r.edges {
            e.2 /= per;
        }
    }
    Some(topo)
}

/* ------------------------------------------------------------------ inputs ------------------------------------------------------------------ */

const PLATFORM_INPUTS: [(&str, &str, &str, i64); 8] = [
    ("errores", "Errores", "ln01", 50),
    ("latencia_ms", "Latencia", "div", 5000),
    ("acciones", "Editor", "ln01", 2000),
    ("ejecuciones", "Ejecuciones", "ln01", 50),
    ("minutos_desde_deploy", "Despliegue", "recency", 60),
    ("periodo_activo", "Periodo", "bool", 1),
    ("pushes_24h", "Repo", "ln01", 20),
    ("periodo_dias", "Duración", "div", 60),
];

/// `hinInputsFor($n)` as PHP arrays (key, label, kind, cap).
fn inputs_for(n: usize) -> Vec<Value> {
    (0..n - 1)
        .map(|i| match PLATFORM_INPUTS.get(i) {
            Some((k, l, kind, cap)) => json!({"key": k, "label": l, "kind": kind, "cap": cap}),
            None => json!({"key": null, "label": "Libre", "kind": "free", "cap": 1}),
        })
        .collect()
}

/* ------------------------------------------------------------------ the maths ------------------------------------------------------------------ */

pub fn sigmoid(z: f64) -> f64 {
    if z >= 0.0 { 1.0 / (1.0 + (-z).exp()) } else { z.exp() / (1.0 + z.exp()) }
}

#[derive(Clone, Debug)]
pub struct State {
    pub w: Vec<f64>,
    pub v: Vec<f64>,
    pub b: f64,
    pub steps: i64,
    pub clean: i64,
    pub dropped: i64,
    pub loss_ema: Option<f64>,
}

pub fn default_state(n: usize, regions: usize) -> State {
    State { w: vec![1.0; n], v: vec![0.1; regions], b: 0.0, steps: 0, clean: 0, dropped: 0, loss_ema: None }
}

struct Forward {
    s: Vec<f64>,
    p: f64,
}

fn forward(st: &State, x: &[f64], topo: &Topology) -> Forward {
    let mut s = Vec::with_capacity(topo.regions.len());
    let mut logit = st.b;
    for (k, r) in topo.regions.iter().enumerate() {
        let mut zk = 0.0;
        for &(a, b, l) in &r.edges {
            zk += 0.5 * (st.w[a] * x[a] + st.w[b] * x[b]) * l;
        }
        let sk = zk.tanh();
        s.push(sk);
        logit += st.v[k] * sk;
    }
    Forward { s, p: sigmoid(logit) }
}

/// `hinStep(&$st, $x, $y, $topo, $speed)`.
fn step(st: &mut State, x: &[f64], y: f64, topo: &Topology, speed: f64) -> f64 {
    let f = forward(st, x, topo);
    let dz0 = f.p - y;
    let rate = lr(st.steps, speed);
    let clip_to = clip(speed);
    let mut dw = vec![0.0f64; st.w.len()];
    let mut dv = Vec::with_capacity(topo.regions.len());
    for (k, r) in topo.regions.iter().enumerate() {
        dv.push(dz0 * f.s[k]);
        let dzk = dz0 * st.v[k] * (1.0 - f.s[k].powf(2.0));
        for &(a, b, l) in &r.edges {
            dw[a] += dzk * 0.5 * x[a] * l;
            dw[b] += dzk * 0.5 * x[b] * l;
        }
    }
    let c = |v: f64| pmax(-clip_to, pmin(clip_to, v));
    for (i, g) in dw.iter().enumerate() {
        st.w[i] = c(st.w[i] - rate * g);
    }
    for (k, g) in dv.iter().enumerate() {
        st.v[k] = c(st.v[k] - rate * g);
    }
    st.b = c(st.b - rate * dz0);
    st.steps += 1;
    if y > 0.5 {
        st.clean += 1;
    } else {
        st.dropped += 1;
    }
    let pp = pmin(1.0 - 1e-9, pmax(1e-9, f.p));
    let loss = -(y * pp.ln() + (1.0 - y) * (1.0 - pp).ln());
    st.loss_ema = Some(match st.loss_ema {
        None => loss,
        Some(e) => 0.95 * e + 0.05 * loss,
    });
    loss
}

/* ------------------------------------------------------------------ package ------------------------------------------------------------------ */

fn nums(v: &[f64]) -> Value {
    Value::Array(v.iter().map(|x| num(*x)).collect())
}

fn ints(v: &[usize]) -> Value {
    Value::Array(v.iter().map(|x| json!(x)).collect())
}

/// `hinPackage($n, $y, null, ['status' => $status, 'steps' => $steps])`: an unsigned package with the default state.
pub fn package(n: usize, y: f64, status: &str, steps: i64) -> Value {
    let mut topo = topology_build(n);
    let inputs = inputs_for(n);
    for (i, input) in inputs.iter().enumerate() {
        topo.nodes[i].label = input["label"].as_str().unwrap_or_default().to_string();
    }
    topo.nodes[n - 1].label = "Cierre".into();
    let f = topo.regions.len();
    let state = default_state(n, f);
    let y = round(y, 2);
    let nodes: Vec<Value> = topo.nodes.iter().map(|nd| json!({"id": nd.id, "x": num(nd.x), "y": num(nd.y), "code": format!("N{}", nd.id), "label": nd.label})).collect();
    let edges: Vec<Value> = topo.edges.iter().map(|&(a, b)| json!([a, b])).collect();
    let regions: Vec<Value> = topo.regions.iter().map(|r| json!({"key": r.key, "cycle": ints(&r.cycle), "cx": num(r.cx), "cy": num(r.cy)})).collect();
    let n_i = n as i64;
    json!({
        "format": "hin-1", "name": name(n_i, y), "file": file_name(n_i, y), "mrn": n, "Ymrn": num(y), "band": band(y),
        "capacity": {"learns": num(y), "expresses": num(clip(y)), "nodes": n, "edges": topo.edges.len(), "regions": f, "params_total": n + f + 1, "params_used": n - 1 + f + 1},
        "topology": {"nodes": nodes, "edges": edges, "regions": regions},
        "inputs": inputs,
        "params": {"w": nums(&state.w.iter().map(|v| round(*v, 6)).collect::<Vec<_>>()), "v": nums(&state.v.iter().map(|v| round(*v, 6)).collect::<Vec<_>>()), "b": num(round(state.b, 6))},
        "training": {"status": status, "steps": steps},
        "signature": null,
    })
}

/* ------------------------------------------------------------------ validation ------------------------------------------------------------------ */

/// `is_int($v)` for a decoded JSON value.
fn int_of(v: Option<&Value>) -> Option<i64> {
    v.and_then(Value::as_i64)
}

/// `is_int($v) || is_float($v)` and its value.
fn number_of(v: Option<&Value>) -> Option<f64> {
    match v {
        Some(Value::Number(n)) => n.as_f64(),
        _ => None,
    }
}

/// PHP 8's `is_numeric($v)`.
fn is_numeric(v: Option<&Value>) -> bool {
    match v {
        Some(Value::Number(_)) => true,
        Some(Value::String(s)) => numeric_string(s),
        _ => false,
    }
}

/// A PHP 8 numeric string: leading and trailing whitespace allowed, an optional sign, digits with an optional
/// fraction, an optional exponent.
fn numeric_string(s: &str) -> bool {
    let ws = |c: char| matches!(c, ' ' | '\t' | '\n' | '\r' | '\x0B' | '\x0C');
    let t = s.trim_start_matches(ws).trim_end_matches(ws);
    let b = t.as_bytes();
    let mut i = 0;
    if i < b.len() && (b[i] == b'+' || b[i] == b'-') {
        i += 1;
    }
    let int_start = i;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    let mut digits = i - int_start;
    if i < b.len() && b[i] == b'.' {
        i += 1;
        let f = i;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        digits += i - f;
    }
    if digits == 0 {
        return false;
    }
    if i < b.len() && (b[i] == b'e' || b[i] == b'E') {
        let mut j = i + 1;
        if j < b.len() && (b[j] == b'+' || b[j] == b'-') {
            j += 1;
        }
        let e = j;
        while j < b.len() && b[j].is_ascii_digit() {
            j += 1;
        }
        if j == e {
            return false;
        }
        i = j;
    }
    i == b.len()
}

/// `hinValidate($p) === null`.
pub fn validate(p: &Value) -> bool {
    let get = phpjson::get;
    if !phpjson::is_array(p) || get(p, "format").and_then(Value::as_str) != Some("hin-1") {
        return false;
    }
    let (Some(n), Some(y)) = (int_of(get(p, "mrn")), number_of(get(p, "Ymrn"))) else { return false };
    if !ranges_ok(n, y) {
        return false;
    }
    match get(p, "name") {
        Some(Value::String(s)) if *s == name(n, y) && parse_name_ok(s) => {}
        _ => return false,
    }
    let Some(t) = get(p, "topology").filter(|t| phpjson::is_array(t)) else { return false };
    let (Some(nodes), Some(edges), Some(regions)) = (get(t, "nodes"), get(t, "edges"), get(t, "regions")) else { return false };
    if !phpjson::is_array(nodes) || !phpjson::is_array(edges) || !phpjson::is_array(regions) {
        return false;
    }
    if phpjson::count(nodes) as i64 != n {
        return false;
    }
    for (i, nd) in phpjson::values(nodes).into_iter().enumerate() {
        if !phpjson::is_array(nd) || int_of(get(nd, "id")) != Some(i as i64) || !is_numeric(get(nd, "x")) || !is_numeric(get(nd, "y")) {
            return false;
        }
    }
    let e_count = phpjson::count(edges) as i64;
    if e_count < n - 1 || e_count > 3 * n - 6 {
        return false;
    }
    let mut set: Vec<(String, i64)> = Vec::new();
    for e in phpjson::values(edges) {
        if !phpjson::is_array(e) || phpjson::count(e) != 2 {
            return false;
        }
        let (Some(a), Some(b)) = (int_of(get(e, "0")), int_of(get(e, "1"))) else { return false };
        if a == b || a < 0 || b < 0 || a >= n || b >= n {
            return false;
        }
        let k = format!("{}-{}", a.min(b), a.max(b));
        if set.iter().any(|(s, _)| *s == k) {
            return false;
        }
        set.push((k, 0));
    }
    let f = phpjson::count(regions) as i64;
    if n - e_count + (f + 1) != 2 {
        return false;
    }
    for r in phpjson::values(regions) {
        let Some(c) = get(r, "cycle").filter(|c| phpjson::is_array(c)) else { return false };
        let m = phpjson::count(c);
        if m < 3 {
            return false;
        }
        // Every member must be an int (checked below), so array_unique's string comparison is plain equality here.
        let mut cyc = Vec::with_capacity(m);
        for i in 0..m {
            let Some(v) = int_of(get(c, &i.to_string())) else { return false };
            cyc.push(v);
        }
        let all: Vec<&Value> = phpjson::values(c);
        if all.iter().any(|v| v.as_i64().is_none()) {
            return false;
        }
        let mut uniq = cyc.clone();
        uniq.sort_unstable();
        uniq.dedup();
        if uniq.len() != m {
            return false;
        }
        for i in 0..m {
            let (a, b) = (cyc[i], cyc[(i + 1) % m]);
            let k = format!("{}-{}", a.min(b), a.max(b));
            match set.iter_mut().find(|(s, _)| *s == k) {
                Some(entry) => entry.1 += 1,
                None => return false,
            }
        }
    }
    if set.iter().any(|(_, uses)| *uses < 1 || *uses > 2) {
        return false;
    }
    let Some(par) = get(p, "params").filter(|v| phpjson::is_array(v)) else { return false };
    let limit = clip(y) + 1e-6;
    let (Some(w), Some(v)) = (get(par, "w"), get(par, "v")) else { return false };
    if !phpjson::is_array(w) || phpjson::count(w) as i64 != n || !phpjson::is_array(v) || phpjson::count(v) as i64 != f {
        return false;
    }
    let b = get(par, "b");
    let mut all: Vec<Option<&Value>> = phpjson::values(w).into_iter().map(Some).collect();
    all.extend(phpjson::values(v).into_iter().map(Some));
    all.push(b);
    for x in all {
        match number_of(x) {
            Some(x) if x.is_finite() && x.abs() <= limit => {}
            _ => return false,
        }
    }
    matches!(get(p, "inputs"), Some(i) if phpjson::is_array(i) && phpjson::count(i) as i64 == n - 1)
}

/* ------------------------------------------------------------------ prune (hin-prune-lib.php) ------------------------------------------------------------------ */

const PRUNE_RIDGE: f64 = 1e-3;
const PRUNE_MAX_STEPS: i64 = 4000;
const PRUNE_MAX_SPARSITY: f64 = 0.85;

/// PHP's Mt19937 (`mt_srand($seed)` / `mt_rand($min, $max)`, MT_RAND_MT19937 mode).
pub struct Mt19937 {
    state: [u32; 624],
    count: usize,
}

impl Mt19937 {
    pub fn new(seed: u32) -> Self {
        let mut state = [0u32; 624];
        state[0] = seed;
        for i in 1..624 {
            state[i] = 1_812_433_253u32.wrapping_mul(state[i - 1] ^ (state[i - 1] >> 30)).wrapping_add(i as u32);
        }
        let mut mt = Mt19937 { state, count: 0 };
        mt.reload();
        mt
    }

    fn reload(&mut self) {
        const N: usize = 624;
        const M: usize = 397;
        let twist = |m: u32, u: u32, v: u32| m ^ (((u & 0x8000_0000) | (v & 0x7fff_ffff)) >> 1) ^ ((v & 1).wrapping_neg() & 0x9908_b0df);
        let s = &mut self.state;
        for i in 0..N - M {
            s[i] = twist(s[i + M], s[i], s[i + 1]);
        }
        for i in N - M..N - 1 {
            s[i] = twist(s[i + M - N], s[i], s[i + 1]);
        }
        s[N - 1] = twist(s[M - 1], s[N - 1], s[0]);
        self.count = 0;
    }

    fn next_u32(&mut self) -> u32 {
        if self.count >= 624 {
            self.reload();
        }
        let mut s1 = self.state[self.count];
        self.count += 1;
        s1 ^= s1 >> 11;
        s1 ^= (s1 << 7) & 0x9d2c_5680;
        s1 ^= (s1 << 15) & 0xefc6_0000;
        s1 ^ (s1 >> 18)
    }

    /// `mt_rand($min, $max)` for a range within 32 bits.
    pub fn range(&mut self, min: i64, max: i64) -> i64 {
        let umax = (max - min) as u32;
        let mut result = self.next_u32();
        if umax == u32::MAX {
            return min + result as i64;
        }
        let umax = umax + 1;
        if umax & (umax - 1) == 0 {
            return min + (result & (umax - 1)) as i64;
        }
        let limit = u32::MAX - (u32::MAX % umax) - 1;
        while result > limit {
            result = self.next_u32();
        }
        min + (result % umax) as i64
    }
}

type Sample = (Vec<f64>, f64);

/// `hinDemoDataset($mrn)`.
fn demo_dataset(mrn: usize, size: usize) -> Vec<Sample> {
    let mut mt = Mt19937::new((1_000_003 * mrn as i64 + 7) as u32);
    (0..size)
        .map(|_| {
            let x: Vec<f64> = (0..mrn).map(|_| mt.range(0, 1000) as f64 / 1000.0).collect();
            let mean = x.iter().fold(0.0f64, |a, v| a + v) / mrn as f64;
            (x, if mean > 0.5 { 1.0 } else { 0.0 })
        })
        .collect()
}

fn flatten(st: &State) -> Vec<f64> {
    let mut t = st.w.clone();
    t.extend_from_slice(&st.v);
    t.push(st.b);
    t
}

fn unflatten(theta: &[f64], n: usize, regions: usize, meta: &State) -> State {
    State { w: theta[..n].to_vec(), v: theta[n..n + regions].to_vec(), b: theta[n + regions], steps: meta.steps, clean: meta.clean, dropped: meta.dropped, loss_ema: meta.loss_ema }
}

fn param_label(idx: usize, n: usize, regions: usize) -> String {
    if idx < n {
        format!("w[{idx}]")
    } else if idx < n + regions {
        format!("v[{}]", idx - n)
    } else {
        "b".into()
    }
}

fn mean_loss(st: &State, topo: &Topology, data: &[Sample]) -> f64 {
    let mut sum = 0.0;
    for (x, y) in data {
        let p = forward(st, x, topo).p;
        let pp = pmin(1.0 - 1e-9, pmax(1e-9, p));
        sum += -(y * pp.ln() + (1.0 - y) * (1.0 - pp).ln());
    }
    sum / data.len().max(1) as f64
}

fn train_state(mut st: State, topo: &Topology, data: &[Sample], steps: i64, speed: f64) -> State {
    let m = data.len();
    if m == 0 {
        return st;
    }
    for i in 0..steps as usize {
        let (x, y) = &data[i % m];
        step(&mut st, x, *y, topo, speed);
    }
    st
}

fn sample_output_grad(st: &State, x: &[f64], topo: &Topology) -> (Vec<f64>, f64) {
    let n = st.w.len();
    let f = forward(st, x, topo);
    let mut gw = vec![0.0f64; n];
    let mut gv = Vec::with_capacity(topo.regions.len());
    for (k, r) in topo.regions.iter().enumerate() {
        let dsdz = 1.0 - f.s[k].powf(2.0);
        gv.push(f.s[k]);
        for &(a, b, l) in &r.edges {
            gw[a] += st.v[k] * dsdz * 0.5 * x[a] * l;
            gw[b] += st.v[k] * dsdz * 0.5 * x[b] * l;
        }
    }
    gw.extend(gv);
    gw.push(1.0);
    (gw, f.p)
}

fn gauss_newton_hessian(st: &State, topo: &Topology, data: &[Sample]) -> Vec<Vec<f64>> {
    let p = flatten(st).len();
    let mut h = vec![vec![0.0f64; p]; p];
    let m = data.len().max(1) as f64;
    for (x, _) in data {
        let (g, prob) = sample_output_grad(st, x, topo);
        let w = pmax(1e-6, prob * (1.0 - prob));
        for i in 0..p {
            if g[i] == 0.0 {
                continue;
            }
            let wi = w * g[i];
            for j in i..p {
                if g[j] == 0.0 {
                    continue;
                }
                let v = wi * g[j] / m;
                h[i][j] += v;
                if j != i {
                    h[j][i] += v;
                }
            }
        }
    }
    h
}

/// `hinMatInvert($M)`; `None` where PHP throws (singular).
fn mat_invert(m: &[Vec<f64>]) -> Option<Vec<Vec<f64>>> {
    let n = m.len();
    let mut a = m.to_vec();
    let mut inv: Vec<Vec<f64>> = (0..n).map(|i| (0..n).map(|j| if i == j { 1.0 } else { 0.0 }).collect()).collect();
    for col in 0..n {
        let mut piv = col;
        let mut max = a[col][col].abs();
        for r in col + 1..n {
            if a[r][col].abs() > max {
                max = a[r][col].abs();
                piv = r;
            }
        }
        if max < 1e-12 {
            return None;
        }
        if piv != col {
            a.swap(col, piv);
            inv.swap(col, piv);
        }
        let d = a[col][col];
        for j in 0..n {
            a[col][j] /= d;
            inv[col][j] /= d;
        }
        for r in 0..n {
            if r == col {
                continue;
            }
            let f = a[r][col];
            if f == 0.0 {
                continue;
            }
            for j in 0..n {
                a[r][j] -= f * a[col][j];
                inv[r][j] -= f * inv[col][j];
            }
        }
    }
    Some(inv)
}

fn ridge(mut h: Vec<Vec<f64>>, r: f64) -> Vec<Vec<f64>> {
    for (i, row) in h.iter_mut().enumerate() {
        row[i] += r;
    }
    h
}

fn obd_prune(st: &State, topo: &Topology, data: &[Sample], remove: i64) -> (State, Vec<usize>) {
    let (n, regions) = (st.w.len(), topo.regions.len());
    let mut theta = flatten(st);
    let p = theta.len();
    let remove = remove.min(p as i64 - 1).max(0) as usize;
    let h = ridge(gauss_newton_hessian(st, topo, data), PRUNE_RIDGE);
    let saliency: Vec<f64> = (0..p).map(|i| 0.5 * h[i][i] * theta[i].powf(2.0)).collect();
    let mut order: Vec<usize> = (0..p).collect();
    order.sort_by(|&a, &b| saliency[a].partial_cmp(&saliency[b]).unwrap_or(std::cmp::Ordering::Equal));
    let removed: Vec<usize> = order[..remove].to_vec();
    for &idx in &removed {
        theta[idx] = 0.0;
    }
    (unflatten(&theta, n, regions, st), removed)
}

fn obs_prune(st: &State, topo: &Topology, data: &[Sample], remove: i64) -> Option<(State, Vec<usize>)> {
    let (n, regions) = (st.w.len(), topo.regions.len());
    let mut theta = flatten(st);
    let p = theta.len();
    let remove = remove.min(p as i64 - 1).max(0) as usize;
    let mut alive = vec![true; p];
    let mut removed = Vec::new();
    for _ in 0..remove {
        let cur = unflatten(&theta, n, regions, st);
        let h = ridge(gauss_newton_hessian(&cur, topo, data), PRUNE_RIDGE);
        let hinv = mat_invert(&h)?;
        let mut best: Option<usize> = None;
        let mut best_sal = f64::INFINITY;
        for q in 0..p {
            if !alive[q] {
                continue;
            }
            let hqq = hinv[q][q];
            if hqq < 1e-9 {
                continue;
            }
            let sal = theta[q].powf(2.0) / (2.0 * hqq);
            if sal < best_sal {
                best_sal = sal;
                best = Some(q);
            }
        }
        let Some(bq) = best else { break };
        let factor = theta[bq] / hinv[bq][bq];
        for i in 0..p {
            if !alive[i] || i == bq {
                continue;
            }
            theta[i] -= factor * hinv[i][bq];
        }
        theta[bq] = 0.0;
        alive[bq] = false;
        removed.push(bq);
    }
    Some((unflatten(&theta, n, regions, st), removed))
}

pub struct Trained {
    pub mrn: i64,
    pub y: f64,
    pub regions: usize,
    pub param_count: usize,
    pub technique: String,
    pub steps: i64,
    pub loss_before: f64,
    pub loss_trained: f64,
    pub loss_pruned: f64,
    pub removed_labels: Vec<String>,
    pub state: State,
}

/// `hinTrainAndPrune(...)`; `None` where PHP throws.
pub fn train_and_prune(mrn: i64, y: f64, steps: i64, technique: &str, sparsity: f64) -> Option<Trained> {
    if !ranges_ok(mrn, y) {
        return None;
    }
    let steps = steps.min(PRUNE_MAX_STEPS).max(0);
    let sparsity = pmax(0.0, pmin(PRUNE_MAX_SPARSITY, sparsity));
    if !["none", "obd", "obs"].contains(&technique) {
        return None;
    }
    let n = mrn as usize;
    let topo = prepare(topology_build(n))?;
    let regions = topo.regions.len();
    let data = demo_dataset(n, 48);
    let mut st = default_state(n, regions);
    let loss_before = mean_loss(&st, &topo, &data);
    st = train_state(st, &topo, &data, steps, y);
    let loss_trained = mean_loss(&st, &topo, &data);
    let param_count = n + regions + 1;
    let remove_count = phpjson::float_to_int(round(sparsity * param_count as f64, 0));
    let mut removed = Vec::new();
    if technique == "obd" && remove_count > 0 {
        (st, removed) = obd_prune(&st, &topo, &data, remove_count);
    } else if technique == "obs" && remove_count > 0 {
        (st, removed) = obs_prune(&st, &topo, &data, remove_count)?;
    }
    let loss_pruned = mean_loss(&st, &topo, &data);
    Some(Trained {
        mrn,
        y,
        regions,
        param_count,
        technique: technique.into(),
        steps,
        loss_before,
        loss_trained,
        loss_pruned,
        removed_labels: removed.iter().map(|&i| param_label(i, n, regions)).collect(),
        state: st,
    })
}

impl Trained {
    /// The payload of hin-train-api.php.
    pub fn payload(&self) -> Value {
        let count = self.removed_labels.len();
        // `count / paramCount`: an int when it divides exactly, which json_encode writes the same as the float.
        let sparsity = count as f64 / self.param_count as f64;
        json!({
            "ok": true, "mrn": self.mrn, "Ymrn": num(self.y), "regions": self.regions, "paramCount": self.param_count, "technique": self.technique,
            "steps": self.steps, "lossBefore": num(self.loss_before), "lossTrained": num(self.loss_trained), "lossPruned": num(self.loss_pruned),
            "removedCount": count, "removedLabels": self.removed_labels, "sparsity": num(sparsity),
            "state": {"w": nums(&self.state.w), "v": nums(&self.state.v), "b": num(self.state.b)},
        })
    }
}

/* ------------------------------------------------------------------ the card keypair (hin-card-sign.php) ------------------------------------------------------------------ */

pub struct Keypair {
    pub public_key_b64: String,
    pub secret_key_b64: String,
}

/// `hinCardKeypairFromStored()`. `Go(None)`: no stored keypair, so PHP would generate one and write it to the vault
/// (the callers hand that case to PHP).
pub fn keypair_stored(ctx: &Ctx) -> Step<Option<Keypair>> {
    let raw = crate::step!(super::router_steps::secret_get(ctx, "L8_HIN_CARD_MLDSA87_KEYPAIR_JSON", ""));
    let raw = phpjson::trim(&raw);
    if raw.is_empty() {
        return Step::Go(None);
    }
    let kp = match phpjson::decode(raw.as_bytes()) {
        Ok(v) => v,
        Err(_) => return Step::Php,
    };
    let field = |k: &str| -> Step<String> {
        match &kp {
            Some(v) if phpjson::is_array(v) => match phpjson::strval(phpjson::get(v, k)) {
                Ok(s) => Step::Go(phpjson::trim(&s).to_string()),
                Err(_) => Step::Php,
            },
            _ => Step::Go(String::new()),
        }
    };
    let (public_key_b64, secret_key_b64) = (crate::step!(field("public_key_b64")), crate::step!(field("secret_key_b64")));
    if public_key_b64.is_empty() || secret_key_b64.is_empty() {
        return Step::Go(None);
    }
    Step::Go(Some(Keypair { public_key_b64, secret_key_b64 }))
}

/// `hinCardKeypair()` where it exists: `Php` when PHP would generate (and store) a new one.
pub fn keypair(ctx: &Ctx) -> Step<Keypair> {
    match crate::step!(keypair_stored(ctx)) {
        Some(kp) => Step::Go(kp),
        None => Step::Php,
    }
}

/// `hinCardCanonical($package)` / `hinPackageCanonical($pkg)`: the package with the given fields set to null.
fn canonical(package: &Value, nulled: &[&str]) -> Vec<u8> {
    let mut p = package.clone();
    if let Value::Object(m) = &mut p {
        for k in nulled {
            m.insert((*k).to_string(), Value::Null);
        }
    }
    phpjson::encode(&p, phpjson::UNICODE_SLASHES)
}

pub fn card_canonical(package: &Value) -> Vec<u8> {
    canonical(package, &["signature"])
}

pub fn card_dir(ctx: &Ctx) -> PathBuf {
    ctx.env.app_dir.join("data_storage/hin_cards")
}

fn is_card_id(id: &str) -> bool {
    id.len() == 24 && id.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// `hinCardStore($record)`: `hinCardDir()` (mkdir 0700) then `file_put_contents(..., LOCK_EX)`.
pub fn card_store(ctx: &Ctx, id: &str, record: &Value) -> bool {
    if !is_card_id(id) {
        return false;
    }
    let dir = card_dir(ctx);
    if !dir.is_dir() {
        use std::os::unix::fs::DirBuilderExt;
        let _ = std::fs::DirBuilder::new().recursive(true).mode(0o700).create(&dir);
    }
    let path = dir.join(format!("{id}.json"));
    let Ok(mut f) = std::fs::OpenOptions::new().write(true).create(true).truncate(false).open(&path) else { return false };
    use std::os::unix::io::AsRawFd;
    // SAFETY: flock on a descriptor this function owns.
    unsafe { libc::flock(f.as_raw_fd(), libc::LOCK_EX) };
    let ok = f.set_len(0).is_ok() && f.write_all(&phpjson::encode(record, phpjson::UNICODE_SLASHES)).is_ok();
    // SAFETY: as above.
    unsafe { libc::flock(f.as_raw_fd(), libc::LOCK_UN) };
    ok
}

/// `hinCardLoad($id)`: `Go(None)` where PHP returns null (`hinCardDir()` is created as PHP creates it).
pub fn card_load(ctx: &Ctx, id: &str) -> Step<Option<Value>> {
    if !is_card_id(id) {
        return Step::Go(None);
    }
    let dir = card_dir(ctx);
    if !dir.is_dir() {
        use std::os::unix::fs::DirBuilderExt;
        let _ = std::fs::DirBuilder::new().recursive(true).mode(0o700).create(&dir);
    }
    let Ok(raw) = std::fs::read(dir.join(format!("{id}.json"))) else { return Step::Go(None) };
    match phpjson::decode(&raw) {
        Ok(v) => Step::Go(v.filter(phpjson::is_array)),
        Err(_) => Step::Php,
    }
}

/// What `hinCardVerifySignature($record)` needs before it reaches the keypair: `Go(None)` when it fails first,
/// `Go(Some((pub, sigB64, canonical)))` when the keypair decides.
pub fn card_signature_parts(record: &Value) -> Step<Option<(String, String, String)>> {
    let get = phpjson::get;
    let Some(package) = get(record, "package").filter(|p| phpjson::is_array(p)) else { return Step::Go(None) };
    let canonical = match phpjson::strval(get(record, "canonical")) {
        Ok(s) => s,
        Err(_) => return Step::Php,
    };
    if canonical.is_empty() {
        return Step::Go(None);
    }
    let Some(sig) = get(package, "signature").filter(|s| phpjson::is_array(s)) else { return Step::Go(None) };
    if get(sig, "algorithm").and_then(Value::as_str) != Some("ML-DSA-87") {
        return Step::Go(None);
    }
    let (Ok(public), Ok(signature)) = (phpjson::strval(get(sig, "public_key_b64")), phpjson::strval(get(sig, "signature_b64"))) else { return Step::Php };
    if public.is_empty() || signature.is_empty() {
        return Step::Go(None);
    }
    Step::Go(Some((public, signature, canonical)))
}

/// The rest of `hinCardVerifySignature`, with the platform's public key.
pub fn card_signature_ok(record: &Value, parts: &(String, String, String), platform_public: &str) -> bool {
    let (public, signature, canonical) = parts;
    if platform_public != public {
        return false;
    }
    let Some(package) = phpjson::get(record, "package") else { return false };
    if card_canonical(package) != canonical.as_bytes() {
        return false;
    }
    super::mldsa::verify_b64(public, canonical, signature)
}

/* ------------------------------------------------------------------ factory gate ------------------------------------------------------------------ */

pub const GATE_WINDOW: i64 = 300;

/// `hinGateCodeForWindow($windowStart)` without the dash.
pub fn gate_code(secret_key_b64: &str, window_start: i64) -> String {
    let mut mac = <Hmac<sha3::Sha3_256> as Mac>::new_from_slice(secret_key_b64.as_bytes()).expect("any key length");
    mac.update(format!("hin-factory-gate-v1|{window_start}").as_bytes());
    let out = mac.finalize().into_bytes();
    out[..4].iter().map(|b| format!("{b:02X}")).collect()
}

/// `preg_replace('/[^A-Za-z0-9]/', '', $input)` then `strtoupper`.
pub fn gate_normalize(input: &str) -> Vec<u8> {
    input.bytes().filter(u8::is_ascii_alphanumeric).map(|b| b.to_ascii_uppercase()).collect()
}

/// `hinGateVerifyCode($input)` once the input is 8 characters long.
pub fn gate_verify(secret_key_b64: &str, norm: &[u8], now: i64) -> bool {
    let start = now.div_euclid(GATE_WINDOW) * GATE_WINDOW;
    let mut ok = false;
    for i in 0..=1 {
        let code = gate_code(secret_key_b64, start - i * GATE_WINDOW);
        // hash_equals: constant time over equal lengths.
        let same = code.len() == norm.len() && code.bytes().zip(norm).fold(0u8, |acc, (a, b)| acc | (a ^ b)) == 0;
        if same {
            ok = true;
            break;
        }
    }
    ok
}

/* ------------------------------------------------------------------ export package (hin-package-lib.php) ------------------------------------------------------------------ */

pub fn safe_status(status: &str) -> &str {
    if ["activo", "entrenando", "sin entrenar"].contains(&status) { status } else { "sin entrenar" }
}

/// A state sent by the caller (`$d['state']`), as `hinPackageStateOk` reads it.
pub enum InputState {
    /// No usable `state` key: the default state.
    Absent,
    /// The values (`w`, `v`, `b`) when every one is a JSON number and the lists are JSON lists.
    Numbers(Vec<f64>, Vec<f64>, f64),
    /// Shape or type that `hinPackageStateOk` refuses (`invalid_network`).
    Refused,
}

/// Reads `$d['state']`. `Err` for what PHP would treat with its numeric-string rules or keyed arrays (left to PHP).
pub fn input_state(state: Option<&Value>, mrn: i64, y: f64) -> Result<InputState, ()> {
    let Some(st) = state.filter(|s| phpjson::is_array(s)) else { return Ok(InputState::Absent) };
    let get = phpjson::get;
    let (w, v, b) = (get(st, "w"), get(st, "v"), get(st, "b"));
    fn as_list(x: Option<&Value>) -> Result<Option<Vec<&Value>>, ()> {
        match x {
            Some(Value::Array(a)) => Ok(Some(a.iter().collect())),
            Some(Value::Object(m)) if !m.is_empty() => Err(()), // a keyed array: index lookups by node id are PHP's
            Some(Value::Object(_)) => Ok(Some(Vec::new())),
            _ => Ok(None),
        }
    }
    let (Some(wl), Some(vl)) = (as_list(w)?, as_list(v)?) else { return Ok(InputState::Refused) };
    if !ranges_ok(mrn, y) {
        return Ok(InputState::Refused);
    }
    let regions = (2 * mrn - 5) as usize;
    if wl.len() as i64 != mrn || vl.len() != regions {
        return Ok(InputState::Refused);
    }
    let all: Vec<Option<&Value>> = wl.iter().copied().map(Some).chain(vl.iter().copied().map(Some)).chain(std::iter::once(b)).collect();
    if all.iter().any(|x| matches!(x, Some(Value::String(_)))) {
        return Err(()); // numeric strings and is_numeric(): PHP's
    }
    let limit = clip(y) + 1e-3;
    let mut out = Vec::with_capacity(all.len());
    for x in &all {
        match number_of(*x) {
            Some(f) if f.is_finite() && f.abs() <= limit => out.push(f),
            _ => return Ok(InputState::Refused),
        }
    }
    let bv = out.pop().unwrap_or(0.0);
    let vv = out.split_off(mrn as usize);
    Ok(InputState::Numbers(out, vv, bv))
}

/// `json_encode($v, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)`.
pub fn pretty_json(v: &Value) -> Vec<u8> {
    fn write(v: &Value, depth: usize, out: &mut Vec<u8>) {
        let pad = |d: usize, out: &mut Vec<u8>| out.extend(std::iter::repeat(b' ').take(d * 4));
        let items: Vec<(Option<&str>, &Value)> = match v {
            Value::Array(a) => a.iter().map(|x| (None, x)).collect(),
            Value::Object(m) => {
                let list = m.keys().enumerate().all(|(i, k)| *k == i.to_string());
                m.iter().map(|(k, x)| (if list { None } else { Some(k.as_str()) }, x)).collect()
            }
            other => {
                out.extend(phpjson::encode(other, phpjson::UNICODE_SLASHES));
                return;
            }
        };
        let is_obj = items.first().is_some_and(|(k, _)| k.is_some());
        if items.is_empty() {
            out.extend_from_slice(if matches!(v, Value::Object(m) if !m.is_empty()) { b"{}" } else { b"[]" });
            return;
        }
        out.push(if is_obj { b'{' } else { b'[' });
        for (i, (k, x)) in items.iter().enumerate() {
            if i > 0 {
                out.push(b',');
            }
            out.push(b'\n');
            pad(depth + 1, out);
            if let Some(k) = k {
                out.extend(phpjson::encode(&Value::String((*k).to_string()), phpjson::UNICODE_SLASHES));
                out.extend_from_slice(b": ");
            }
            write(x, depth + 1, out);
        }
        out.push(b'\n');
        pad(depth, out);
        out.push(if is_obj { b'}' } else { b']' });
    }
    let mut out = Vec::new();
    write(v, 0, &mut out);
    out
}

/// `hinPackageCardSvg(...)`.
pub fn card_svg(mrn: i64, y: f64, steps: i64, status: &str, regions: usize) -> String {
    let esc = |s: &str| s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&apos;");
    let nm = name(mrn, y);
    let lines = [
        format!("<tspan fill=\"#9aa0ab\" font-style=\"italic\">// {}</tspan>", esc(&nm)),
        format!("<tspan fill=\"#2f6fed\">hin</tspan>.<tspan fill=\"#2f6fed\">nodes</tspan>({mrn});"),
        format!("<tspan fill=\"#9aa0ab\" font-style=\"italic\">// {steps} pasos &#183; {regions} regiones</tspan>"),
        format!("<tspan fill=\"#2f6fed\">hin</tspan>.<tspan fill=\"#2f6fed\">status</tspan>(<tspan fill=\"#c2693f\">'{}'</tspan>);", esc(status)),
    ];
    let mut text = String::new();
    for (i, line) in lines.iter().enumerate() {
        text.push_str(&format!(
            "<text x=\"18\" y=\"{}\" font-family=\"ui-monospace,SFMono-Regular,Menlo,Consolas,monospace\" font-size=\"11\">{line}</text>\n",
            52 + i * 17
        ));
    }
    let e = esc(&nm);
    format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 320 180\" width=\"320\" height=\"180\" role=\"img\" aria-label=\"Tarjeta {e}\">\n\
<title>{e}</title>\n\
<rect x=\"0.5\" y=\"0.5\" width=\"319\" height=\"179\" rx=\"16\" fill=\"#ffffff\" stroke=\"#e2e8f0\" />\n\
<text x=\"18\" y=\"18\" font-family=\"system-ui,sans-serif\" font-size=\"12\" font-weight=\"700\" letter-spacing=\"0.4\" fill=\"#0f172a\">HASHCOD</text>\n\
<rect x=\"268\" y=\"16\" width=\"34\" height=\"18\" rx=\"9\" fill=\"#f1f5f9\" />\n\
<text x=\"285\" y=\"28.5\" text-anchor=\"middle\" font-family=\"system-ui,sans-serif\" font-size=\"10\" font-weight=\"700\" letter-spacing=\"0.4\" fill=\"#0f172a\">HIN</text>\n\
{text}\n</svg>"
    )
}

/// The nine-section package of `hinPackageBuild` before it is signed (`signature` and `integrity_hash` null).
pub fn export_package(mrn: i64, y: f64, steps: i64, status: &str, state: Option<(Vec<f64>, Vec<f64>, f64)>, created_at: &str) -> Option<(Value, usize)> {
    let n = mrn as usize;
    let topo = prepare(topology_build(n))?;
    let regions = topo.regions.len();
    let trained = state.is_some();
    let (w, v, b) = state.unwrap_or_else(|| {
        let d = default_state(n, regions);
        (d.w, d.v, d.b)
    });
    let w: Vec<f64> = w.iter().map(|x| round(*x, 6)).collect();
    let v: Vec<f64> = v.iter().map(|x| round(*x, 6)).collect();
    let nodes: Vec<Value> = topo.nodes.iter().map(|nd| json!({"id": nd.id, "x": num(nd.x), "y": num(nd.y), "label": nd.label})).collect();
    let edges: Vec<Value> = topo.edges.iter().map(|&(a, b)| json!({"from": a, "to": b})).collect();
    let regions_out: Vec<Value> = topo
        .regions
        .iter()
        .map(|r| {
            json!({"key": r.key, "cycle": ints(&r.cycle), "edges": r.edges.iter().map(|&(a, b, l)| json!({"from": a, "to": b, "weight": num(round(l, 6))})).collect::<Vec<_>>()})
        })
        .collect();
    let total = n + regions + 1;
    let pkg = json!({
        "header": {"format": "hin-package-1", "generator": "Hashcod Codespace hin-lib.php", "created_at": created_at, "name": name(mrn, y), "file": file_name(mrn, y)},
        "manifest": {"files": ["card.svg", "hin-package.json"], "mrn": mrn, "Ymrn": num(y), "regions": regions, "steps": steps, "status": status, "trained": trained, "params_total": total},
        "neural_graph": {
            "description": "Planar-graph HIN reduced to two dense layers (see hin-export-lib.php): A[k][i] = sum over this region's edges (a,b,weight) where i in {a,b} of 0.5*weight*w[i] (w and each edge's weight are both in weights/neural_graph below -- A is NOT stored, rebuild it once from them instead of carrying a redundant dense copy); then z = A @ x, s = tanh(z), logit = b + v . s, p = sigmoid(logit).",
            "nodes": nodes, "edges": edges, "regions": regions_out,
            "ops": [
                {"op": "reduce_region", "name": "region_reduce", "input": "x", "weight": "w", "note": "folds node weights + edge geometry into A (see description above), then A @ x", "output": "z", "output_shape": [regions]},
                {"op": "tanh", "input": "z", "output": "s"},
                {"op": "matmul_add_bias", "input": "s", "weight": "v", "bias": "b", "output": "logit"},
                {"op": "sigmoid", "input": "logit", "output": "p"},
            ],
        },
        "tensor_metadata": {
            "input": {"name": "x", "shape": [n], "dtype": "float32", "range": [0, 1]},
            "w": {"name": "w", "shape": [n], "dtype": "float32", "role": "per-node weight (A is derived from this + topology, see neural_graph)"},
            "A": {"name": "A", "shape": [regions, n], "dtype": "float32", "role": "node->region reduction weight", "stored": false},
            "v": {"name": "v", "shape": [regions], "dtype": "float32", "role": "region->output weight"},
            "b": {"name": "b", "shape": [1], "dtype": "float32", "role": "output bias"},
            "output": {"name": "p", "shape": [1], "dtype": "float32", "range": [0, 1]},
        },
        "weights": {"dtype": "float32", "trained": trained, "w": nums(&w), "v": nums(&v), "b": num(round(b, 6))},
        "quantization": {"scheme": "none", "dtype": "float32", "bits": 32, "note": "exported at full precision; apply post-training quantization downstream if a target needs int8/float16"},
        "runtime_requirements": {
            "ops_required": ["matmul", "tanh", "add", "sigmoid"], "params_total": total,
            "min_requirements": "IEEE-754 single-precision float arithmetic, no dynamic memory required",
            "compatible_with": ["TensorFlow.js", "PyTorch", "ONNX Runtime", "TensorFlow Lite", "plain C/C++"],
            "reference": "two Dense/Linear/Gemm layers: (n -> regions, tanh, no bias) then (regions -> 1, sigmoid, bias)",
        },
        "signature": null,
        "integrity_hash": null,
    });
    Some((pkg, regions))
}

/// Signs an export package as `hinPackageBuild` does and returns the pretty JSON written into the zip.
pub fn sign_export(mut pkg: Value, kp: &Keypair, signed_at: &str) -> Option<Vec<u8>> {
    let canonical = canonical(&pkg, &["signature", "integrity_hash"]);
    let signature = super::mldsa::sign_b64(&kp.secret_key_b64, std::str::from_utf8(&canonical).ok()?)?;
    let m: &mut Map<String, Value> = pkg.as_object_mut()?;
    m.insert("signature".into(), json!({"algorithm": "ML-DSA-87", "public_key_b64": kp.public_key_b64, "signature_b64": signature, "signed_at": signed_at}));
    let signed = phpjson::encode(&pkg, phpjson::UNICODE_SLASHES);
    let hash: String = Sha256::digest(&signed).iter().map(|b| format!("{b:02x}")).collect();
    pkg.as_object_mut()?.insert("integrity_hash".into(), json!({"algorithm": "sha256", "value": hash}));
    Some(pretty_json(&pkg))
}

/// A zip archive the way PHP's ZipArchive (libzip 1.7) writes `addFromString` entries: deflate at the best level
/// (stored when that does not make the data smaller), no extra fields, Unix 0666 attributes, version 6.3, local time.
pub fn zip(files: &[(&str, &[u8])], now: i64) -> Vec<u8> {
    let (time, date) = dos_time(now);
    let mut out = Vec::new();
    let mut central = Vec::new();
    for (name, data) in files {
        let mut crc = flate2::Crc::new();
        crc.update(data);
        let crc = crc.sum();
        let mut enc = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::best());
        let _ = enc.write_all(data);
        let deflated = enc.finish().unwrap_or_default();
        let (method, flags, body): (u16, u16, &[u8]) = if deflated.len() < data.len() { (8, 2, &deflated) } else { (0, 0, data) };
        let offset = out.len() as u32;
        let le16 = |v: u16| v.to_le_bytes();
        let le32 = |v: u32| v.to_le_bytes();
        out.extend_from_slice(&le32(0x0403_4b50));
        for v in [20u16, flags, method, time, date] {
            out.extend_from_slice(&le16(v));
        }
        for v in [crc, body.len() as u32, data.len() as u32] {
            out.extend_from_slice(&le32(v));
        }
        out.extend_from_slice(&le16(name.len() as u16));
        out.extend_from_slice(&le16(0));
        out.extend_from_slice(name.as_bytes());
        out.extend_from_slice(body);
        central.extend_from_slice(&le32(0x0201_4b50));
        for v in [0x033fu16, 20, flags, method, time, date] {
            central.extend_from_slice(&le16(v));
        }
        for v in [crc, body.len() as u32, data.len() as u32] {
            central.extend_from_slice(&le32(v));
        }
        for v in [name.len() as u16, 0, 0, 0, 0] {
            central.extend_from_slice(&le16(v));
        }
        central.extend_from_slice(&le32(0o100666 << 16));
        central.extend_from_slice(&le32(offset));
        central.extend_from_slice(name.as_bytes());
    }
    let cd_offset = out.len() as u32;
    let cd_len = central.len() as u32;
    out.extend_from_slice(&central);
    out.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
    for v in [0u16, 0, files.len() as u16, files.len() as u16] {
        out.extend_from_slice(&v.to_le_bytes());
    }
    out.extend_from_slice(&cd_len.to_le_bytes());
    out.extend_from_slice(&cd_offset.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out
}

/// MS-DOS time and date of `now` in the process's local time zone (libzip uses `localtime`).
fn dos_time(now: i64) -> (u16, u16) {
    // SAFETY: localtime_r writes into the struct it is given.
    let tm = unsafe {
        let t: libc::time_t = now as libc::time_t;
        let mut tm: libc::tm = std::mem::zeroed();
        libc::localtime_r(&t, &mut tm);
        tm
    };
    let year = (tm.tm_year + 1900 - 1980).max(0) as u16;
    let time = ((tm.tm_hour as u16) << 11) | ((tm.tm_min as u16) << 5) | ((tm.tm_sec as u16) >> 1);
    let date = (year << 9) | (((tm.tm_mon + 1) as u16) << 5) | tm.tm_mday as u16;
    (time, date)
}
