//! OpencriptG · CEV — núcleo Rust compilado a WebAssembly.
//!
//! * Criptografía con las crates auditadas de RustCrypto (aes-gcm, hkdf, hmac, sha2): sirve como
//!   implementación **independiente** de la de Go para verificar cada registro de la bóveda.
//! * Matemáticas de CEV-Geometry, CEV-Spectrum y CEV-Statistics, con los mismos algoritmos que el
//!   motor Go (rotaciones de Jacobi, diferencias centrales, DFT con tabla de giros).
//!
//! ABI: memoria lineal compartida; `cev_alloc`/`cev_free` reservan bytes; las funciones devuelven
//! ≥ 0 si todo va bien o un código negativo.

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use hkdf::Hkdf;
use hmac::{Hmac, Mac};
use sha2::Sha256;
use std::f64::consts::PI;

type HmacSha256 = Hmac<Sha256>;

pub const ERR_NULL: i32 = -1;
pub const ERR_ARG: i32 = -2;
pub const ERR_AUTH: i32 = -3;

// ── Criptografía ──

pub fn hkdf_sha256(ikm: &[u8], salt: &[u8], info: &[u8], out: &mut [u8]) -> Result<(), i32> {
    Hkdf::<Sha256>::new(Some(salt), ikm)
        .expand(info, out)
        .map_err(|_| ERR_ARG)
}

/// B = HMAC_K(A‖N‖C‖T) ‖ HMAC_K(A‖N‖C‖T‖u32be(1)) ‖ … (`msg` = A‖N‖C‖T).
pub fn analysis_bytes(ka: &[u8], msg: &[u8], out: &mut [u8]) -> Result<(), i32> {
    let mut filled = 0usize;
    let mut k: u32 = 0;
    while filled < out.len() {
        let mut m = <HmacSha256 as Mac>::new_from_slice(ka).map_err(|_| ERR_ARG)?;
        m.update(msg);
        if k > 0 {
            m.update(&k.to_be_bytes());
        }
        let block = m.finalize().into_bytes();
        let take = (out.len() - filled).min(block.len());
        out[filled..filled + take].copy_from_slice(&block[..take]);
        filled += take;
        k += 1;
    }
    Ok(())
}

pub fn gcm_open(key: &[u8], nonce: &[u8], aad: &[u8], ct_tag: &[u8]) -> Result<Vec<u8>, i32> {
    if key.len() != 32 || nonce.len() != 12 || ct_tag.len() < 16 {
        return Err(ERR_ARG);
    }
    let c = Aes256Gcm::new_from_slice(key).map_err(|_| ERR_ARG)?;
    c.decrypt(Nonce::from_slice(nonce), Payload { msg: ct_tag, aad })
        .map_err(|_| ERR_AUTH)
}

// ── Matemáticas ──

pub fn eta(n: u8) -> f64 {
    16.0 * n as f64 / 255.0
}

type M3 = [[f64; 3]; 3];

fn jac(e: f64, u: f64, v: f64) -> M3 {
    [[2.0, 0.0, 0.0], [0.0, 4.0, 0.0], [e * v, e * u, 16.0]]
}
fn tr(a: &M3) -> M3 {
    let mut t = [[0.0; 3]; 3];
    for (i, row) in t.iter_mut().enumerate() {
        for (j, x) in row.iter_mut().enumerate() {
            *x = a[j][i];
        }
    }
    t
}
fn mul(a: &M3, b: &M3) -> M3 {
    let mut c = [[0.0; 3]; 3];
    for i in 0..3 {
        for j in 0..3 {
            for (k, bk) in b.iter().enumerate() {
                c[i][j] += a[i][k] * bk[j];
            }
        }
    }
    c
}
fn det(a: &M3) -> f64 {
    a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1])
        - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0])
        + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0])
}
fn inv(a: &M3) -> Option<M3> {
    let d = det(a);
    if d == 0.0 || d.is_nan() {
        return None;
    }
    let mut r = [[0.0; 3]; 3];
    for (i, row) in r.iter_mut().enumerate() {
        for (j, x) in row.iter_mut().enumerate() {
            let (i1, i2, j1, j2) = ((j + 1) % 3, (j + 2) % 3, (i + 1) % 3, (i + 2) % 3);
            *x = (a[i1][j1] * a[i2][j2] - a[i1][j2] * a[i2][j1]) / d;
        }
    }
    Some(r)
}

