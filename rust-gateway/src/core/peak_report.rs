//! The «Horas pico» card's report (platform-peak-lib.php, `peakReport` and what it uses), for `GET /api/platform-peak`.
//!
//! Named `peak_report` so it stays apart from the period guard's `peakGuard`/`peakState` port (core/peak.rs, written
//! separately): this module computes the same schedule on its own, for the card.
//!
//! Also holds `resolve`, PHP's way of turning a wall-clock time in a time zone into an instant (DateTime::setTime and
//! `modify('+N day')`): a time inside a DST gap moves forward by the gap, an ambiguous one takes the earlier instant.

use std::str::FromStr;

use chrono::{DateTime, Duration, LocalResult, NaiveDate, NaiveDateTime, NaiveTime, Offset, TimeZone, Timelike};
use chrono_tz::Tz;
use serde_json::{json, Value};

use super::auth::PHP_TIME_ZONES;
use super::journal::{Entry, MAX_T};

/// `PEAK_SLOT`, `PEAK_WARN`, `PEAK_HISTORY_DAYS`.
pub const SLOT: i64 = 1800;
pub const WARN: i64 = 3600;
pub const HISTORY_DAYS: i64 = 30;

/// `PEAK_EVENTS`: key, short name, full name, effect, platform clock times.
const EVENTS: [(&str, &str, &str, &str, &[&str]); 2] = [
    ("erdt", "ERDT", "Ecosystem of rapid-deployment tools", "slow", &["12:00"]),
    ("tbu", "TBU", "Tool-based usage", "pause", &["00:00", "16:00", "18:00", "20:00"]),
];

// ---------------------------------------------------------------------------------------------------------------------
// Wall clock helpers (PHP DateTime semantics)

/// A wall-clock time in a zone and the instant PHP resolves it to.
#[derive(Debug, Clone, Copy)]
pub struct Local {
    pub wall: NaiveDateTime,
    pub ts: i64,
}

/// The instant PHP gives a wall-clock time in `tz`, and the wall clock that instant actually shows.
pub fn resolve(tz: &Tz, wall: NaiveDateTime) -> Local {
    let ts = match tz.from_local_datetime(&wall) {
        LocalResult::Single(dt) => dt.timestamp(),
        LocalResult::Ambiguous(a, b) => a.timestamp().min(b.timestamp()),
        LocalResult::None => {
            // In a gap: read the wall clock with the offset in force before the gap (it moves forward by the gap).
            let before = tz.offset_from_utc_datetime(&(wall - Duration::hours(26))).fix().local_minus_utc() as i64;
            wall.and_utc().timestamp() - before
        }
    };
    Local { wall: at(tz, ts).naive_local(), ts }
}

pub fn at(tz: &Tz, ts: i64) -> DateTime<Tz> {
    DateTime::from_timestamp(ts, 0).unwrap_or_default().with_timezone(tz)
}

/// `->setTime($h, $m)` on a value whose wall date is `date`.
pub fn set_time(tz: &Tz, date: NaiveDate, h: u32, m: u32) -> Local {
    resolve(tz, date.and_time(NaiveTime::from_hms_opt(h, m, 0).unwrap_or_default()))
}

/// `->modify('+N day')`: the same wall time, N days later (or earlier), resolved again.
pub fn add_days(tz: &Tz, local: Local, days: i64) -> Local {
    resolve(tz, local.wall + Duration::days(days))
}

/// `(new DateTimeImmutable('@' . $t))->setTimezone($tz)->setTime(0, 0)`.
pub fn midnight(tz: &Tz, t: i64) -> Local {
    set_time(tz, at(tz, t).date_naive(), 0, 0)
}

/// PHP's `format('P')`: `+HH:MM`.
pub fn offset_p(tz: &Tz, t: i64) -> String {
    let secs = at(tz, t).offset().fix().local_minus_utc();
    let sign = if secs < 0 { '-' } else { '+' };
    let secs = secs.abs();
    format!("{sign}{:02}:{:02}", secs / 3600, (secs % 3600) / 60)
}

// ---------------------------------------------------------------------------------------------------------------------
// Settings

