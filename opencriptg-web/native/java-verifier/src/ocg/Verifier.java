package ocg;

import com.google.zxing.BinaryBitmap;
import com.google.zxing.DecodeHintType;
import com.google.zxing.LuminanceSource;
import com.google.zxing.NotFoundException;
import com.google.zxing.Result;
import com.google.zxing.RGBLuminanceSource;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.EnumMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/**
 * OpencriptG · verificador independiente en Java (JDK 21 + ZXing 3.5.3, Apache-2.0).
 * Protocolo por stdin, una orden por ejecución:
 *   qr      → línea 2: PNG en Base64. Decodifica el QR con ZXing y devuelve el texto.
 *   scan    → línea 2: imagen (PNG/JPEG) en Base64. Lee todos los QR y Code 128 que contenga.
 *   batch   → línea 2: alfabeto en Base64; líneas siguientes: cuerpos en Base64. Devuelve χ² y duplicados.
 *   selftest
 * Salida: un objeto JSON en una línea.
 */
public final class Verifier {
    private Verifier() {}

    public static void main(String[] args) throws Exception {
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        String cmd = in.readLine();
        if (cmd == null) cmd = "";
        cmd = cmd.trim();
        String out;
        try {
            switch (cmd) {
                case "qr": out = qr(in.readLine()); break;
                case "batch": out = batch(in); break;
                case "scan": out = scan(in.readLine()); break;
                case "selftest": out = "{\"ok\":true,\"java\":" + str(System.getProperty("java.version")) + ",\"zxing\":\"3.5.3\"}"; break;
                default: out = "{\"error\":" + str("orden desconocida: " + cmd) + "}";
            }
        } catch (Exception e) {
            out = "{\"error\":" + str(e.getClass().getSimpleName() + ": " + e.getMessage()) + "}";
        }
        System.out.println(out);
    }

