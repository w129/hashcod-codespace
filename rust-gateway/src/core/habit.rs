//! «Tu hora en Hashcod» (platform-habit-lib.php, docs/HABIT_PLANNER.md): the habit plan, its streak and strength, and
//! the server-clock check-in, for `/api/platform-habit`.
//!
//! State lives in `data_storage/platform-habit/<sha256(owner)>.json` (the file store; with the shared PostgreSQL store
//! on, callers hand the request to PHP). Writes take PHP's exclusive `flock` and write the file as PHP's
//! `json_encode(['v' => 1] + $state, JSON_UNESCAPED_UNICODE)` does (slashes escaped). Reads are plain, as in PHP.
//!
//! A stored plan is used only when it is exactly what `habitValidPlan` would have produced (PHP only ever stores that);
//! a file holding anything else is left to PHP (`State::decode` answers `None`).

use std::collections::HashSet;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::str::FromStr;

use chrono::{Datelike, NaiveDate};
use chrono_tz::Tz;
use serde_json::{json, Map, Value};

use super::auth::PHP_TIME_ZONES;
use super::journal::{ensure_dir, open_locked, php_float, php_round, sha256_hex};
use super::peak_report::{add_days, midnight, set_time, Local};
use super::visits::is_date;

pub const STEP: i64 = 15;
pub const MIN: i64 = 30;
pub const MAX: i64 = 480;
pub const GRACE: i64 = 10;
pub const MAX_PEOPLE: usize = 4;
pub const GOAL: i64 = 66;
pub const KEEP: i64 = 400;
const STREAKS: [i64; 5] = [3, 7, 14, 30, 66];
const TOTALS: [i64; 5] = [1, 10, 30, 66, 100];

/// Why a plan was refused.
#[derive(Debug, PartialEq)]
pub enum PlanError {
    /// `HabitInvalid` with its message (the API answers 400 with it).
    Invalid(String),
    /// A value PHP would convert in a way this port does not reproduce (a float beyond the integer range).
    Php,
}

fn invalid<T>(msg: impl Into<String>) -> Result<T, PlanError> {
    Err(PlanError::Invalid(msg.into()))
}

/// A plan as `habitValidPlan` returns it.
#[derive(Debug, Clone, PartialEq)]
pub struct Plan {
    pub start: i64,
    pub duration: i64,
    pub days: Vec<i64>,
    pub time_zone: String,
    pub work_start: i64,
    pub work_end: i64,
    pub intent: String,
    pub people: Vec<(String, String)>,
}

impl Plan {
    pub fn to_value(&self) -> Value {
        json!({
            "start": self.start, "duration": self.duration, "days": self.days, "timeZone": self.time_zone,
            "workStart": self.work_start, "workEnd": self.work_end, "intent": self.intent,
            "people": self.people.iter().map(|(n, z)| json!({"name": n, "timeZone": z})).collect::<Vec<_>>(),
        })
    }
    fn tz(&self) -> Tz {
        Tz::from_str(&self.time_zone).unwrap_or(Tz::UTC)
    }
}

/// `habitInt($v)`.
fn habit_int(v: Option<&Value>) -> Result<Option<i64>, PlanError> {
    let Some(Value::Number(n)) = v else { return Ok(None) };
    if let Some(i) = n.as_i64() {
        return Ok(Some(i));
    }
    let Some(f) = n.as_f64().filter(|_| n.is_f64() || n.is_u64()) else { return Ok(None) };
    if f.floor() != f {
        return Ok(None);
    }
    if f.abs() >= 9.2e18 {
        return Err(PlanError::Php); // PHP's (int) wraps such floats around 2^64
    }
    Ok(Some(f as i64))
}

/// `(array)$v` of a decoded value, as a list of its values.
fn php_array(v: &Value) -> Vec<&Value> {
    match v {
        Value::Array(a) => a.iter().collect(),
        Value::Object(o) => o.values().collect(),
        other => vec![other],
    }
}

/// `$a[$k] ?? $default` (a present null counts as missing).
fn get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    match v {
        Value::Object(o) => o.get(key).filter(|x| !x.is_null()),
        _ => None,
    }
}

/// The characters of `[\x00-\x1F\x7F\s]` under PHP's `/u` (PCRE2_UTF | PCRE2_UCP): controls, DEL, and Unicode white space
/// (the Z categories plus tab, line feed, vertical tab, form feed, carriage return; U+0085 is not one of them).
fn is_squashed(c: char) -> bool {
    (c as u32) <= 0x1F || c == '\u{7F}' || c.is_whitespace() || c == '\u{180E}'
}

