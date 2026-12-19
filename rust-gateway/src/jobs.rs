//! Background jobs in C# (hashcod-jobs/, docs/HASHCOD_JOBS.md), started from here.
//!
//! PHP used to run the constancias' OpenTimestamps maintenance inside its only process, after a response, blocking every other
//! visitor while it waited on the calendars. Now a request that reaches the gateway starts `hashcod-jobs ots-maintenance` at most
//! once every `HASHCOD_JOBS_OTS_EVERY` seconds (default 1200), in its own process, without delaying that request. Tied to traffic
//! on purpose: a job that woke the service by itself would keep Railway's sleeping service awake and cost more. The binary
//! claims its slot in the database too, so several gateways never run it twice; with no PostgreSQL ledger it exits at once and
//! PHP keeps doing the work as before.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::OnceLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

struct Config {
    bin: String,
    every: i64,
}

fn config() -> Option<&'static Config> {
    static CONFIG: OnceLock<Option<Config>> = OnceLock::new();
    CONFIG
        .get_or_init(|| {
            let var = |name: &str| std::env::var(name).ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty());
            if var("HASHCOD_JOBS").as_deref() == Some("0") || var("HASHCOD_SEAL_DATABASE_URL").is_none() {
                return None;
            }
            let bin = var("HASHCOD_JOBS_BIN").unwrap_or_else(|| "/usr/local/bin/hashcod-jobs".to_string());
            if !std::path::Path::new(&bin).is_file() {
                return None;
            }
            let every = var("HASHCOD_JOBS_OTS_EVERY").and_then(|v| v.parse::<i64>().ok()).filter(|v| *v >= 60).unwrap_or(1200);
            Some(Config { bin, every })
        })
        .as_ref()
}

static LAST_RUN: AtomicI64 = AtomicI64::new(0);

/// Claims the slot when the last start is at least `every` seconds old; only one caller wins a slot.
fn claim(last: &AtomicI64, now: i64, every: i64) -> bool {
    let prev = last.load(Ordering::Relaxed);
    if prev != 0 && now - prev < every {
        return false;
    }
    last.compare_exchange(prev, now, Ordering::AcqRel, Ordering::Relaxed).is_ok()
}

/// Called for every request; returns immediately. Must run inside the Tokio runtime.
pub fn tick() {
    let Some(cfg) = config() else { return };
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    if !claim(&LAST_RUN, now, cfg.every) {
        return;
    }
    tokio::spawn(async move {
        let mut cmd = tokio::process::Command::new(&cfg.bin);
        cmd.arg("ots-maintenance").stdin(std::process::Stdio::null()).kill_on_drop(true);
        match tokio::time::timeout(Duration::from_secs(300), cmd.output()).await {
            Ok(Ok(out)) => {
                let summary = String::from_utf8_lossy(&out.stdout);
                let errors = String::from_utf8_lossy(&out.stderr);
                eprintln!("[jobs] ots-maintenance exit={} {}", out.status.code().unwrap_or(-1), summary.trim());
                for line in errors.lines().take(20) {
                    eprintln!("{line}");
                }
            }
            Ok(Err(error)) => eprintln!("[jobs] ots-maintenance could not start: {error}"),
            Err(_) => eprintln!("[jobs] ots-maintenance stopped after 300 s"),
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_start_per_slot() {
        let last = AtomicI64::new(0);
        assert!(claim(&last, 10_000, 1200), "the first request starts it");
        assert!(!claim(&last, 10_001, 1200), "not again within the slot");
        assert!(!claim(&last, 11_199, 1200));
        assert!(claim(&last, 11_200, 1200), "the next slot starts it again");
        assert_eq!(last.load(Ordering::Relaxed), 11_200);
    }
}