/// Autovalores ascendentes de una matriz simétrica 3×3 (rotaciones de Jacobi, igual que Go).
// La rotación por filas actualiza las filas p y q a la vez en cada columna k: el índice es necesario.
#[allow(clippy::needless_range_loop)]
pub fn sym_eig(mut a: M3) -> [f64; 3] {
    for _ in 0..60 {
        let off = a[0][1] * a[0][1] + a[0][2] * a[0][2] + a[1][2] * a[1][2];
        if off < 1e-30 * (a[0][0] * a[0][0] + a[1][1] * a[1][1] + a[2][2] * a[2][2] + 1e-300) {
            break;
        }
        for p in 0..2 {
            for q in p + 1..3 {
                if a[p][q] == 0.0 {
                    continue;
                }
                let theta = (a[q][q] - a[p][p]) / (2.0 * a[p][q]);
                let mut t = 1.0 / (theta.abs() + (theta * theta + 1.0).sqrt());
                if theta < 0.0 {
                    t = -t;
                }
                let c = 1.0 / (t * t + 1.0).sqrt();
                let s = t * c;
                for row in a.iter_mut() {
                    let (akp, akq) = (row[p], row[q]);
                    row[p] = c * akp - s * akq;
                    row[q] = s * akp + c * akq;
                }
                for k in 0..3 {
                    let (apk, aqk) = (a[p][k], a[q][k]);
                    a[p][k] = c * apk - s * aqk;
                    a[q][k] = s * apk + c * aqk;
                }
            }
        }
    }
    let mut ev = [a[0][0], a[1][1], a[2][2]];
    ev.sort_by(|x, y| x.partial_cmp(y).unwrap_or(std::cmp::Ordering::Equal));
    ev
}

fn field(name: u8, e: f64, q: [f64; 3]) -> f64 {
    let (x, y, z) = (2.0 * q[0], 4.0 * q[1], 16.0 * q[2] + e * q[0] * q[1]);
    match name {
        0 => x,
        1 => y,
        2 => z,
        _ => x * x + y * y + z * z,
    }
}

/// Δ_g f = (1/√det g) Σ_a ∂_a(√det g · Σ_b g^{ab} ∂_b f), diferencias centrales de paso h.
pub fn laplace_beltrami(name: u8, e: f64, q: [f64; 3], h: f64) -> f64 {
    let sqrt_det = |p: [f64; 3]| {
        let j = jac(e, p[0], p[1]);
        det(&mul(&tr(&j), &j)).sqrt()
    };
    let flux = |p: [f64; 3], a: usize| -> f64 {
        let j = jac(e, p[0], p[1]);
        let gi = match inv(&mul(&tr(&j), &j)) {
            Some(m) => m,
            None => return f64::NAN,
        };
        let mut s = 0.0;
        for (b, gab) in gi[a].iter().enumerate() {
            let (mut pp, mut pm) = (p, p);
            pp[b] += h;
            pm[b] -= h;
            s += gab * (field(name, e, pp) - field(name, e, pm)) / (2.0 * h);
        }
        sqrt_det(p) * s
    };
    let mut div = 0.0;
    for a in 0..3 {
        let (mut qp, mut qm) = (q, q);
        qp[a] += h;
        qm[a] -= h;
        div += (flux(qp, a) - flux(qm, a)) / (2.0 * h);
    }
    div / sqrt_det(q)
}

fn angle(a: [f64; 3], b: [f64; 3]) -> f64 {
    (a[0] * b[0] + a[1] * b[1] + a[2] * b[2])
        .clamp(-1.0, 1.0)
        .acos()
        * 180.0
        / PI
}

