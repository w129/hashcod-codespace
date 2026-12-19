//! File operations the way the PHP state modules do them, so both languages can share the same files: `mkdir(…, 0700,
//! true)`, `chmod`, the temporary-file-then-rename save under `flock` (device usage, text editor), and the `fopen('c+')`
//! + `flock(LOCK_EX)` read-modify-write (inbox index, neural network). `File::lock` is `flock(2)` on Unix, the same lock
//! PHP's `flock()` takes.

use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::Path;

/// `mkdir($dir, 0700, true)` when it is missing.
pub fn mkdir_0700(dir: &Path) {
    if !dir.is_dir() {
        let mut b = std::fs::DirBuilder::new();
        b.recursive(true);
        #[cfg(unix)]
        std::os::unix::fs::DirBuilderExt::mode(&mut b, 0o700);
        let _ = b.create(dir);
    }
}

/// `@chmod($path, $mode)`.
pub fn chmod(path: &Path, mode: u32) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode));
    }
    #[cfg(not(unix))]
    let _ = (path, mode);
}

fn random_hex(n: usize) -> String {
    let mut b = vec![0u8; n];
    getrandom::getrandom(&mut b).expect("the OS random source is available");
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// `$tmp = $path.'.'.bin2hex(random_bytes(6)).'.tmp'`, `fopen($tmp, 'xb')`, `flock`, `fwrite`, `rename($tmp, $path)`,
/// `chmod 0600` on both. `false` where PHP's save returns false.
pub fn write_atomic_flock(path: &Path, payload: &[u8]) -> bool {
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(format!(".{}.tmp", random_hex(6)));
    let tmp = std::path::PathBuf::from(tmp);
    let Ok(mut f) = OpenOptions::new().write(true).create_new(true).open(&tmp) else { return false };
    let mut ok = false;
    if f.lock().is_ok() {
        ok = f.write_all(payload).is_ok();
        let _ = f.flush();
        let _ = f.unlock();
    }
    drop(f);
    if !ok {
        let _ = std::fs::remove_file(&tmp);
        return false;
    }
    chmod(&tmp, 0o600);
    if std::fs::rename(&tmp, path).is_err() {
        let _ = std::fs::remove_file(&tmp);
        return false;
    }
    chmod(path, 0o600);
    true
}

/// An open `fopen($path, 'c+')` handle held under `flock(LOCK_EX)` until dropped.
pub struct Locked {
    file: File,
}

impl Locked {
    /// `fopen($path, 'c+')` then `flock(LOCK_EX)`; `None` when the file cannot be opened or locked.
    pub fn open(path: &Path) -> Option<Locked> {
        // fopen('c+') creates a missing file with mode 0666 & ~umask, as Rust does.
        let file = OpenOptions::new().read(true).write(true).create(true).truncate(false).open(path).ok()?;
        file.lock().ok()?;
        Some(Locked { file })
    }

    /// `stream_get_contents($h)` from the start.
    pub fn read_all(&mut self) -> Vec<u8> {
        let mut raw = Vec::new();
        let _ = self.file.seek(SeekFrom::Start(0));
        let _ = self.file.read_to_end(&mut raw);
        raw
    }

    /// `ftruncate($h, 0); rewind($h); fwrite($h, $data); fflush($h)`.
    pub fn replace(&mut self, data: &[u8]) {
        let _ = self.file.set_len(0);
        let _ = self.file.seek(SeekFrom::Start(0));
        let _ = self.file.write_all(data);
        let _ = self.file.flush();
    }
}

impl Drop for Locked {
    fn drop(&mut self) {
        let _ = self.file.unlock();
    }
}
