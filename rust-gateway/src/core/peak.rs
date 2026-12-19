//! Peak hours (platform-peak-lib.php, docs/PEAK_HOURS.md): the «Horas pico» card and the brake on the tool routes.
//!
//! - ERDT at 12:00 (platform time): every tool call waits `SLOW_US` for 30 minutes.
//! - TBU at 00:00, 16:00, 18:00 and 20:00: the tool routes answer 403 `peak_pause` for 30 minutes (`guard`).
//! Platform time is `HASHCOD_PEAK_TZ` (default America/Santo_Domingo); `HASHCOD_PEAK_CLOCK` fixes "now" for tests and
//! `HASHCOD_PEAK_OFF=1` switches the brake off, exactly as in PHP.
//!
//! Shared library: `zone`, `now`, `day_start`, `clock`, `occurrences`, `state`, `event_slots`, `hour_counts`, `levels`,
//! `hours_to_slots`, `report` (`peakReport`, given the owner's journal entries) and `guard` (`peakGuard`).

#![allow(dead_code)] // shared library: the routes ported next call the rest

use chrono::{DateTime, Duration, LocalResult, NaiveDate, NaiveDateTime, Offset, TimeZone, Timelike};
use chrono_tz::Tz;
use serde_json::{json, Value};

use super::gates::{php_intval, php_str};
use super::{Ctx, Reply, Step};

/// `PEAK_SLOT`.
pub const SLOT: i64 = 1800;
/// `PEAK_WARN`.
pub const WARN: i64 = 3600;
/// `PEAK_SLOW_US`.
pub const SLOW_US: u64 = 900_000;
/// `PEAK_HISTORY_DAYS`.
pub const HISTORY_DAYS: i64 = 30;

/// `PEAK_EVENTS`: key, short name, full name, effect, times.
pub const EVENTS: [(&str, &str, &str, &str, &[&str]); 2] = [
    ("erdt", "ERDT", "Ecosystem of rapid-deployment tools", "slow", &["12:00"]),
    ("tbu", "TBU", "Tool-based usage", "pause", &["00:00", "16:00", "18:00", "20:00"]),
];

/// `peakZone()`.
pub fn zone() -> Tz {
    let name = std::env::var("HASHCOD_PEAK_TZ").ok().filter(|v| !v.is_empty() && v != "0").unwrap_or_else(|| "America/Santo_Domingo".to_string());
    if super::auth::PHP_TIME_ZONES.contains(&name.as_str()) {
        if let Ok(tz) = name.parse::<Tz>() {
            return tz;
        }
    }
    chrono_tz::America::Santo_Domingo
}

/// `peakNow()`.
pub fn now() -> i64 {
    match std::env::var("HASHCOD_PEAK_CLOCK") {
        Ok(c) if !c.is_empty() && c.bytes().all(|b| b.is_ascii_digit()) => c.parse::<i64>().unwrap_or(i64::MAX),
        _ => super::auth::now(),
    }
}

fn local(t: i64, tz: Tz) -> DateTime<Tz> {
    DateTime::from_timestamp(t, 0).unwrap_or_default().with_timezone(&tz)
}

/// `DateTime::setTime($h, $m)` on a day: a time that does not exist (a DST gap) moves forward by the gap; an ambiguous
/// one takes the earlier instant.
fn at(tz: Tz, date: NaiveDate, h: u32, m: u32) -> i64 {
    let ndt: NaiveDateTime = date.and_hms_opt(h, m, 0).expect("valid time");
    match tz.from_local_datetime(&ndt) {
        LocalResult::Single(d) => d.timestamp(),
        LocalResult::Ambiguous(a, b) => a.timestamp().min(b.timestamp()),
        LocalResult::None => {
            let before = tz.offset_from_utc_datetime(&(ndt - Duration::hours(3))).fix().local_minus_utc() as i64;
            ndt.and_utc().timestamp() - before
        }
    }
}

/// `peakDayStart($t)`.
pub fn day_start(t: i64) -> i64 {
    day_start_in(t, zone())
}

fn day_start_in(t: i64, tz: Tz) -> i64 {
    at(tz, local(t, tz).date_naive(), 0, 0)
}

/// `peakClock($t)`: «HH:MM» in platform time.
pub fn clock(t: i64) -> String {
    local(t, zone()).format("%H:%M").to_string()
}

/// One event occurrence.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Occurrence {
    pub key: &'static str,
    pub effect: &'static str,
    pub start: i64,
    pub end: i64,
}

/// `peakOccurrences($now)`: yesterday's, today's and tomorrow's occurrences, in order.
pub fn occurrences(now: i64) -> Vec<Occurrence> {
    occurrences_in(now, zone())
}