/// `peakZone()`: `HASHCOD_PEAK_TZ` when it is one of PHP's identifiers, else America/Santo_Domingo. `None` when PHP knows
/// the zone but chrono-tz does not (then PHP answers).
pub fn zone() -> Option<Tz> {
    let raw = std::env::var("HASHCOD_PEAK_TZ").unwrap_or_default();
    // `getenv(...) ?: default`: an empty value and "0" are falsy.
    let name = if raw.is_empty() || raw == "0" { "America/Santo_Domingo".to_string() } else { raw };
    let name = if PHP_TIME_ZONES.contains(&name.as_str()) { name } else { "America/Santo_Domingo".to_string() };
    Tz::from_str(&name).ok()
}

/// `peakNow()`: `HASHCOD_PEAK_CLOCK` (digits only) or `time()`. `None` for a clock this port cannot date like PHP.
pub fn now(time: i64) -> Option<i64> {
    match std::env::var("HASHCOD_PEAK_CLOCK") {
        Ok(c) if !c.is_empty() && c.bytes().all(|b| b.is_ascii_digit()) => {
            c.parse::<i64>().ok().filter(|t| (2 * 86400..=MAX_T - 3 * 86400).contains(t))
        }
        _ => Some(time),
    }
}

/// `getenv('HASHCOD_PEAK_OFF') !== '1'`.
pub fn enforced() -> bool {
    std::env::var("HASHCOD_PEAK_OFF").map_or(true, |v| v != "1")
}

// ---------------------------------------------------------------------------------------------------------------------
// The schedule

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Occurrence {
    pub key: &'static str,
    pub effect: &'static str,
    pub start: i64,
    pub end: i64,
}

/// `peakOccurrences($now)`: every event of yesterday, today and tomorrow, by start.
pub fn occurrences(tz: &Tz, now: i64) -> Vec<Occurrence> {
    let today = midnight(tz, now);
    let mut out = Vec::new();
    for offset in [-1i64, 0, 1] {
        let day = add_days(tz, today, offset);
        for (key, _, _, effect, times) in EVENTS {
            for hhmm in times {
                let (h, m) = hhmm.split_once(':').unwrap_or(("0", "0"));
                let start = set_time(tz, day.wall.date(), h.parse().unwrap_or(0), m.parse().unwrap_or(0)).ts;
                out.push(Occurrence { key, effect, start, end: start + SLOT });
            }
        }
    }
    out.sort_by_key(|o| o.start); // stable, like PHP 8's usort
    out
}

/// `peakState($now)`.
pub fn state(tz: &Tz, now: i64) -> Value {
    let all = occurrences(tz, now);
    let mut active: Vec<&Occurrence> = all.iter().filter(|o| o.start <= now && now < o.end).collect();
    active.sort_by_key(|o| if o.effect == "pause" { 0 } else { 1 });
    if let Some(o) = active.first() {
        return json!({"mode": o.effect, "key": o.key, "start": o.start, "end": o.end});
    }
    for o in &all {
        if o.start > now && o.start - now <= WARN {
            return json!({"mode": "warn", "key": o.key, "effect": o.effect, "start": o.start, "end": o.end});
        }
    }
    json!({"mode": "ok"})
}

/// `peakEventSlots($key, $dayStart)`.
fn event_slots(tz: &Tz, key: &str, day_start: i64) -> Vec<&'static str> {
    let mut slots = vec!["up"; 48];
    for o in occurrences(tz, day_start + 43200).iter().filter(|o| o.key == key) {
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
fn hour_counts(tz: &Tz, entries: &[Entry], kinds: &[&str], now: i64) -> [i64; 24] {
    let mut counts = [0i64; 24];
    let from = now - HISTORY_DAYS * 86400;
    for e in entries {
        if e.t < from || !kinds.contains(&e.kind.as_str()) {
            continue;
        }
        counts[at(tz, e.t).hour() as usize] += 1;
    }
    counts
}

/// `peakLevels($counts, $redMin)` doubled into 48 half hours (`peakHoursToSlots`).
fn level_slots(counts: &[i64; 24], red_min: i64) -> Vec<&'static str> {
    let max = *counts.iter().max().unwrap_or(&0);
    let red = red_min.max((max as f64 * 0.6).ceil() as i64);
    counts.iter().flat_map(|&c| {
        let level = if c == 0 { "none" } else if c >= red { "down" } else { "degraded" };
        [level, level]
    }).collect()
}

