use image::{codecs::png::PngEncoder, ExtendedColorType, ImageDecoder, ImageEncoder, ImageFormat, ImageReader, Limits};
use kornia_image::{Image, ImageSize};
use kornia_imgproc::{interpolation::InterpolationMode, resize::resize_fast_u8};
use std::io::{self, Cursor, Read, Write};
use std::process::ExitCode;

const MAX_INPUT: usize = 8 * 1024 * 1024;
const MAX_OUTPUT: usize = 2 * 1024 * 1024;
const MAX_AXIS: u32 = 8192;
const MAX_PIXELS: u64 = 16_000_000;
const MAX_ALLOC: u64 = 128 * 1024 * 1024;
const EDGE: u32 = 768;
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

fn read_input(reader: impl Read) -> Result<Vec<u8>> {
    let mut bytes = Vec::new();
    reader.take((MAX_INPUT + 1) as u64).read_to_end(&mut bytes)?;
    if bytes.is_empty() || bytes.len() > MAX_INPUT { return Err("invalid input size".into()); }
    Ok(bytes)
}

fn target_size(width: u32, height: u32) -> Result<(u32, u32)> {
    if width == 0 || height == 0 || width > MAX_AXIS || height > MAX_AXIS
        || u64::from(width) * u64::from(height) > MAX_PIXELS {
        return Err("invalid image dimensions".into());
    }
    let longest = width.max(height);
    if longest <= EDGE { return Ok((width, height)); }
    Ok(((width * EDGE / longest).max(1), (height * EDGE / longest).max(1)))
}

// Stop encoding as soon as the output exceeds its budget; never emit partial PNGs.
struct BoundedOutput(Vec<u8>);
impl Write for BoundedOutput {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        if bytes.len() > MAX_OUTPUT - self.0.len() {
            return Err(io::Error::other("thumbnail exceeds output limit"));
        }
        self.0.extend_from_slice(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> io::Result<()> { Ok(()) }
}

fn thumbnail(bytes: &[u8]) -> Result<Vec<u8>> {
    if bytes.is_empty() || bytes.len() > MAX_INPUT { return Err("invalid input size".into()); }
    let format = image::guess_format(bytes)?;
    if !matches!(format, ImageFormat::Png | ImageFormat::Jpeg) { return Err("unsupported image".into()); }
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_AXIS);
    limits.max_image_height = Some(MAX_AXIS);
    limits.max_alloc = Some(MAX_ALLOC);
    let mut reader = ImageReader::with_format(Cursor::new(bytes), format);
    reader.limits(limits);
    let decoder = reader.into_decoder()?;
    let (width, height) = decoder.dimensions();
    let (out_width, out_height) = target_size(width, height)?;
    if decoder.total_bytes() > MAX_ALLOC { return Err("image exceeds allocation limit".into()); }
    // The dimensions and decoder budget are checked before allocating decoded pixels.
    let rgba = image::DynamicImage::from_decoder(decoder)?.into_rgba8();
    let source = Image::<u8, 4>::new(ImageSize { width: width as usize, height: height as usize }, rgba.into_raw())?;
    let mut resized = Image::<u8, 4>::from_size_val(ImageSize { width: out_width as usize, height: out_height as usize }, 0)?;
    let interpolation = if width == 1 || height == 1 { InterpolationMode::Nearest } else { InterpolationMode::Bilinear };
    resize_fast_u8(&source, &mut resized, interpolation)?;
    let mut output = BoundedOutput(Vec::new());
    PngEncoder::new(&mut output).write_image(resized.as_slice(), out_width, out_height, ExtendedColorType::Rgba8)?;
    Ok(output.0)
}

fn run() -> Result<()> {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.len() != 1 || args[0] != "768" { return Err("invalid argument".into()); }
    let input = read_input(io::stdin().lock())?;
    let output = thumbnail(&input)?;
    io::stdout().lock().write_all(&output)?;
    Ok(())
}