/// `habitText($v, $max, $what, $required)`.
fn habit_text(v: Option<&Value>, max: usize, what: &str, required: bool) -> Result<String, PlanError> {
    let s = match v {
        None | Some(Value::Null) => "",
        Some(Value::String(s)) => s.as_str(),
        Some(_) => return invalid(format!("{what} no es un texto.")),
    };
    let mut out = String::with_capacity(s.len());
    let mut run = false;
    for c in s.chars() {
        if is_squashed(c) {
            if !run {
                out.push(' ');
            }
            run = true;
        } else {
            out.push(c);
            run = false;
        }
    }
    let out = out.trim_matches([' ', '\t', '\n', '\r', '\0', '\x0B']).to_string();
    if required && out.is_empty() {
        return invalid(format!("Escribe {what}."));
    }
    if out.chars().count() > max {
        let mut first = what.chars();
        let upper: String = first.next().map(|c| c.to_ascii_uppercase().to_string() + first.as_str()).unwrap_or_default();
        return invalid(format!("{upper} admite hasta {max} caracteres."));
    }
    Ok(out)
}

/// `habitZone($tz)`. A zone PHP lists but chrono-tz does not know is left to PHP.
fn habit_zone(v: Option<&Value>) -> Result<String, PlanError> {
    match v {
        Some(Value::String(s)) if PHP_TIME_ZONES.contains(&s.as_str()) => {
            if Tz::from_str(s).is_err() {
                return Err(PlanError::Php);
            }
            Ok(s.clone())
        }
        _ => invalid("Esa zona horaria no existe."),
    }
}

/// `habitValidPlan($in)`, checks in PHP's order.
pub fn valid_plan(input: &Value) -> Result<Plan, PlanError> {
    if !input.is_object() && !input.is_array() {
        return invalid("Falta el plan.");
    }
    let start = habit_int(get(input, "start"))?;
    let duration = habit_int(get(input, "duration"))?;
    let Some(start) = start.filter(|s| (0..1440).contains(s) && s % STEP == 0) else {
        return invalid("La hora debe ir en cuartos de hora.");
    };
    let Some(duration) = duration.filter(|d| (MIN..=MAX).contains(d) && d % STEP == 0) else {
        return invalid("La sesión dura entre 30 minutos y 8 horas, en cuartos de hora.");
    };
    let mut days: Vec<i64> = Vec::new();
    if let Some(list) = get(input, "days") {
        for d in php_array(list) {
            match habit_int(Some(d))? {
                Some(d) if (0..=6).contains(&d) => {
                    if !days.contains(&d) {
                        days.push(d);
                    }
                }
                _ => return invalid("Ese día no existe."),
            }
        }
    }
    if days.is_empty() {
        return invalid("Elige al menos un día.");
    }
    days.sort_unstable();
    let ws = match get(input, "workStart") { None => Some(9), v => habit_int(v)? };
    let we = match get(input, "workEnd") { None => Some(18), v => habit_int(v)? };
    let (Some(ws), Some(we)) = (ws, we) else { return invalid("Tu jornada debe empezar antes de terminar.") };
    if ws < 0 || we > 24 || ws >= we {
        return invalid("Tu jornada debe empezar antes de terminar.");
    }
    let mut people = Vec::new();
    if let Some(list) = get(input, "people") {
        for p in php_array(list) {
            if people.len() >= MAX_PEOPLE {
                return invalid(format!("Puedes añadir hasta {MAX_PEOPLE} personas."));
            }
            if !p.is_object() && !p.is_array() {
                return invalid("Esa persona no es válida.");
            }
            let name = habit_text(get(p, "name"), 40, "el nombre", true)?;
            let zone = habit_zone(get(p, "timeZone"))?;
            people.push((name, zone));
        }
    }
    let time_zone = habit_zone(get(input, "timeZone"))?;
    let intent = habit_text(get(input, "intent"), 80, "lo que vas a hacer", false)?;
    Ok(Plan { start, duration, days, time_zone, work_start: ws, work_end: we, intent, people })
}

// ---------------------------------------------------------------------------------------------------------------------
// State and storage

