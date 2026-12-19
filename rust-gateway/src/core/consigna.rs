//! OpencriptG › Consigna, public link side (hashcod-consigna-lib.php, docs/OPENCRIPTG_CONSIGNA.md): the 80-bit
//! HMAC-SHA-256 signature of a FileCodeBox pickup code (`consignaSign`), keyed from the platform's data key, and the
//! 404 page of a link that does not check out (`consignaNotFound`).

use super::raas_php as php;

/// `consignaKey($purpose)`: `hash_hmac('sha256', "consigna|$purpose|v1", secretsDataKey(), true)`.
pub fn key(data_key: &[u8; 32], purpose: &str) -> [u8; 32] {
    php::hmac_sha256(data_key, format!("consigna|{purpose}|v1").as_bytes())
}

/// `consignaB32($bin)`: base32 (a–z, 2–7), the last group padded with zero bits, no `=`.
pub fn b32(bin: &[u8]) -> String {
    const ALPHA: &[u8] = b"abcdefghijklmnopqrstuvwxyz234567";
    let bits: String = bin.iter().map(|b| format!("{b:08b}")).collect();
    bits.as_bytes()
        .chunks(5)
        .map(|chunk| {
            let mut v = 0usize;
            for i in 0..5 {
                v = v * 2 + usize::from(chunk.get(i) == Some(&b'1'));
            }
            ALPHA[v] as char
        })
        .collect()
}

/// `consignaSign($code)`: 16 base32 characters of the first 10 bytes of the HMAC.
pub fn sign(data_key: &[u8; 32], code: &str) -> String {
    let mac = php::hmac_sha256(&key(data_key, "link"), format!("consigna-link|{code}").as_bytes());
    b32(&mac[..10])
}

/// `/c/<código>.<firma>` (router.php's pattern): the code and the signature.
pub fn parse_link(uri: &str) -> Option<(&str, &str)> {
    let rest = uri.strip_prefix("/c/")?;
    let (code, sig) = rest.split_once('.')?;
    let code_ok = (4..=12).contains(&code.len()) && code.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit());
    let sig_ok = sig.len() == 16 && sig.bytes().all(|b| b.is_ascii_lowercase() || (b'2'..=b'7').contains(&b));
    (code_ok && sig_ok).then_some((code, sig))
}

/// The body of `consignaNotFound()`.
pub const NOT_FOUND_PAGE: &str = concat!(
    r#"<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>No encontrado · Hashcod</title>"#,
    r#"<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#fafafa;color:#171717;font:15px/1.5 system-ui,sans-serif">"#,
    r#"<main style="max-width:420px;padding:28px;border:1px solid #e5e5e5;border-radius:16px;background:#fff;text-align:center">"#,
    r#"<h1 style="font-size:19px;margin:0 0 8px">Este enlace no existe</h1><p style="margin:0;color:#525252">Revisa que el QR o el enlace estén completos. "#,
    r#"Lo guardado en la consigna de OpencriptG no caduca: si el enlace es correcto, vuelve a intentarlo.</p></main></body></html>"#,
);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn links() {
        assert_eq!(b32(b"\xff\x00"), "74aa");
        assert_eq!(b32(&[0u8; 10]).len(), 16);
        assert_eq!(parse_link("/c/ABCD1.abcdefghijklmnop"), Some(("ABCD1", "abcdefghijklmnop")));
        assert_eq!(parse_link("/c/abcd1.abcdefghijklmnop"), None);
        assert_eq!(parse_link("/c/ABCD1.abcdefghijklmno1"), None);
        assert_eq!(parse_link("/c/ABC.abcdefghijklmnop"), None);
        assert_eq!(sign(&[1u8; 32], "ABCDE").len(), 16);
    }
}
