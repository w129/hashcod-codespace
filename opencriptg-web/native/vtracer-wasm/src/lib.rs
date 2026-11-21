//! VTracer (visioncortex, MIT) expuesto como WebAssembly para CipherLine.
//! `vt_trace` recibe una imagen RGBA y devuelve el SVG trazado (modo binario, curvas spline).

use visioncortex::{Color, ColorImage, PathSimplifyMode};
use vtracer::{convert, ColorMode, Config, Hierarchical};

static mut OUT: Vec<u8> = Vec::new();

#[no_mangle]
pub extern "C" fn vt_alloc(n: u32) -> *mut u8 {
    let mut v = vec![0u8; n as usize];
    let p = v.as_mut_ptr();
    core::mem::forget(v);
    p
}

/// # Safety
/// `p` debe venir de `vt_alloc(n)`.
#[no_mangle]
pub unsafe extern "C" fn vt_free(p: *mut u8, n: u32) {
    // SAFETY: (p, n) proviene de vt_alloc.
    drop(Vec::from_raw_parts(p, n as usize, n as usize));
}

/// Traza la imagen RGBA (w × h). Devuelve la longitud del SVG; el texto se lee con `vt_out_ptr`.
///
/// # Safety
/// `rgba` debe apuntar a `w·h·4` bytes válidos.
#[no_mangle]
pub unsafe extern "C" fn vt_trace(
    rgba: *const u8,
    w: u32,
    h: u32,
    speckle: u32,
    corner: u32,
    length: f64,
    splice: u32,
) -> u32 {
    // SAFETY: región validada por el llamante.
    let data = core::slice::from_raw_parts(rgba, (w * h * 4) as usize);
    let mut img = ColorImage::new_w_h(w as usize, h as usize);
    for y in 0..h as usize {
        for x in 0..w as usize {
            let i = (y * w as usize + x) * 4;
            img.set_pixel(
                x,
                y,
                &Color::new_rgba(data[i], data[i + 1], data[i + 2], data[i + 3]),
            );
        }
    }
    let cfg = Config {
        color_mode: ColorMode::Binary,
        hierarchical: Hierarchical::Stacked,
        mode: PathSimplifyMode::Spline,
        filter_speckle: speckle as usize,
        corner_threshold: corner as i32,
        length_threshold: length,
        splice_threshold: splice as i32,
        max_iterations: 10,
        path_precision: Some(2),
        ..Default::default()
    };
    let svg = match convert(img, cfg) {
        Ok(s) => s.to_string(),
        Err(_) => String::new(),
    };
    // SAFETY: un solo hilo en WebAssembly; OUT solo se usa aquí y en vt_out_ptr.
    let out = &mut *core::ptr::addr_of_mut!(OUT);
    *out = svg.into_bytes();
    out.len() as u32
}

#[no_mangle]
pub extern "C" fn vt_out_ptr() -> *const u8 {
    // SAFETY: lectura del búfer de salida escrito por vt_trace (un solo hilo).
    unsafe { (*core::ptr::addr_of!(OUT)).as_ptr() }
}
