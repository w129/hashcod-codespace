//! OpencriptG · DVC — motor Rust (compilado a WebAssembly para ejecutarse en la ventana de la app).
//!
//! Para cada valor `n_i` y parámetros de base `a`, `b` (modelo canónico: a = 2, b = 4):
//!
//! ```text
//! û(n) = (a, 0, n) / √(a² + n²)      v̂(n) = (0, b, n) / √(b² + n²)      ŵ = (0, 0, 1)
//! ```
//!
//! La salida por vector son 4 componentes no triviales: `[u_x, u_z, v_y, v_z]`.
//! Solo se usan operaciones IEEE-754 correctamente redondeadas (×, +, ÷, √) sin FMA, de modo que
//! el resultado es bit a bit idéntico al de los motores en C, Go, Python y TypeScript.

/// Número máximo de valores por llamada (4096 bytes en nibbles = 8192; margen ×2).
pub const MAX_VALUES: usize = 16_384;

/// Errores de la ABI exportada (códigos negativos para la frontera WebAssembly).
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum DvcError {
    NullPointer = -1,
    TooMany = -2,
    BadBasis = -3,
    BadValue = -4,
}

/// Componentes `[u_x, u_z, v_y, v_z]` en doble precisión.
pub fn basis(n: f64, a: f64, b: f64) -> [f64; 4] {
    let ra = (a * a + n * n).sqrt();
    let rb = (b * b + n * n).sqrt();
    [a / ra, n / ra, b / rb, n / rb]
}

/// Variante en precisión simple (f32): sirve al analizador de consistencia para demostrar
/// cómo se detecta un motor con menor precisión.
pub fn basis_f32(n: f64, a: f64, b: f64) -> [f64; 4] {
    let (n, a, b) = (n as f32, a as f32, b as f32);
    let ra = (a * a + n * n).sqrt();
    let rb = (b * b + n * n).sqrt();
    [
        (a / ra) as f64,
        (n / ra) as f64,
        (b / rb) as f64,
        (n / rb) as f64,
    ]
}

/// Calcula todos los vectores. `out` debe tener `4 * values.len()` elementos.
pub fn compute_into(
    values: &[f64],
    a: f64,
    b: f64,
    single: bool,
    out: &mut [f64],
) -> Result<(), DvcError> {
    if values.len() > MAX_VALUES {
        return Err(DvcError::TooMany);
    }
    if !(a.is_finite() && b.is_finite() && a > 0.0 && b > 0.0) {
        return Err(DvcError::BadBasis);
    }
    if out.len() < values.len() * 4 {
        return Err(DvcError::TooMany);
    }
    for (i, &n) in values.iter().enumerate() {
        if !(n.is_finite() && n >= 0.0) {
            return Err(DvcError::BadValue);
        }
        let c = if single {
            basis_f32(n, a, b)
        } else {
            basis(n, a, b)
        };
        out[i * 4..i * 4 + 4].copy_from_slice(&c);
    }
    Ok(())
}

