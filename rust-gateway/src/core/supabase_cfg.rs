//! `supabaseConfig()['configured']` (supabase.php) and `l8usEnabled()` (user-state-store.php): which store the per-user
//! state modules (device usage, text editor…) use. Rust only answers when neither Supabase nor the shared store is in
//! play (local files); the callers hand everything else to PHP.

use super::env::{shared_kv_enabled, Env};
use super::Step;

/// `loadEnvFile()` would read one of these and `putenv` what it holds, which Rust does not reproduce: `Php`.
pub fn env_files_present(env: &Env) -> bool {
    let mut paths = vec![env.app_dir.join(".env")];
    for name in [".env", "env", ".env.local", "dotenv"] {
        paths.push(env.secrets_dir.join(name));
    }
    paths.iter().any(|p| p.exists())
}

fn secret(env: &Env, name: &str) -> Step<String> {
    match env.secret(name) {
        Ok(v) => Step::Go(v),
        Err(_) => Step::Php,
    }
}

/// `supabaseConfig()['configured']`: a URL and a publishable or secret key.
pub fn configured(env: &Env) -> Step<bool> {
    if env_files_present(env) {
        return Step::Php;
    }
    let url = crate::step!(secret(env, "SUPABASE_URL"));
    let url = url.trim_end_matches('/');
    let mut publishable = crate::step!(secret(env, "SUPABASE_PUBLISHABLE_KEY"));
    let mut secret_key = crate::step!(secret(env, "SUPABASE_SECRET_KEY"));
    if publishable.is_empty() {
        publishable = crate::step!(secret(env, "SUPABASE_ANON_KEY"));
    }
    if secret_key.is_empty() {
        secret_key = crate::step!(secret(env, "SUPABASE_SERVICE_ROLE_KEY"));
    }
    Step::Go(!url.is_empty() && (!publishable.is_empty() || !secret_key.is_empty()))
}

/// Whether the state lives in local files of this instance: Supabase not configured and the shared store off.
/// `Go(false)` means PHP uses Supabase or the shared store (`l8usEnabled()`), which Rust leaves to PHP.
pub fn local_files_only(env: &Env) -> Step<bool> {
    if crate::step!(configured(env)) {
        return Step::Go(false);
    }
    Step::Go(!shared_kv_enabled())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn configuration_sources() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(tmp.path().join("app")).unwrap();
        std::fs::create_dir_all(tmp.path().join("secrets")).unwrap();
        let env = Env { app_dir: tmp.path().join("app"), secrets_dir: tmp.path().join("secrets") };
        if std::env::var("SUPABASE_URL").is_ok() {
            return;
        }
        assert!(matches!(configured(&env), Step::Go(false) | Step::Php));
        std::fs::write(env.secrets_dir.join("SUPABASE_URL"), "https://x.supabase.co/").unwrap();
        assert!(matches!(configured(&env), Step::Go(false) | Step::Php));
        std::fs::write(env.secrets_dir.join("SUPABASE_ANON_KEY"), "anon").unwrap();
        assert!(matches!(configured(&env), Step::Go(true)));
        std::fs::write(env.app_dir.join(".env"), "X=1").unwrap();
        assert!(matches!(configured(&env), Step::Php));
    }
}
