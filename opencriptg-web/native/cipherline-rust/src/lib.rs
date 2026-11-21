//! CipherLine · verificador CSG en Rust (RustCrypto: `hmac`, `sha2`), compilado a WebAssembly.
//!
//! `cl_batch` recibe K_D, el artID, la versión, las bases y las formas canónicas de todos los trazos, y escribe:
//! `n·32` bytes con d_i = HMAC-SHA256(K_D, artID ‖ 0x00 ‖ version ‖ i), `n·24` bytes con V̂_i (3 × f64 LE)
//! y 32 bytes con la raíz Merkle (hojas SHA-256(0x00 ‖ canónica), nodos SHA-256(0x01 ‖ L ‖ R)).

use hmac::{Hmac, Mac};
use sha2::{Digest, Sha256};

type HmacSha256 = Hmac<Sha256>;

/// HMAC del trazo i.
pub fn stroke_hmac(kd: &[u8], art: &[u8], version: u32, i: u64) -> [u8; 32] {
    let mut m = HmacSha256::new_from_slice(kd).expect("HMAC acepta cualquier longitud de clave");
    m.update(art);
    m.update(&[0]);
    m.update(&version.to_be_bytes());
    m.update(&i.to_be_bytes());
    m.finalize().into_bytes().into()
}

/// V̂ = V / ‖V‖ con V_j = B_j · (1 + d_j) / 257.
pub fn v_hat(d: &[u8; 32], b: [f64; 3]) -> [f64; 3] {
    let mut v = [0.0; 3];
    let mut n = 0.0;
    for j in 0..3 {
        v[j] = b[j] * (1.0 + f64::from(d[j])) / 257.0;
        n += v[j] * v[j];
    }
    let n = n.sqrt();
    [v[0] / n, v[1] / n, v[2] / n]
}

pub fn leaf(canonical: &[u8]) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update([0u8]);
    h.update(canonical);
    h.finalize().into()
}

pub fn merkle(mut lv: Vec<[u8; 32]>) -> [u8; 32] {
    if lv.is_empty() {
        return Sha256::digest([]).into();
    }
    while lv.len() > 1 {
        let mut nx = Vec::with_capacity(lv.len().div_ceil(2));
        for pair in lv.chunks(2) {
            if pair.len() == 1 {
                nx.push(pair[0]);
            } else {
                let mut h = Sha256::new();
                h.update([1u8]);
                h.update(pair[0]);
                h.update(pair[1]);
                nx.push(h.finalize().into());
            }
        }
        lv = nx;
    }
    lv[0]
}

#[no_mangle]
pub extern "C" fn cl_alloc(n: u32) -> *mut u8 {
    let mut v = vec![0u8; n as usize];
    let p = v.as_mut_ptr();
    core::mem::forget(v);
    p
}

/// # Safety
/// `p` debe venir de `cl_alloc(n)` con el mismo `n`.
#[no_mangle]
pub unsafe extern "C" fn cl_free(p: *mut u8, n: u32) {
    // SAFETY: el llamante garantiza que (p, n) proviene de cl_alloc.
    drop(Vec::from_raw_parts(p, n as usize, n as usize));
}

/// # Safety
/// Todos los punteros deben apuntar a regiones válidas de la memoria lineal con las longitudes indicadas;
/// `out` debe tener `n·56 + 32` bytes.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn cl_batch(
    kd: *const u8,
    art: *const u8,
    art_len: u32,
    version: u32,
    n: u32,
    canon: *const u8,
    canon_len: u32,
    b1: f64,
    b2: f64,
    b3: f64,
    out: *mut u8,
) -> i32 {
    // SAFETY: regiones validadas por el llamante (ver documentación).
    let kd = core::slice::from_raw_parts(kd, 32);
    let art = core::slice::from_raw_parts(art, art_len as usize);
    let canon = core::slice::from_raw_parts(canon, canon_len as usize);
    let out = core::slice::from_raw_parts_mut(out, n as usize * 56 + 32);
    let n = n as usize;
    let mut leaves = Vec::with_capacity(n);
    let mut off = 0usize;
    for i in 0..n {
        let d = stroke_hmac(kd, art, version, i as u64 + 1);
        out[i * 32..i * 32 + 32].copy_from_slice(&d);
        let v = v_hat(&d, [b1, b2, b3]);
        for (k, x) in v.iter().enumerate() {
            let o = n * 32 + i * 24 + k * 8;
            out[o..o + 8].copy_from_slice(&x.to_le_bytes());
        }
        if off + 4 > canon.len() {
            return -1;
        }
        let l = u32::from_le_bytes([canon[off], canon[off + 1], canon[off + 2], canon[off + 3]])
            as usize;
        off += 4;
        if off + l > canon.len() {
            return -2;
        }
        leaves.push(leaf(&canon[off..off + l]));
        off += l;
    }
    out[n * 56..n * 56 + 32].copy_from_slice(&merkle(leaves));
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hmac_rfc4231_case2() {
        let mut m = HmacSha256::new_from_slice(b"Jefe").unwrap();
        m.update(b"what do ya want for nothing?");
        let out: [u8; 32] = m.finalize().into_bytes().into();
        assert_eq!(out[..4], [0x5b, 0xdc, 0xc1, 0x46]);
    }

    #[test]
    fn vhat_unit() {
        let d = stroke_hmac(&[7u8; 32], b"A", 1, 1);
        let v = v_hat(&d, [2.0, 4.0, 16.0]);
        assert!((v[0] * v[0] + v[1] * v[1] + v[2] * v[2] - 1.0).abs() < 1e-12);
    }

    #[test]
    fn merkle_odd_promotes() {
        let a = leaf(b"a");
        let b = leaf(b"b");
        let c = leaf(b"c");
        let ab = merkle(vec![a, b]);
        assert_eq!(merkle(vec![a, b, c]), merkle(vec![ab, c]));
    }
}
