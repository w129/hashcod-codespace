//! The per-plan rotating rental codes (rental-codes-lib.php): every 5-minute window, one code per plan (5h, 15h, 24h),
//! `HMAC-SHA3-256("hashcod-rental-code-v1|<plan>|<windowStart>")` under a key derived from `HASHCOD_RENTAL_CODE_SECRET`
//! (or the vault master key), its first 40 bits in an unambiguous Base32 as `XXXX-XXXX`. Also SHA3-256 and its HMAC
//! (PHP's `hash_hmac('sha3-256', …)`), which hin-factory-gate-lib.php uses too.

use serde_json::{json, Map, Value};

use super::{Ctx, Step};

pub const WINDOW_SECONDS: i64 = 300;
const ALPHABET: &[u8; 32] = b"23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/// `RENTAL_PLANS`: id, hours, label, price, currency (in PHP's order).
const PLANS: [(&str, i64, &str, i64, &str); 3] = [("5h", 5, "Short Sprint", 117, "US$"), ("15h", 15, "Recommended", 322, "US$"), ("24h", 24, "Full Day", 467, "US$")];

/* ---------------------------------------------------------------- SHA3-256 ---------------------------------------------------------------- */

const RC: [u64; 24] = [
    0x0000000000000001, 0x0000000000008082, 0x800000000000808a, 0x8000000080008000, 0x000000000000808b, 0x0000000080000001,
    0x8000000080008081, 0x8000000000008009, 0x000000000000008a, 0x0000000000000088, 0x0000000080008009, 0x000000008000000a,
    0x000000008000808b, 0x800000000000008b, 0x8000000000008089, 0x8000000000008003, 0x8000000000008002, 0x8000000000000080,
    0x000000000000800a, 0x800000008000000a, 0x8000000080008081, 0x8000000000008080, 0x0000000080000001, 0x8000000080008008,
];
const ROT: [u32; 25] = [0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14];

fn keccak_f(a: &mut [u64; 25]) {
    for rc in RC {
        let mut c = [0u64; 5];
        for x in 0..5 {
            c[x] = a[x] ^ a[x + 5] ^ a[x + 10] ^ a[x + 15] ^ a[x + 20];
        }
        for x in 0..5 {
            let d = c[(x + 4) % 5] ^ c[(x + 1) % 5].rotate_left(1);
            for y in 0..5 {
                a[x + 5 * y] ^= d;
            }
        }
        let mut b = [0u64; 25];
        for x in 0..5 {
            for y in 0..5 {
                b[y + 5 * ((2 * x + 3 * y) % 5)] = a[x + 5 * y].rotate_left(ROT[x + 5 * y]);
            }
        }
        for x in 0..5 {
            for y in 0..5 {
                a[x + 5 * y] = b[x + 5 * y] ^ (!b[(x + 1) % 5 + 5 * y] & b[(x + 2) % 5 + 5 * y]);
            }
        }
        a[0] ^= rc;
    }
}

const RATE: usize = 136;

/// `hash('sha3-256', $data, true)`.
pub fn sha3_256(data: &[u8]) -> [u8; 32] {
    let mut st = [0u64; 25];
    let mut msg = data.to_vec();
    msg.push(0x06);
    while msg.len() % RATE != 0 {
        msg.push(0);
    }
    *msg.last_mut().expect("non-empty") |= 0x80;
    for block in msg.chunks(RATE) {
        for (i, lane) in block.chunks(8).enumerate() {
            st[i] ^= u64::from_le_bytes(lane.try_into().expect("8 bytes"));
        }
        keccak_f(&mut st);
    }
    let mut out = [0u8; 32];
    for i in 0..4 {
        out[i * 8..i * 8 + 8].copy_from_slice(&st[i].to_le_bytes());
    }
    out
}

/// `hash_hmac('sha3-256', $data, $key, true)`.
pub fn hmac_sha3_256(key: &[u8], data: &[u8]) -> [u8; 32] {
    let mut k = if key.len() > RATE { sha3_256(key).to_vec() } else { key.to_vec() };
    k.resize(RATE, 0);
    let mut inner: Vec<u8> = k.iter().map(|b| b ^ 0x36).collect();
    inner.extend_from_slice(data);
    let ih = sha3_256(&inner);
    let mut outer: Vec<u8> = k.iter().map(|b| b ^ 0x5c).collect();
    outer.extend_from_slice(&ih);
    sha3_256(&outer)
}