#[derive(Debug, Clone, Default)]
pub struct State {
    /// The plan as stored (what the API returns and a rewrite keeps).
    pub raw_plan: Option<Value>,
    /// The same plan, parsed; `None` when there is none.
    pub plan: Option<Plan>,
    pub from: Option<i64>,
    pub days: Vec<String>,
}

impl State {
    /// `habitDecode($raw)`. `None` when PHP would read it otherwise than this port: not JSON for serde, or a stored plan
    /// that is not exactly one `habitValidPlan` returns.
    pub fn decode(raw: &[u8]) -> Option<State> {
        let mut state = State::lenient(raw)?;
        if let Some(raw_plan) = &state.raw_plan {
            let plan = valid_plan(raw_plan).ok()?;
            if crate::seal::php_json(&plan.to_value()) != crate::seal::php_json(raw_plan) {
                return None;
            }
            state.plan = Some(plan);
        }
        Some(state)
    }

    /// `habitDecode` keeping whatever plan is stored (used under the write lock).
    fn lenient(raw: &[u8]) -> Option<State> {
        if raw.is_empty() {
            return Some(State::default());
        }
        let d = match serde_json::from_slice::<Value>(raw).ok()? {
            v @ Value::Object(_) => v,
            _ => return Some(State::default()), // not an array, or a list (no string keys)
        };
        let raw_plan = d.get("plan").filter(|p| p.is_object() || p.is_array()).cloned();
        let plan = raw_plan.as_ref().and_then(|p| valid_plan(p).ok());
        let from = d.get("from").and_then(Value::as_i64);
        let days = get(&d, "days")
            .map(|v| php_array(v).into_iter().filter_map(|x| x.as_str().filter(|s| is_date(s)).map(str::to_string)).collect())
            .unwrap_or_default();
        Some(State { raw_plan, plan, from, days })
    }
}

pub fn file(app_dir: &Path, owner: &str) -> PathBuf {
    app_dir.join("data_storage/platform-habit").join(format!("{}.json", sha256_hex(owner.as_bytes())))
}

/// `habitDir()`: PHP creates the directory whenever it names a state file (reads included).
pub fn ensure_store(app_dir: &Path) {
    ensure_dir(&app_dir.join("data_storage/platform-habit"));
}

/// `habitRead($owner)` for the file store (`None`: see `State::decode`). Creates nothing: callers that stand for PHP's
/// read call `ensure_store` first.
pub fn read(app_dir: &Path, owner: &str) -> Option<State> {
    if !super::journal::valid_owner(owner) {
        return Some(State::default());
    }
    let path = file(app_dir, owner);
    if !path.is_file() {
        return Some(State::default());
    }
    State::decode(&std::fs::read(&path).unwrap_or_default())
}

/// `json_encode($v, JSON_UNESCAPED_UNICODE)`: slashes escaped, other characters as in `hcsJson`.
pub fn php_json_escaped_slashes(v: &Value) -> Vec<u8> {
    let text = String::from_utf8(crate::seal::php_json_unicode(v)).unwrap_or_default();
    // Inside php_json_unicode's output a '/' only ever appears inside strings, written raw: escape each one.
    text.replace('/', "\\/").into_bytes()
}

/// Storage failed (`RuntimeException('habit_storage')`: the API answers 503).
#[derive(Debug, PartialEq)]
pub struct StorageError;

/// `habitWrite($owner, $edit)`: under the lock, the edited state with its days deduplicated, kept to the last 400 and
/// sorted, written back; returns that state.
pub fn write(app_dir: &Path, owner: &str, edit: impl FnOnce(State) -> State) -> Result<State, StorageError> {
    ensure_store(app_dir);
    let mut fh = open_locked(&file(app_dir, owner)).map_err(|_| StorageError)?;
    let mut raw = Vec::new();
    let _ = fh.read_to_end(&mut raw);
    let mut out = edit(State::lenient(&raw).unwrap_or_default());
    let mut seen = HashSet::new();
    let mut days: Vec<String> = out.days.iter().filter(|d| seen.insert(d.to_string())).cloned().collect();
    let keep = days.len().saturating_sub(KEEP as usize);
    days.drain(..keep);
    days.sort();
    out.days = days;
    let mut stored = Map::new();
    stored.insert("v".into(), json!(1));
    stored.insert("plan".into(), out.raw_plan.clone().unwrap_or(Value::Null));
    stored.insert("from".into(), out.from.map(Value::from).unwrap_or(Value::Null));
    stored.insert("days".into(), json!(out.days));
    let bytes = php_json_escaped_slashes(&Value::Object(stored));
    let _ = fh.set_len(0);
    let _ = fh.seek(SeekFrom::Start(0));
    let _ = fh.write_all(&bytes);
    let _ = fh.flush();
    Ok(out)
}

