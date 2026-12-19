//! A response body produced while it is sent, through `file_body::stream`: the bytes PHP echoes and flushes part by
//! part (Hashcod Send's stored parts, an S3 object PHP's curl writes to `php://output`) without holding the whole file.
//!
//! `spawn` makes a named pipe (FIFO) in the temporary directory and returns its path for `file_body::stream`. A thread
//! waits until the response body opens the pipe for reading (at most 60 s), removes the pipe's name, and runs the
//! producer, whose writes reach the client as they are made; the body ends when the producer returns. A producer that
//! stops early (a missing part) ends the body early, as PHP's output stops.

use std::ffi::CString;
use std::io::Write;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::io::FromRawFd;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

fn random_hex(n: usize) -> String {
    let mut b = vec![0u8; n];
    getrandom::getrandom(&mut b).expect("the OS random source is available");
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn open_writer(path: &Path) -> Option<std::fs::File> {
    let c = CString::new(path.as_os_str().as_bytes()).ok()?;
    let started = Instant::now();
    loop {
        // O_NONBLOCK: fails with ENXIO until a reader has the pipe open.
        let fd = unsafe { libc::open(c.as_ptr(), libc::O_WRONLY | libc::O_NONBLOCK | libc::O_CLOEXEC) };
        if fd >= 0 {
            unsafe {
                let flags = libc::fcntl(fd, libc::F_GETFL);
                libc::fcntl(fd, libc::F_SETFL, flags & !libc::O_NONBLOCK);
            }
            return Some(unsafe { std::fs::File::from_raw_fd(fd) });
        }
        if started.elapsed() > Duration::from_secs(60) {
            return None;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
}

/// A FIFO whose reader gets what `producer` writes. `None` when the pipe cannot be made.
pub fn spawn<F>(producer: F) -> Option<PathBuf>
where
    F: FnOnce(&mut dyn Write) + Send + 'static,
{
    let path = std::env::temp_dir().join(format!("l8-rust-body-{}.fifo", random_hex(12)));
    let c = CString::new(path.as_os_str().as_bytes()).ok()?;
    if unsafe { libc::mkfifo(c.as_ptr(), 0o600) } != 0 {
        return None;
    }
    let p = path.clone();
    std::thread::spawn(move || {
        let writer = open_writer(&p);
        let _ = std::fs::remove_file(&p);
        if let Some(mut w) = writer {
            producer(&mut w);
            let _ = w.flush();
        }
    });
    Some(path)
}

/// Makes `reply`'s body what `producer` writes, streamed through a pipe (`spawn` + `file_body::stream`); where no pipe
/// can be made the bytes are gathered first, on a thread of their own.
pub fn stream_into<F>(reply: &mut super::Reply, producer: F)
where
    F: FnOnce(&mut dyn Write) + Send + 'static,
{
    let slot = std::sync::Arc::new(std::sync::Mutex::new(Some(producer)));
    let inner = slot.clone();
    let spawned = spawn(move |w| {
        if let Some(f) = inner.lock().ok().and_then(|mut g| g.take()) {
            f(w);
        }
    });
    match spawned {
        Some(path) => super::file_body::stream(reply, &path),
        None => {
            if let Some(f) = slot.lock().ok().and_then(|mut g| g.take()) {
                reply.body = std::thread::spawn(move || {
                    let mut buf = Vec::new();
                    f(&mut buf);
                    buf
                })
                .join()
                .unwrap_or_default();
            }
        }
    }
}

/// Writes `bytes`; `false` once the reader went away (the client closed the connection).
pub fn write_all(w: &mut dyn Write, bytes: &[u8]) -> bool {
    w.write_all(bytes).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_reader_gets_every_write() {
        let path = spawn(|w| {
            for i in 0..50u8 {
                assert!(write_all(w, &[i; 1000]));
            }
        })
        .unwrap();
        let got = std::fs::read(&path).unwrap();
        assert_eq!(got.len(), 50_000);
        assert_eq!(got[49_999], 49);
        assert!(!path.exists());
    }
}