/* ---------------------------------------------------------------- the codes ---------------------------------------------------------------- */

/// `rentalCodeSigningKey()`.
pub fn signing_key(ctx: &Ctx) -> Step<Vec<u8>> {
    use hmac::{Hmac, Mac};
    let Ok(configured) = ctx.env.secret("HASHCOD_RENTAL_CODE_SECRET") else { return Step::Php };
    let configured = super::env::php_trim(&configured);
    let base: Vec<u8> = if !configured.is_empty() {
        configured.as_bytes().to_vec()
    } else {
        match ctx.env.vault_master_key() {
            Ok(k) => k.to_vec(),
            Err(_) => return Step::Php,
        }
    };
    let mut mac = Hmac::<sha2::Sha256>::new_from_slice(&base).expect("any key length works");
    mac.update(b"hashcod|rental-code-key|v1");
    Step::Go(mac.finalize().into_bytes().to_vec())
}

/// `rentalCodeWindowStart($t)`.
pub fn window_start(t: i64) -> i64 {
    t.div_euclid(WINDOW_SECONDS) * WINDOW_SECONDS
}

/// `rentalCodeEncode40Bits($bytes5)`.
fn encode40(b: &[u8]) -> String {
    let bits = b[..5].iter().fold(0u64, |acc, x| (acc << 8) | *x as u64);
    let s: String = (0..8).rev().map(|i| ALPHABET[((bits >> (i * 5)) & 31) as usize] as char).collect();
    format!("{}-{}", &s[..4], &s[4..])
}

/// `rentalCodeForPlanWindow($plan, $windowStart)`.
pub fn code_for(key: &[u8], plan: &str, window: i64) -> String {
    encode40(&hmac_sha3_256(key, format!("hashcod-rental-code-v1|{plan}|{window}").as_bytes()))
}

/// `rentalCodesCurrent($t)`.
pub fn current(key: &[u8], t: i64) -> Map<String, Value> {
    let start = window_start(t);
    let mut codes = Map::new();
    for (id, hours, label, price, currency) in PLANS {
        codes.insert(id.into(), json!({"plan": id, "hours": hours, "label": label, "price": price, "currency": currency, "code": code_for(key, id, start)}));
    }
    let mut out = Map::new();
    out.insert("windowStart".into(), json!(start));
    out.insert("expiresAt".into(), json!(start + WINDOW_SECONDS));
    out.insert("windowSeconds".into(), json!(WINDOW_SECONDS));
    out.insert("serverNow".into(), json!(t));
    out.insert("codes".into(), Value::Object(codes));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hx(b: &[u8]) -> String {
        b.iter().map(|x| format!("{x:02x}")).collect()
    }

    #[test]
    fn sha3_vectors() {
        assert_eq!(hx(&sha3_256(b"")), "a7ffc6f8bf1ed76651c14756a061d662f580ff4de43b49fa82d80a4b80f8434a");
        assert_eq!(hx(&sha3_256(b"abc")), "3a985da74fe225b2045c172d6bd390bd855f086e3e9d525b46bfe24511431532");
        assert_eq!(hx(&sha3_256(&[b'a'; 200])), "cce34485baf2bf2aca99b94833892a4f52896d3d153f7b840cc4f9fe695f1387");
        assert_eq!(hx(&hmac_sha3_256(&[b'k'; 200], b"x")), "00a087ab4e0597c20bfd6930f09a43fedd3e1c5455d21fcc68a8b96afcca501d");
    }

    #[test]
    fn hmac_vector() {
        // NIST HMAC-SHA3-256 sample (key 0x00..0x1f, "Sample message for keylen<blocklen").
        let key: Vec<u8> = (0u8..32).collect();
        assert_eq!(hx(&hmac_sha3_256(&key, b"Sample message for keylen<blocklen")), "4fe8e202c4f058e8dddc23d8c34e467343e23555e24fc2f025d598f558f67205");
    }

    #[test]
    fn windows_and_encoding() {
        assert_eq!(window_start(1_000_000_123), 999_999_900);
        assert_eq!(window_start(599), 300);
        assert_eq!(window_start(-1), -300);
        assert_eq!(encode40(&[0, 0, 0, 0, 0]), "2222-2222");
        assert_eq!(encode40(&[255; 5]), "ZZZZ-ZZZZ");
    }
}