/// `habitSavePlan($owner, $plan, $now)` for an already validated plan.
pub fn save_plan(app_dir: &Path, owner: &str, plan: Plan, now: i64) -> Result<State, StorageError> {
    write(app_dir, owner, |s| State { raw_plan: Some(plan.to_value()), plan: Some(plan), from: Some(s.from.unwrap_or(now)), days: s.days })
}

/// `habitClear($owner)`.
pub fn clear(app_dir: &Path, owner: &str) -> Result<State, StorageError> {
    write(app_dir, owner, |_| State::default())
}

// ---------------------------------------------------------------------------------------------------------------------
// Time

/// `habitNow()`: `HASHCOD_HABIT_CLOCK` (digits only) or `time()`. `None` for a clock this port cannot date like PHP.
pub fn now(time: i64) -> Option<i64> {
    match std::env::var("HASHCOD_HABIT_CLOCK") {
        Ok(c) if !c.is_empty() && c.bytes().all(|b| b.is_ascii_digit()) => {
            c.parse::<i64>().ok().filter(|t| ((KEEP + 10) * 86400..=super::journal::MAX_T - 20 * 86400).contains(t))
        }
        _ => Some(time),
    }
}

/// `habitLocalDate($plan, $t, $offsetDays)`.
fn local_date(tz: &Tz, t: i64, off: i64) -> Local {
    let d = midnight(tz, t);
    if off != 0 { add_days(tz, d, off) } else { d }
}

/// `habitStartAt($plan, $date)`.
fn start_at(plan: &Plan, tz: &Tz, date: NaiveDate) -> i64 {
    set_time(tz, date, (plan.start / 60) as u32, (plan.start % 60) as u32).ts
}

fn weekday(l: &Local) -> i64 {
    l.wall.weekday().num_days_from_sunday() as i64
}

fn planned(plan: &Plan, l: &Local) -> bool {
    plan.days.contains(&weekday(l))
}

fn ymd(l: &Local) -> String {
    l.wall.format("%Y-%m-%d").to_string()
}

/// `habitWindowDate($plan, $now)`.
pub fn window_date(plan: &Plan, now: i64) -> Option<String> {
    let tz = plan.tz();
    for off in [-1, 0, 1] {
        let d = local_date(&tz, now, off);
        if !planned(plan, &d) {
            continue;
        }
        let s = start_at(plan, &tz, d.wall.date());
        if now >= s - GRACE * 60 && now < s + plan.duration * 60 {
            return Some(ymd(&d));
        }
    }
    None
}

/// What `habitStats` computes, with the two numbers `habitCheckin` compares.
pub struct Stats {
    pub value: Value,
    pub streak: i64,
    pub total: i64,
}