fn occurrences_in(now: i64, tz: Tz) -> Vec<Occurrence> {
    let today = local(now, tz).date_naive();
    let mut out = Vec::new();
    for offset in [-1i64, 0, 1] {
        let day = today + Duration::days(offset);
        for (key, _, _, effect, times) in EVENTS {
            for hhmm in times {
                let (h, m) = hhmm.split_once(':').unwrap();
                let start = at(tz, day, h.parse().unwrap(), m.parse().unwrap());
                out.push(Occurrence { key, effect, start, end: start + SLOT });
            }
        }
    }
    out.sort_by_key(|o| o.start); // usort is stable since PHP 8
    out
}

/// `peakState($now)`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum State {
    Ok,
    /// An event in progress: `pause` or `slow`.
    Active { mode: &'static str, key: &'static str, start: i64, end: i64 },
    /// An event starts within the hour.
    Warn { key: &'static str, effect: &'static str, start: i64, end: i64 },
}

impl State {
    pub fn mode(&self) -> &'static str {
        match self {
            State::Ok => "ok",
            State::Active { mode, .. } => mode,
            State::Warn { .. } => "warn",
        }
    }
    /// The array PHP returns, as JSON (same keys, same order).
    pub fn to_json(&self) -> Value {
        match self {
            State::Ok => json!({"mode": "ok"}),
            State::Active { mode, key, start, end } => json!({"mode": mode, "key": key, "start": start, "end": end}),
            State::Warn { key, effect, start, end } => json!({"mode": "warn", "key": key, "effect": effect, "start": start, "end": end}),
        }
    }
}

pub fn state(now: i64) -> State {
    state_in(now, zone())
}

fn state_in(now: i64, tz: Tz) -> State {
    let occ = occurrences_in(now, tz);
    let mut active: Vec<&Occurrence> = occ.iter().filter(|o| o.start <= now && now < o.end).collect();
    active.sort_by_key(|o| if o.effect == "pause" { 0 } else { 1 });
    if let Some(o) = active.first() {
        return State::Active { mode: o.effect, key: o.key, start: o.start, end: o.end };
    }
    for o in &occ {
        if o.start > now && o.start - now <= WARN {
            return State::Warn { key: o.key, effect: o.effect, start: o.start, end: o.end };
        }
    }
    State::Ok
}

/// `peakEventSlots($key, $dayStart)`: «down» in the event, «degraded» the hour before, «up» the rest.
pub fn event_slots(key: &str, day_start: i64) -> Vec<&'static str> {
    event_slots_in(key, day_start, zone())
}

fn event_slots_in(key: &str, day_start: i64, tz: Tz) -> Vec<&'static str> {
    let mut slots = vec!["up"; 48];
    for o in occurrences_in(day_start + 43200, tz).iter().filter(|o| o.key == key) {
        for (i, slot) in slots.iter_mut().enumerate() {
            let s = day_start + i as i64 * SLOT;
            if s >= o.start && s < o.end {
                *slot = "down";
            } else if *slot != "down" && s >= o.start - WARN && s < o.start {
                *slot = "degraded";
            }
        }
    }
    slots
}

/// `peakHourCounts($entries, $kinds, $now)`.
pub fn hour_counts(entries: &[Value], kinds: &[&str], now: i64) -> [i64; 24] {
    hour_counts_in(entries, kinds, now, zone())
}

fn hour_counts_in(entries: &[Value], kinds: &[&str], now: i64, tz: Tz) -> [i64; 24] {
    let mut counts = [0i64; 24];
    let from = now - HISTORY_DAYS * 86400;
    for e in entries {
        let t = php_intval(e.get("t").unwrap_or(&Value::Null));
        let kind = php_str(e.get("kind").unwrap_or(&Value::String(String::new())));
        if t < from || !kinds.contains(&kind.as_str()) {
            continue;
        }
        counts[local(t, tz).hour() as usize] += 1;
    }
    counts
}

/// `peakLevels($counts, $redMin)`.
pub fn levels(counts: &[i64; 24], red_min: i64) -> Vec<&'static str> {
    let max = counts.iter().copied().max().unwrap_or(0);
    let red = red_min.max((max as f64 * 0.6).ceil() as i64);
    counts.iter().map(|&c| if c == 0 { "none" } else if c >= red { "down" } else { "degraded" }).collect()
}