    static String qr(String b64) throws Exception {
        BufferedImage img = ImageIO.read(new ByteArrayInputStream(Base64.getDecoder().decode(b64.trim())));
        if (img == null) return "{\"error\":\"PNG no válido\"}";
        int w = img.getWidth(), h = img.getHeight();
        int[] px = img.getRGB(0, 0, w, h, null, 0, w);
        LuminanceSource src = new RGBLuminanceSource(w, h, px);
        Map<DecodeHintType, Object> hints = new EnumMap<>(DecodeHintType.class);
        hints.put(DecodeHintType.TRY_HARDER, Boolean.TRUE);
        hints.put(DecodeHintType.CHARACTER_SET, "UTF-8");
        Result r;
        boolean inverted = false;
        try {
            r = new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(src)), hints);
        } catch (NotFoundException e) { // tema oscuro: módulos claros sobre fondo oscuro
            r = new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(src.invert())), hints);
            inverted = true;
        }
        Object ecl = r.getResultMetadata() == null ? null : r.getResultMetadata().get(com.google.zxing.ResultMetadataType.ERROR_CORRECTION_LEVEL);
        return "{\"text\":" + str(r.getText()) + ",\"ecl\":" + str(ecl == null ? "" : ecl.toString()) + ",\"inverted\":" + inverted + "}";
    }

    static String scan(String b64) throws Exception {
        BufferedImage img = ImageIO.read(new ByteArrayInputStream(Base64.getDecoder().decode(b64.trim())));
        if (img == null) return "{\"error\":\"imagen no válida\"}";
        int w = img.getWidth(), h = img.getHeight();
        LuminanceSource src = new RGBLuminanceSource(w, h, img.getRGB(0, 0, w, h, null, 0, w));
        Map<DecodeHintType, Object> hints = new EnumMap<>(DecodeHintType.class);
        hints.put(DecodeHintType.TRY_HARDER, Boolean.TRUE);
        hints.put(DecodeHintType.CHARACTER_SET, "UTF-8");
        hints.put(DecodeHintType.POSSIBLE_FORMATS, java.util.Arrays.asList(com.google.zxing.BarcodeFormat.QR_CODE, com.google.zxing.BarcodeFormat.CODE_128));
        StringBuilder sb = new StringBuilder("{\"found\":[");
        Set<String> seen = new HashSet<>();
        Result[] rs;
        try {
            rs = new com.google.zxing.multi.GenericMultipleBarcodeReader(new com.google.zxing.MultiFormatReader()).decodeMultiple(new BinaryBitmap(new HybridBinarizer(src)), hints);
        } catch (NotFoundException e) {
            rs = new Result[0];
        }
        // pasada dedicada a QR: el lector múltiple genérico a veces lo pierde cuando hay barras en la misma imagen
        java.util.List<Result> all = new java.util.ArrayList<>(java.util.Arrays.asList(rs));
        Map<DecodeHintType, Object> qh = new EnumMap<>(DecodeHintType.class);
        qh.put(DecodeHintType.TRY_HARDER, Boolean.TRUE);
        qh.put(DecodeHintType.CHARACTER_SET, "UTF-8");
        for (com.google.zxing.Binarizer bz : new com.google.zxing.Binarizer[]{new HybridBinarizer(src), new com.google.zxing.common.GlobalHistogramBinarizer(src)}) {
            try {
                all.addAll(java.util.Arrays.asList(new com.google.zxing.multi.qrcode.QRCodeMultiReader().decodeMultiple(new BinaryBitmap(bz), qh)));
                break;
            } catch (NotFoundException e) { /* siguiente binarizador */ }
        }
        boolean first = true;
        for (Result r : all) {
            String key = r.getBarcodeFormat() + "|" + r.getText();
            if (!seen.add(key)) continue;
            if (!first) sb.append(',');
            first = false;
            sb.append("{\"format\":").append(str(r.getBarcodeFormat() == com.google.zxing.BarcodeFormat.QR_CODE ? "QR" : "Code 128")).append(",\"text\":").append(str(r.getText())).append('}');
        }
        return sb.append("]}").toString();
    }

    static String batch(BufferedReader in) throws Exception {
        String alpha = new String(Base64.getDecoder().decode(in.readLine().trim()), StandardCharsets.UTF_8);
        int[] cps = alpha.codePoints().toArray();
        Map<Integer, Integer> idx = new java.util.HashMap<>();
        for (int i = 0; i < cps.length; i++) idx.put(cps[i], i);
        long[] counts = new long[cps.length];
        long total = 0, outside = 0;
        int n = 0, dupes = 0;
        Set<String> seen = new HashSet<>();
        String line;
        while ((line = in.readLine()) != null) {
            if (line.isEmpty()) continue;
            String body = new String(Base64.getDecoder().decode(line), StandardCharsets.UTF_8);
            n++;
            if (!seen.add(body)) dupes++;
            for (int cp : body.codePoints().toArray()) {
                Integer k = idx.get(cp);
                if (k == null) { outside++; continue; }
                counts[k]++;
                total++;
            }
        }
        double chi2 = 0;
        if (cps.length > 0 && total > 0) {
            double e = (double) total / cps.length;
            for (long c : counts) chi2 += (c - e) * (c - e) / e;
        }
        return "{\"n\":" + n + ",\"dupes\":" + dupes + ",\"chi2\":" + chi2 + ",\"total\":" + total + ",\"outside\":" + outside + "}";
    }

    static String str(String s) {
        if (s == null) return "null";
        StringBuilder b = new StringBuilder("\"");
        for (char c : s.toCharArray()) {
            switch (c) {
                case '"': b.append("\\\""); break;
                case '\\': b.append("\\\\"); break;
                case '\n': b.append("\\n"); break;
                case '\r': b.append("\\r"); break;
                case '\t': b.append("\\t"); break;
                default:
                    if (c < 0x20 || c > 0x7e) b.append(String.format("\\u%04x", (int) c)); else b.append(c);
            }
        }
        return b.append('"').toString();
    }
}