/// 39 valores: η, J(9), g(9), detJ, detG, eig(3), κ, ds², û(3), v̂(3), ∠(û,v̂), ∠(û,ŵ), ∠(v̂,ŵ), Δx, Δy, Δz, Δ|r|².
pub fn geometry(n: u8, q: [f64; 3], dq: [f64; 3]) -> [f64; 39] {
    let e = eta(n);
    let j = jac(e, q[0], q[1]);
    let g = mul(&tr(&j), &j);
    let ev = sym_eig(g);
    let mut ds2 = 0.0;
    for a in 0..3 {
        for b in 0..3 {
            ds2 += dq[a] * g[a][b] * dq[b];
        }
    }
    let ru = (4.0 + e * e * q[1] * q[1]).sqrt();
    let rv = (16.0 + e * e * q[0] * q[0]).sqrt();
    let u = [2.0 / ru, 0.0, e * q[1] / ru];
    let v = [0.0, 4.0 / rv, e * q[0] / rv];
    let w = [0.0, 0.0, 1.0];
    let mut o = [0.0; 39];
    o[0] = e;
    for i in 0..3 {
        for k in 0..3 {
            o[1 + 3 * i + k] = j[i][k];
            o[10 + 3 * i + k] = g[i][k];
        }
    }
    o[19] = det(&j);
    o[20] = det(&g);
    o[21..24].copy_from_slice(&ev);
    o[24] = (ev[2] / ev[0]).sqrt();
    o[25] = ds2;
    o[26..29].copy_from_slice(&u);
    o[29..32].copy_from_slice(&v);
    o[32] = angle(u, v);
    o[33] = angle(u, w);
    o[34] = angle(v, w);
    for f in 0..4u8 {
        o[35 + f as usize] = laplace_beltrami(f, e, q, 1e-3);
    }
    o
}

/// P_k = |Z_k|²/N con z_j = e^{2πi n_j/256}, Z_k = Σ z_j e^{−2πi jk/N}.
pub fn dft_power(b: &[u8], out: &mut [f64]) {
    let n = b.len();
    let cs: Vec<f64> = (0..n)
        .map(|m| (2.0 * PI * m as f64 / n as f64).cos())
        .collect();
    let sn: Vec<f64> = (0..n)
        .map(|m| (2.0 * PI * m as f64 / n as f64).sin())
        .collect();
    let zr: Vec<f64> = b
        .iter()
        .map(|&x| (2.0 * PI * x as f64 / 256.0).cos())
        .collect();
    let zi: Vec<f64> = b
        .iter()
        .map(|&x| (2.0 * PI * x as f64 / 256.0).sin())
        .collect();
    for (k, o) in out.iter_mut().enumerate().take(n) {
        let (mut re, mut im) = (0.0, 0.0);
        for j in 0..n {
            let m = (j * k) % n;
            re += zr[j] * cs[m] + zi[j] * sn[m];
            im += zi[j] * cs[m] - zr[j] * sn[m];
        }
        *o = (re * re + im * im) / n as f64;
    }
}

/// [H, H_max, media, χ², R(0..=L)].
pub fn stats(b: &[u8], max_lag: usize, out: &mut [f64]) {
    let n = b.len();
    let mut counts = [0usize; 256];
    let mut mean = 0.0;
    for &x in b {
        counts[x as usize] += 1;
        mean += x as f64;
    }
    mean /= n as f64;
    let (mut h, mut chi) = (0.0, 0.0);
    let e = n as f64 / 256.0;
    for &c in counts.iter() {
        if c > 0 {
            let p = c as f64 / n as f64;
            h -= p * p.log2();
        }
        chi += (c as f64 - e) * (c as f64 - e) / e;
    }
    out[0] = h;
    out[1] = (n as f64).min(256.0).log2();
    out[2] = mean;
    out[3] = chi;
    let lag = max_lag.min(n / 2);
    for l in 0..=lag {
        let mut s = 0.0;
        for j in 0..n - l {
            s += (b[j] as f64 - mean) * (b[j + l] as f64 - mean);
        }
        out[4 + l] = s / (n - l) as f64;
    }
}

// ── ABI WebAssembly ──