/// `peakHoursToSlots($levels)`.
pub fn hours_to_slots(levels: &[&'static str]) -> Vec<&'static str> {
    levels.iter().flat_map(|l| [*l, *l]).collect()
}

/// `peakReport($owner, $now)` given the owner's journal entries (`pjEntries($owner)['entries']`, or none for an
/// invalid owner: see `raas_debt::journal_entries`).
pub fn report(entries: &[Value], now: i64) -> Value {
    let tz = zone();
    let day_start = day_start_in(now, tz);
    let occ = occurrences_in(now, tz);
    let mut services = Vec::new();
    for (key, short, full, effect, times) in EVENTS {
        let next = occ.iter().find(|o| o.key == key && o.end > now);
        services.push(json!({
            "key": key, "name": short, "full": full, "effect": effect, "times": times,
            "slots": event_slots_in(key, day_start, tz),
            "active": next.is_some_and(|n| n.start <= now),
            "next": next.map(|n| json!({"start": n.start, "end": n.end, "clock": local(n.start, tz).format("%H:%M").to_string()})),
        }));
    }
    let info: [(&str, &str, &str, &[&str], i64); 2] = [
        ("hum", "HUM", "Hours when you use it most", &["visit", "raas", "upload"], 2),
        ("database", "Database", "Lo que guardas en las herramientas", &["upload"], 3),
    ];
    for (key, short, full, kinds, red_min) in info {
        let counts = hour_counts_in(entries, kinds, now, tz);
        let total: i64 = counts.iter().sum();
        let max = counts.iter().copied().max().unwrap_or(0);
        let top = (total > 0).then(|| counts.iter().position(|&c| c == max).unwrap_or(0)).map(|h| format!("{h:02}:00"));
        services.push(json!({
            "key": key, "name": short, "full": full, "effect": "info", "counts": counts, "total": total, "top": top,
            "slots": hours_to_slots(&levels(&counts, red_min)),
        }));
    }
    let offset = local(now, tz).offset().fix().local_minus_utc();
    let utc_offset = format!("{}{:02}:{:02}", if offset < 0 { '-' } else { '+' }, offset.abs() / 3600, offset.abs() % 3600 / 60);
    json!({
        "now": now, "dayStart": day_start, "timeZone": tz.name(), "utcOffset": utc_offset,
        "slot": (now - day_start).div_euclid(SLOT), "days": HISTORY_DAYS, "state": state_in(now, tz).to_json(), "services": services,
        "windows": occ.iter().filter(|o| o.end > now).map(|o| json!({"key": o.key, "effect": o.effect, "start": o.start, "end": o.end})).collect::<Vec<_>>(),
    })
}

/// `peakGuard()`: in a TBU pause, 403 `peak_pause` (with `Retry-After`) on top of the headers sent so far; in ERDT,
/// the call waits `SLOW_US`. `HASHCOD_PEAK_OFF=1` switches it off.
pub async fn guard(ctx: &mut Ctx) -> Step<()> {
    if std::env::var("HASHCOD_PEAK_OFF").as_deref() == Ok("1") {
        return Step::Go(());
    }
    match state(now()) {
        State::Active { mode: "slow", .. } => {
            tokio::time::sleep(std::time::Duration::from_micros(SLOW_US)).await;
            Step::Go(())
        }
        State::Active { mode: "pause", end, .. } => Step::Halt(pause_reply(std::mem::take(&mut ctx.out), end, now())),
        _ => Step::Go(()),
    }
}

/// The 403 of a TBU pause that ends at `end`.
pub fn pause_reply(mut r: Reply, end: i64, now: i64) -> Reply {
    r.status = 403;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store");
    r.header("Retry-After", (end - now).max(1).to_string());
    let error = format!("Hora pico (TBU): las herramientas vuelven a las {} (hora de la plataforma).", clock(end));
    r.body = super::gates::json_unicode_escaped_slashes(&json!({"ok": false, "code": "peak_pause", "until": end, "error": error}));
    r
}

#[cfg(test)]
mod tests {
    use super::*;

    const SD: Tz = chrono_tz::America::Santo_Domingo;

    #[test]
    fn occurrences_and_state() {
        // 2026-12-19 20:10 UTC = 16:10 in Santo Domingo: inside the 16:00 TBU pause.
        let t = 1797711000;
        assert_eq!(local(t, SD).format("%H:%M").to_string(), "16:10");
        let s = state_in(t, SD);
        assert_eq!(s.mode(), "pause");
        let State::Active { key, start, end, .. } = s else { panic!() };
        assert_eq!((key, end - start), ("tbu", SLOT));
        assert_eq!(local(end, SD).format("%H:%M").to_string(), "16:30");
        // 15:10: TBU at 16:00 within the hour → warn; 13:00: ok; 12:05: ERDT slow.
        assert_eq!(state_in(t - 3600, SD).mode(), "warn");
        assert_eq!(state_in(t - 3 * 3600 - 600, SD).mode(), "ok");
        assert_eq!(state_in(t - 4 * 3600 - 300, SD).mode(), "slow");
        assert_eq!(occurrences_in(t, SD).len(), 15);
        let slots = event_slots_in("tbu", day_start_in(t, SD), SD);
        assert_eq!((slots[0], slots[30], slots[31], slots[32], slots[33]), ("down", "degraded", "degraded", "down", "up"));
    }

    #[test]
    fn levels_like_php() {
        let mut c = [0i64; 24];
        c[3] = 5;
        c[4] = 3;
        c[5] = 1;
        let l = levels(&c, 2);
        assert_eq!((l[0], l[3], l[4], l[5]), ("none", "down", "down", "degraded"));
    }
}