fn main() -> ExitCode {
    std::panic::set_hook(Box::new(|_| eprintln!("Thumbnail processing failed.")));
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(_) => { eprintln!("Thumbnail processing failed."); ExitCode::FAILURE }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{DynamicImage, RgbImage, Rgba, RgbaImage};

    fn png(width: u32, height: u32, color: [u8; 4]) -> Vec<u8> {
        let mut output = Cursor::new(Vec::new());
        DynamicImage::ImageRgba8(RgbaImage::from_pixel(width, height, Rgba(color)))
            .write_to(&mut output, ImageFormat::Png).unwrap();
        output.into_inner()
    }

    #[test]
    fn png_resizes_aspect_ratio_and_preserves_alpha() {
        let original = png(1600, 800, [10, 20, 30, 128]);
        let output = thumbnail(&original).unwrap();
        let decoded = image::load_from_memory(&output).unwrap().into_rgba8();
        assert_eq!(decoded.dimensions(), (768, 384));
        assert_eq!(decoded.get_pixel(100, 100).0, [10, 20, 30, 128]);
        assert!(output.len() < original.len());
    }

    #[test]
    fn jpeg_decodes_and_outputs_png() {
        let mut jpeg = Cursor::new(Vec::new());
        DynamicImage::ImageRgb8(RgbImage::from_pixel(800, 1600, image::Rgb([20, 50, 90])))
            .write_to(&mut jpeg, ImageFormat::Jpeg).unwrap();
        let output = thumbnail(jpeg.get_ref()).unwrap();
        assert_eq!(image::guess_format(&output).unwrap(), ImageFormat::Png);
        let image = image::load_from_memory(&output).unwrap();
        assert_eq!((image.width(), image.height()), (384, 768));
    }

    #[test]
    fn small_and_single_axis_images_work_without_upscaling() {
        for (width, height) in [(8, 4), (1, 1), (1, 1600), (1600, 1)] {
            let output = thumbnail(&png(width, height, [0, 0, 0, 0])).unwrap();
            let decoded = image::load_from_memory(&output).unwrap();
            assert_eq!((decoded.width(), decoded.height()), target_size(width, height).unwrap());
        }
    }

    #[test]
    fn malformed_unsupported_and_oversize_inputs_are_rejected() {
        for bytes in [&b""[..], &b"not an image"[..], &b"GIF89a"[..], &b"<svg/>"[..]] {
            assert!(thumbnail(bytes).is_err());
        }
        let mut truncated = png(20, 20, [0, 0, 0, 255]);
        truncated.truncate(40);
        assert!(thumbnail(&truncated).is_err());
        assert!(thumbnail(&vec![0; MAX_INPUT + 1]).is_err());
        assert!(read_input(Cursor::new(vec![0; MAX_INPUT + 1])).is_err());
        assert!(read_input(Cursor::new(Vec::<u8>::new())).is_err());
        assert_eq!(read_input(Cursor::new(vec![1; MAX_INPUT])).unwrap().len(), MAX_INPUT);
    }

    #[test]
    fn dimensions_and_pixel_bombs_are_rejected_before_decode() {
        for (width, height) in [(0, 10), (10, 0), (8193, 1), (1, 8193), (8192, 8192)] {
            assert!(target_size(width, height).is_err());
        }
        // A valid header for a 5000x5000 compressed image must fail its pixel budget.
        let bomb = png(5000, 5000, [0, 0, 0, 255]);
        assert!(bomb.len() < MAX_INPUT);
        assert!(thumbnail(&bomb).is_err());
    }

    #[test]
    fn encoder_output_is_bounded() {
        let mut output = BoundedOutput(vec![0; MAX_OUTPUT - 1]);
        assert!(output.write_all(&[1, 2]).is_err());
        assert_eq!(output.0.len(), MAX_OUTPUT - 1);
    }
}