/// Reserva `len` bytes en la memoria lineal.
#[no_mangle]
pub extern "C" fn cev_alloc(len: usize) -> *mut u8 {
    let mut v: Vec<u8> = vec![0; len.max(1)];
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// # Safety
/// `p` debe venir de `cev_alloc(len)` y no haberse liberado.
#[no_mangle]
pub unsafe extern "C" fn cev_free(p: *mut u8, len: usize) {
    if !p.is_null() {
        // SAFETY: garantizado por el llamador (mismo puntero y longitud que cev_alloc).
        drop(unsafe { Vec::from_raw_parts(p, len.max(1), len.max(1)) });
    }
}

/// Construye un slice desde la ABI; nulo con longitud 0 se acepta como vacío.
///
/// # Safety
/// `p` debe apuntar a `len` bytes válidos o ser nulo con `len == 0`.
unsafe fn sl<'a>(p: *const u8, len: usize) -> Option<&'a [u8]> {
    if len == 0 {
        return Some(&[]);
    }
    if p.is_null() {
        return None;
    }
    // SAFETY: el llamador garantiza la validez del rango.
    Some(unsafe { std::slice::from_raw_parts(p, len) })
}

/// # Safety
/// Todos los punteros deben apuntar a rangos válidos de las longitudes indicadas.
#[no_mangle]
pub unsafe extern "C" fn cev_hkdf(
    ikm: *const u8,
    il: usize,
    salt: *const u8,
    sl_: usize,
    info: *const u8,
    nl: usize,
    out: *mut u8,
    ol: usize,
) -> i32 {
    // SAFETY: rangos válidos por contrato de la función.
    let (Some(i), Some(s), Some(n)) = (unsafe { sl(ikm, il) }, unsafe { sl(salt, sl_) }, unsafe {
        sl(info, nl)
    }) else {
        return ERR_NULL;
    };
    if out.is_null() || ol == 0 || ol > 255 * 32 {
        return ERR_ARG;
    }
    // SAFETY: `out` apunta a `ol` bytes escribibles.
    let o = unsafe { std::slice::from_raw_parts_mut(out, ol) };
    match hkdf_sha256(i, s, n, o) {
        Ok(()) => 0,
        Err(e) => e,
    }
}

/// # Safety
/// `ka` → 32 bytes; `msg` → `ml` bytes; `out` → `n` bytes escribibles.
#[no_mangle]
pub unsafe extern "C" fn cev_analysis_bytes(
    ka: *const u8,
    msg: *const u8,
    ml: usize,
    out: *mut u8,
    n: usize,
) -> i32 {
    // SAFETY: rangos válidos por contrato.
    let (Some(k), Some(m)) = (unsafe { sl(ka, 32) }, unsafe { sl(msg, ml) }) else {
        return ERR_NULL;
    };
    if out.is_null() {
        return ERR_NULL;
    }
    // SAFETY: `out` apunta a `n` bytes escribibles.
    match analysis_bytes(k, m, unsafe { std::slice::from_raw_parts_mut(out, n) }) {
        Ok(()) => 0,
        Err(e) => e,
    }
}

/// Devuelve la longitud del texto plano (escrito en `out`) o ERR_AUTH si la etiqueta no es válida.
///
/// # Safety
/// `key` → 32 bytes, `nonce` → 12, `aad` → `al`, `ct` → `cl` (texto cifrado ‖ etiqueta), `out` → `cl` bytes.
#[no_mangle]
pub unsafe extern "C" fn cev_gcm_open(
    key: *const u8,
    nonce: *const u8,
    aad: *const u8,
    al: usize,
    ct: *const u8,
    cl: usize,
    out: *mut u8,
) -> i32 {
    // SAFETY: rangos válidos por contrato.
    let (Some(k), Some(n), Some(a), Some(c)) = (
        unsafe { sl(key, 32) },
        unsafe { sl(nonce, 12) },
        unsafe { sl(aad, al) },
        unsafe { sl(ct, cl) },
    ) else {
        return ERR_NULL;
    };
    match gcm_open(k, n, a, c) {
        Ok(pt) => {
            if !out.is_null() && !pt.is_empty() {
                // SAFETY: `out` tiene al menos `cl` ≥ pt.len() bytes.
                unsafe { std::ptr::copy_nonoverlapping(pt.as_ptr(), out, pt.len()) };
            }
            pt.len() as i32
        }
        Err(e) => e,
    }
}

/// # Safety
/// `out` debe apuntar a 39 f64 escribibles.
#[no_mangle]
pub unsafe extern "C" fn cev_geometry(
    n: u32,
    u: f64,
    v: f64,
    w: f64,
    du: f64,
    dv: f64,
    dw: f64,
    out: *mut f64,
) -> i32 {
    if out.is_null() || n > 255 {
        return ERR_ARG;
    }
    let g = geometry(n as u8, [u, v, w], [du, dv, dw]);
    // SAFETY: `out` apunta a 39 f64 escribibles.
    unsafe { std::ptr::copy_nonoverlapping(g.as_ptr(), out, 39) };
    0
}

/// # Safety
/// `b` → `n` bytes; `out` → `n` f64 escribibles.
#[no_mangle]
pub unsafe extern "C" fn cev_spectrum(b: *const u8, n: usize, out: *mut f64) -> i32 {
    // SAFETY: rango válido por contrato.
    let Some(bytes) = (unsafe { sl(b, n) }) else {
        return ERR_NULL;
    };
    if out.is_null() || n == 0 || n > 8192 {
        return ERR_ARG;
    }
    // SAFETY: `out` apunta a `n` f64.
    dft_power(bytes, unsafe { std::slice::from_raw_parts_mut(out, n) });
    0
}

/// # Safety
/// `b` → `n` bytes; `out` → `5 + max_lag` f64 escribibles.
#[no_mangle]
pub unsafe extern "C" fn cev_stats(b: *const u8, n: usize, max_lag: usize, out: *mut f64) -> i32 {
    // SAFETY: rango válido por contrato.
    let Some(bytes) = (unsafe { sl(b, n) }) else {
        return ERR_NULL;
    };
    if out.is_null() || n < 2 || max_lag > 4096 {
        return ERR_ARG;
    }
    // SAFETY: `out` apunta a 5 + max_lag f64.
    stats(bytes, max_lag, unsafe {
        std::slice::from_raw_parts_mut(out, 5 + max_lag)
    });
    0
}

#[no_mangle]
pub extern "C" fn cev_version() -> u32 {
    10_000
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hx(s: &str) -> Vec<u8> {
        (0..s.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap_or(0))
            .collect()
    }

    #[test]
    fn hkdf_rfc5869_caso1() {
        let mut okm = [0u8; 42];
        hkdf_sha256(
            &[0x0b; 22],
            &hx("000102030405060708090a0b0c"),
            &hx("f0f1f2f3f4f5f6f7f8f9"),
            &mut okm,
        )
        .expect("hkdf");
        assert_eq!(okm.to_vec(), hx("3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865"));
    }

    #[test]
    fn gcm_vectores_nist_tc13_tc14() {
        assert_eq!(
            gcm_open(
                &[0; 32],
                &[0; 12],
                &[],
                &hx("530f8afbc74536b9a963b4f1c4cb738b")
            )
            .expect("tc13"),
            Vec::<u8>::new()
        );
        let ct = hx("cea7403d4d606b6e074ec5d3baf39d18d0d1c8a799996bf0265b98b5d48ab919");
        assert_eq!(
            gcm_open(&[0; 32], &[0; 12], &[], &ct).expect("tc14"),
            vec![0u8; 16]
        );
        let mut bad = ct.clone();
        bad[3] ^= 1;
        assert_eq!(gcm_open(&[0; 32], &[0; 12], &[], &bad), Err(ERR_AUTH));
        assert_eq!(gcm_open(&[0; 32], &[0; 12], b"aad", &ct), Err(ERR_AUTH));
    }

    #[test]
    fn analysis_bytes_primer_bloque_es_hmac() {
        let mut out = [0u8; 70];
        analysis_bytes(&[7; 32], b"A|N|C|T", &mut out).expect("b");
        let mut m = <HmacSha256 as Mac>::new_from_slice(&[7; 32]).expect("k");
        m.update(b"A|N|C|T");
        assert_eq!(&out[..32], m.finalize().into_bytes().as_slice());
    }

    #[test]
    fn geometria_identidades() {
        for n in [0u8, 77, 255] {
            let g = geometry(n, [0.3, -2.0, 5.0], [0.01, -0.02, 0.005]);
            assert!((g[19] - 128.0).abs() < 1e-12);
            assert!((g[21] * g[22] * g[23] - 16384.0).abs() / 16384.0 < 1e-9);
            for (k, want) in [(35, 0.0), (36, 0.0), (37, 0.0), (38, 6.0)] {
                assert!((g[k] - want).abs() < 1e-5, "Δ {k}: {}", g[k]);
            }
        }
        assert!((geometry(0, [1.0, 1.0, 1.0], [0.0; 3])[24] - 8.0).abs() < 1e-9);
    }

    #[test]
    fn parseval_y_estadistica() {
        let b: Vec<u8> = (0..128u32)
            .map(|i| (i.wrapping_mul(2_654_435_761) >> 24) as u8)
            .collect();
        let mut p = vec![0.0; 128];
        dft_power(&b, &mut p);
        assert!((p.iter().sum::<f64>() - 128.0).abs() < 1e-8);
        let mut o = [0.0; 9];
        stats(&[0, 255, 0, 255, 0, 255, 0, 255], 4, &mut o);
        assert!((o[0] - 1.0).abs() < 1e-12 && o[5] < 0.0 && o[6] > 0.0);
    }
}