/// Reserva un búfer de `len` f64 en la memoria lineal de WebAssembly.
#[no_mangle]
pub extern "C" fn dvc_alloc(len: usize) -> *mut f64 {
    let mut v: Vec<f64> = vec![0.0; len];
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// Libera un búfer devuelto por [`dvc_alloc`].
///
/// # Safety
/// `p` debe provenir de `dvc_alloc(len)` con el mismo `len` y no haberse liberado antes.
#[no_mangle]
pub unsafe extern "C" fn dvc_free(p: *mut f64, len: usize) {
    if !p.is_null() {
        // SAFETY: el llamador garantiza que (p, len) proviene de dvc_alloc y no se ha liberado.
        drop(unsafe { Vec::from_raw_parts(p, len, len) });
    }
}

/// ABI de WebAssembly. Devuelve 0 si todo va bien o un código de [`DvcError`].
///
/// # Safety
/// `input` debe apuntar a `n` f64 válidos y `out` a `4 * n` f64 escribibles.
#[no_mangle]
pub unsafe extern "C" fn dvc_compute(
    input: *const f64,
    n: usize,
    a: f64,
    b: f64,
    single: u32,
    out: *mut f64,
) -> i32 {
    if input.is_null() || out.is_null() {
        return DvcError::NullPointer as i32;
    }
    if n > MAX_VALUES {
        return DvcError::TooMany as i32;
    }
    // SAFETY: el llamador garantiza la validez de ambos rangos; n ≤ MAX_VALUES ya comprobado.
    let (values, dst) = unsafe {
        (
            std::slice::from_raw_parts(input, n),
            std::slice::from_raw_parts_mut(out, n * 4),
        )
    };
    match compute_into(values, a, b, single != 0, dst) {
        Ok(()) => 0,
        Err(e) => e as i32,
    }
}

/// Versión del motor (major·10000 + minor·100 + patch).
#[no_mangle]
pub extern "C" fn dvc_version() -> u32 {
    10_000
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn modelo_canonico_es_unitario() {
        for n in [0.0, 1.0, 4.0, 137.0, 255.0, 65_535.0] {
            let [ux, uz, vy, vz] = basis(n, 2.0, 4.0);
            assert!(((ux * ux + uz * uz).sqrt() - 1.0).abs() < 1e-15);
            assert!(((vy * vy + vz * vz).sqrt() - 1.0).abs() < 1e-15);
        }
    }

    #[test]
    fn valores_de_referencia() {
        // û(0) = (1, 0, 0), v̂(0) = (0, 1, 0); û(2) = (1/√2, 0, 1/√2)
        assert_eq!(basis(0.0, 2.0, 4.0), [1.0, 0.0, 1.0, 0.0]);
        let r = basis(2.0, 2.0, 4.0);
        assert_eq!(r[0], 2.0 / 8.0_f64.sqrt());
        assert_eq!(r[1], r[0]);
        // n = 4 con b = 4 → v̂ = (0, 1/√2, 1/√2)
        let r = basis(4.0, 2.0, 4.0);
        assert_eq!(r[2], r[3]);
    }

    #[test]
    fn recuperacion_de_n() {
        for n in 0..=255 {
            let [ux, uz, _, _] = basis(n as f64, 2.0, 4.0);
            assert!((2.0 * uz / ux - n as f64).abs() < 1e-9);
        }
    }

    #[test]
    fn errores_validados() {
        let mut out = [0.0; 4];
        assert_eq!(
            compute_into(&[1.0], 0.0, 4.0, false, &mut out),
            Err(DvcError::BadBasis)
        );
        assert_eq!(
            compute_into(&[-1.0], 2.0, 4.0, false, &mut out),
            Err(DvcError::BadValue)
        );
        assert_eq!(
            compute_into(&[f64::NAN], 2.0, 4.0, false, &mut out),
            Err(DvcError::BadValue)
        );
        assert_eq!(
            compute_into(&[1.0, 2.0], 2.0, 4.0, false, &mut out),
            Err(DvcError::TooMany)
        );
    }

    #[test]
    fn f32_difiere_y_es_detectable() {
        let d = basis(137.0, 2.0, 4.0);
        let s = basis_f32(137.0, 2.0, 4.0);
        let err = d
            .iter()
            .zip(s.iter())
            .map(|(x, y)| (x - y).abs())
            .fold(0.0, f64::max);
        assert!(err > 0.0 && err < 1e-6);
    }

    #[test]
    fn abi_ida_y_vuelta() {
        let input = [0.0, 255.0, 17.0];
        let mut out = [0.0; 12];
        // SAFETY: búferes válidos y del tamaño exacto requerido.
        let rc = unsafe { dvc_compute(input.as_ptr(), 3, 2.0, 4.0, 0, out.as_mut_ptr()) };
        assert_eq!(rc, 0);
        assert_eq!(&out[4..8], &basis(255.0, 2.0, 4.0));
        // SAFETY: puntero nulo intencionado; la función debe rechazarlo sin desreferenciar.
        assert_eq!(
            unsafe { dvc_compute(std::ptr::null(), 1, 2.0, 4.0, 0, out.as_mut_ptr()) },
            -1
        );
    }
}
