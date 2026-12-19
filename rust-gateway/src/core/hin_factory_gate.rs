//! The HIN Factory's rotating entry code (hin-factory-gate-lib.php): every 5-minute window, the first 4 bytes of
//! `HMAC-SHA3-256("hin-factory-gate-v1|<windowStart>")` keyed with the platform's ML-DSA-87 secret key
//! (`hinCardKeypair()`, stored as `L8_HIN_CARD_MLDSA87_KEYPAIR_JSON`), upper-case hex as `XXXX-XXXX`.
//!
//! `Step::Php` when the keypair is not stored yet: PHP then generates it (a Python child process) and writes the vault.

use serde_json::Value;

use super::{phpjson, Ctx, Step};

pub const WINDOW_SECONDS: i64 = 300;

/// `hinCardKeypairFromStored()['secret_key_b64']`, when PHP would use the stored keypair as it is.
pub fn secret_key(ctx: &Ctx) -> Step<String> {
    let Ok(raw) = ctx.env.secret("L8_HIN_CARD_MLDSA87_KEYPAIR_JSON") else { return Step::Php };
    let raw = super::env::php_trim(&raw);
    if raw.is_empty() {
        return Step::Php;
    }
    let kp = match phpjson::decode(raw.as_bytes()) {
        Ok(Some(v)) if phpjson::is_array(&v) => v,
        Ok(_) => return Step::Php,
        Err(_) => return Step::Php,
    };
    let field = |k: &str| -> Result<String, ()> {
        match phpjson::get(&kp, k) {
            None | Some(Value::Null) => Ok(String::new()),
            v => phpjson::strval(v).map(|s| super::env::php_trim(&s).to_string()).map_err(|_| ()),
        }
    };
    match (field("public_key_b64"), field("secret_key_b64")) {
        (Ok(p), Ok(s)) if !p.is_empty() && !s.is_empty() => Step::Go(s),
        _ => Step::Php,
    }
}

/// `hinGateWindowStart($now)`.
pub fn window_start(now: i64) -> i64 {
    // intdiv() truncates toward zero; `now` is never negative here.
    (now / WINDOW_SECONDS) * WINDOW_SECONDS
}

/// `hinGateCodeForWindow($windowStart)`.
pub fn code_for(secret_key_b64: &str, window: i64) -> String {
    let mac = super::rental_codes::hmac_sha3_256(secret_key_b64.as_bytes(), format!("hin-factory-gate-v1|{window}").as_bytes());
    let hex: String = mac[..4].iter().map(|b| format!("{b:02X}")).collect();
    format!("{}-{}", &hex[..4], &hex[4..])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn code_shape() {
        let c = code_for("abc", 300);
        assert_eq!(c.len(), 9);
        assert_eq!(&c[4..5], "-");
        assert_eq!(window_start(601), 600);
    }
}