/// `habitStats($state, $now)`.
pub fn stats(state: &State, now: i64) -> Option<Stats> {
    let plan = state.plan.as_ref()?;
    let tz = plan.tz();
    let done: HashSet<&str> = state.days.iter().map(String::as_str).collect();
    let from = state.from.unwrap_or(now);
    let today = local_date(&tz, now, 0);
    let mut cursor = local_date(&tz, from.max(now - KEEP * 86400), 0);
    let mut timeline: Vec<(String, &'static str)> = Vec::new();
    let m = 0.5f64.powf(1.0 / 13.0);
    let (mut strength, mut best, mut run, mut total) = (0.0f64, 0i64, 0i64, 0i64);
    let mut guard = 0;
    while cursor.ts <= today.ts && guard < KEEP + 2 {
        if planned(plan, &cursor) {
            let date = ymd(&cursor);
            let end = start_at(plan, &tz, cursor.wall.date()) + plan.duration * 60;
            let is_done = done.contains(date.as_str());
            if !(end <= from && !is_done) {
                let status = if is_done { "done" } else if now < end { "pending" } else { "missed" };
                match timeline.iter_mut().find(|(d, _)| *d == date) {
                    Some(slot) => slot.1 = status,
                    None => timeline.push((date.clone(), status)),
                }
                if status != "pending" {
                    let hit = if status == "done" { 1.0 } else { 0.0 };
                    strength = strength * m + hit * (1.0 - m);
                    run = if hit != 0.0 { run + 1 } else { 0 };
                    best = best.max(run);
                    total += hit as i64;
                }
            }
        }
        guard += 1;
        cursor = add_days(&tz, cursor, 1);
    }
    let streak = run;
    let total = total.max(state.days.len() as i64);

    let back = (weekday(&today) + 6) % 7;
    let monday = add_days(&tz, today, -back);
    let today_ymd = ymd(&today);
    let mut week = Vec::new();
    for i in 0..7 {
        let d = add_days(&tz, monday, i);
        let date = ymd(&d);
        let status = if !planned(plan, &d) {
            "off"
        } else if let Some((_, s)) = timeline.iter().find(|(x, _)| *x == date) {
            s
        } else if d.ts > today.ts {
            "next"
        } else if done.contains(date.as_str()) {
            "done"
        } else {
            "off"
        };
        week.push(json!({"date": date, "weekday": weekday(&d), "status": status, "today": date == today_ymd}));
    }

    let mut next = Value::Null;
    for off in -1..=8 {
        let d = local_date(&tz, now, off);
        if !planned(plan, &d) {
            continue;
        }
        let s = start_at(plan, &tz, d.wall.date());
        let e = s + plan.duration * 60;
        if e > now {
            let date = ymd(&d);
            next = json!({"date": date, "start": s, "end": e, "live": now >= s - GRACE * 60, "done": done.contains(date.as_str())});
            break;
        }
    }
    let landmark = if streak == 0 {
        if today.wall.day() == 1 { json!("mes") } else if today.wall.weekday().number_from_monday() == 1 { json!("lunes") } else { Value::Null }
    } else {
        Value::Null
    };
    let missed_last = timeline.iter().filter(|(_, s)| *s != "pending").last().is_some_and(|(_, s)| *s == "missed");
    let value = json!({
        "streak": streak, "best": best, "total": total, "goal": GOAL,
        "strength": php_float(php_round(strength * 100.0, 1)).unwrap_or(json!(0)),
        "week": week, "next": next, "landmark": landmark, "today": today_ymd, "missedLast": missed_last,
    });
    Some(Stats { value, streak, total })
}

/// `habitCheckin($owner, $now)`: `(counted, milestone)`.
pub fn checkin(app_dir: &Path, owner: &str, now: i64) -> Result<(bool, Value), StorageError> {
    ensure_store(app_dir);
    let before = read(app_dir, owner).unwrap_or_default();
    let Some(plan) = before.plan.as_ref() else { return Ok((false, Value::Null)) };
    let Some(date) = window_date(plan, now) else { return Ok((false, Value::Null)) };
    if before.days.contains(&date) {
        return Ok((false, Value::Null));
    }
    let prev = stats(&before, now);
    let after = write(app_dir, owner, |mut s| {
        s.days.push(date.clone());
        s
    })?;
    let (Some(prev), Some(now_stats)) = (prev, stats(&after, now)) else { return Ok((true, Value::Null)) };
    let mut milestone = Value::Null;
    if now_stats.total > prev.total && TOTALS.contains(&now_stats.total) {
        milestone = json!({"kind": "total", "value": now_stats.total});
    }
    if now_stats.streak > prev.streak && STREAKS.contains(&now_stats.streak) {
        milestone = json!({"kind": "streak", "value": now_stats.streak});
    }
    Ok((true, milestone))
}

/// `habitView($owner, $now)`.
pub fn view(app_dir: &Path, owner: &str, now: i64) -> Map<String, Value> {
    let path = file(app_dir, owner);
    if super::journal::valid_owner(owner) {
        ensure_store(app_dir);
    }
    let state = if super::journal::valid_owner(owner) && path.is_file() {
        let raw = std::fs::read(&path).unwrap_or_default();
        State::decode(&raw).or_else(|| State::lenient(&raw)).unwrap_or_default()
    } else {
        State::default()
    };
    let mut out = Map::new();
    out.insert("now".into(), json!(now));
    out.insert("plan".into(), state.raw_plan.clone().unwrap_or(Value::Null));
    out.insert("stats".into(), stats(&state, now).map(|s| s.value).unwrap_or(Value::Null));
    out.insert("grace".into(), json!(GRACE));
    out.insert("limits".into(), json!({"min": MIN, "max": MAX, "step": STEP, "people": MAX_PEOPLE}));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plan_in() -> Value {
        json!({"start": 960, "duration": 60, "days": [5, 1, 1], "timeZone": "America/Santo_Domingo", "intent": "  Escribir\u{a0}\u{a0}código\n ",
               "people": [{"name": "Ana", "timeZone": "Europe/Madrid"}]})
    }

    #[test]
    fn validates_in_phps_order() {
        let p = valid_plan(&plan_in()).unwrap();
        assert_eq!(p.days, vec![1, 5]);
        assert_eq!(p.intent, "Escribir código");
        assert_eq!((p.work_start, p.work_end), (9, 18));
        let bad = |patch: Value| {
            let mut v = plan_in();
            for (k, x) in patch.as_object().unwrap() {
                v[k] = x.clone();
            }
            match valid_plan(&v) {
                Err(PlanError::Invalid(m)) => m,
                other => panic!("{other:?}"),
            }
        };
        assert_eq!(bad(json!({"start": 961})), "La hora debe ir en cuartos de hora.");
        assert_eq!(bad(json!({"start": "960"})), "La hora debe ir en cuartos de hora.");
        assert_eq!(bad(json!({"duration": 15})), "La sesión dura entre 30 minutos y 8 horas, en cuartos de hora.");
        assert_eq!(bad(json!({"days": []})), "Elige al menos un día.");
        assert_eq!(bad(json!({"days": [7]})), "Ese día no existe.");
        assert_eq!(bad(json!({"workStart": 18})), "Tu jornada debe empezar antes de terminar.");
        assert_eq!(bad(json!({"timeZone": "Mars/Base"})), "Esa zona horaria no existe.");
        assert_eq!(bad(json!({"intent": 5})), "lo que vas a hacer no es un texto.");
        assert_eq!(bad(json!({"intent": "x".repeat(81)})), "Lo que vas a hacer admite hasta 80 caracteres.");
        assert_eq!(bad(json!({"people": [{"name": " ", "timeZone": "UTC"}]})), "Escribe el nombre.");
        assert_eq!(bad(json!({"people": "x"})), "Esa persona no es válida.");
        let five: Vec<Value> = (0..5).map(|_| json!({"name": "A", "timeZone": "UTC"})).collect();
        assert_eq!(bad(json!({"people": five})), "Puedes añadir hasta 4 personas.");
        assert_eq!(valid_plan(&json!("x")), Err(PlanError::Invalid("Falta el plan.".into())));
        assert_eq!(valid_plan(&json!({"start": 1e19})), Err(PlanError::Php));
        assert_eq!(valid_plan(&json!({"start": 960.0, "duration": 60, "days": 3, "timeZone": "UTC"})).unwrap().days, vec![3]);
    }

    #[test]
    fn stores_and_counts() {
        let tmp = tempfile::tempdir().unwrap();
        let owner = "v:0123456789abcdef0123456789abcdef";
        let p = valid_plan(&plan_in()).unwrap();
        // Friday 2026-12-18 16:05 in Santo Domingo = 20:05 UTC.
        let t = 1_797_624_300;
        save_plan(tmp.path(), owner, p, t - 86400 * 7).unwrap();
        let raw = std::fs::read_to_string(file(tmp.path(), owner)).unwrap();
        assert!(raw.starts_with(r#"{"v":1,"plan":{"start":960"#) && raw.contains(r#""America\/Santo_Domingo""#), "{raw}");
        assert_eq!(window_date(&read(tmp.path(), owner).unwrap().plan.unwrap(), t).as_deref(), Some("2026-12-18"));
        let (counted, milestone) = checkin(tmp.path(), owner, t).unwrap();
        assert!(counted);
        assert_eq!(milestone, json!({"kind": "total", "value": 1}));
        assert_eq!(checkin(tmp.path(), owner, t).unwrap(), (false, Value::Null));
        let v = view(tmp.path(), owner, t);
        assert_eq!(v["stats"]["total"], 1);
        clear(tmp.path(), owner).unwrap();
        assert_eq!(std::fs::read_to_string(file(tmp.path(), owner)).unwrap(), r#"{"v":1,"plan":null,"from":null,"days":[]}"#);
        std::fs::write(file(tmp.path(), owner), r#"{"plan":{"start":960.0}}"#).unwrap();
        assert!(read(tmp.path(), owner).is_none());
    }
}