/// `peakReport($owner, $now)` over the owner's journal records (empty for an invalid owner).
pub fn report(tz: &Tz, entries: &[Entry], now: i64) -> serde_json::Map<String, Value> {
    let day_start = midnight(tz, now).ts;
    let all = occurrences(tz, now);
    let mut services = Vec::new();
    for (key, short, full, effect, times) in EVENTS {
        let next = all.iter().find(|o| o.key == key && o.end > now);
        services.push(json!({
            "key": key, "name": short, "full": full, "effect": effect, "times": times,
            "slots": event_slots(tz, key, day_start),
            "active": next.is_some_and(|n| n.start <= now),
            "next": next.map(|n| json!({"start": n.start, "end": n.end, "clock": at(tz, n.start).format("%H:%M").to_string()})),
        }));
    }
    let info: [(&str, &str, &str, &[&str], i64); 2] = [
        ("hum", "HUM", "Hours when you use it most", &["visit", "raas", "upload"], 2),
        ("database", "Database", "Lo que guardas en las herramientas", &["upload"], 3),
    ];
    for (key, short, full, kinds, red_min) in info {
        let counts = hour_counts(tz, entries, kinds, now);
        let total: i64 = counts.iter().sum();
        let top = if total > 0 {
            let max = *counts.iter().max().unwrap_or(&0);
            counts.iter().position(|&c| c == max).map(|h| json!(format!("{h:02}:00"))).unwrap_or(Value::Null)
        } else {
            Value::Null
        };
        services.push(json!({"key": key, "name": short, "full": full, "effect": "info", "counts": counts, "total": total, "top": top, "slots": level_slots(&counts, red_min)}));
    }
    let windows: Vec<Value> = all.iter().filter(|o| o.end > now).map(|o| json!({"key": o.key, "effect": o.effect, "start": o.start, "end": o.end})).collect();
    let mut out = serde_json::Map::new();
    out.insert("now".into(), json!(now));
    out.insert("dayStart".into(), json!(day_start));
    out.insert("timeZone".into(), json!(tz.name()));
    out.insert("utcOffset".into(), json!(offset_p(tz, now)));
    out.insert("slot".into(), json!((now - day_start) / SLOT));
    out.insert("days".into(), json!(HISTORY_DAYS));
    out.insert("state".into(), state(tz, now));
    out.insert("services".into(), Value::Array(services));
    out.insert("windows".into(), Value::Array(windows));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn santo_domingo_schedule() {
        let tz: Tz = "America/Santo_Domingo".parse().unwrap();
        // 2026-12-19 16:10 in Santo Domingo (UTC-4) = 20:10 UTC: inside the TBU pause of 16:00.
        let now = 1_797_711_000;
        let s = state(&tz, now);
        assert_eq!(s["mode"], "pause");
        assert_eq!(s["key"], "tbu");
        let r = report(&tz, &[], now);
        assert_eq!(r["utcOffset"], "-04:00");
        assert_eq!(r["services"][1]["slots"][32], "down");
        assert_eq!(r["services"][1]["slots"][30], "degraded");
        assert_eq!(r["services"][2]["top"], Value::Null);
    }

    #[test]
    fn gaps_and_overlaps_resolve_like_php() {
        let ny: Tz = "America/New_York".parse().unwrap();
        // php: (new DateTime('2026-11-01 01:30', NY))->getTimestamp() = 1793511000 (EDT, the earlier one)
        let amb = resolve(&ny, NaiveDate::from_ymd_opt(2026, 11, 1).unwrap().and_hms_opt(1, 30, 0).unwrap());
        assert_eq!(amb.ts, 1_793_511_000);
        // php: (new DateTime('2026-03-08 02:30', NY))->format('c') = 2026-03-08T03:30:00-04:00
        let gap = resolve(&ny, NaiveDate::from_ymd_opt(2026, 3, 8).unwrap().and_hms_opt(2, 30, 0).unwrap());
        assert_eq!(gap.wall.hour(), 3);
        assert_eq!(gap.ts, 1_772_955_000);
    }
}
