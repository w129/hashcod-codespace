// Auditor de Notas (docs/NOTES.md): verifica por su cuenta, sin confiar en el motor en Go, la cadena de hashes de la tabla
// versionada de una cuenta. Lee por stdin lo que arma Table.AuditInput (notes-engine/table.go):
//   M <id> <padre|-> <hashPadre|-> <seq> <ms> <nota> <hashInstantánea|-> <hashesDeltas,|-> <hash>   (de HEAD hacia atrás)
//   O <snap|delta> <id> <hashEsperado> <bytes en base64>
//   X <snap|delta> <id> <hashEsperado>                                                             (objeto que falta)
// y escribe un JSON: {"ok":…, "manifests":N, "objects":N, "anchor":"…", "errors":[…]}.
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;

public final class NotesAudit {
    record Manifest(String id, String parent, String parentHash, long seq, long at, String note, String snapHash, String deltas, String hash) {}

    static String sha256(byte[] b) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(b));
    }

    static String dash(String s) { return "-".equals(s) ? "" : s; }

    static String json(String s) {
        StringBuilder o = new StringBuilder("\"");
        for (char c : s.toCharArray()) {
            switch (c) {
                case '"' -> o.append("\\\"");
                case '\\' -> o.append("\\\\");
                case '\n' -> o.append("\\n");
                default -> { if (c < 0x20) o.append(String.format("\\u%04x", (int) c)); else o.append(c); }
            }
        }
        return o.append('"').toString();
    }

    public static void main(String[] args) throws Exception {
        List<Manifest> chain = new ArrayList<>();
        List<String> errors = new ArrayList<>();
        int objects = 0;
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8), 1 << 16);
        String line;
        int n = 0;
        while ((line = in.readLine()) != null) {
            n++;
            if (line.isEmpty()) continue;
            String[] f = line.split(" ", -1);
            try {
                switch (f[0]) {
                    case "M" -> {
                        if (f.length != 10) throw new IllegalArgumentException("manifiesto con " + f.length + " campos");
                        chain.add(new Manifest(f[1], dash(f[2]), dash(f[3]), Long.parseLong(f[4]), Long.parseLong(f[5]), f[6], dash(f[7]), dash(f[8]), f[9]));
                    }
                    case "O" -> {
                        objects++;
                        String got = sha256(Base64.getDecoder().decode(f[4]));
                        if (!got.equals(f[3])) errors.add(f[1] + " " + f[2] + ": el hash no coincide (" + got.substring(0, 12) + "… ≠ " + f[3].substring(0, Math.min(12, f[3].length())) + "…)");
                    }
                    case "X" -> { objects++; errors.add(f[1] + " " + f[2] + ": falta el objeto"); }
                    default -> errors.add("línea " + n + ": tipo desconocido");
                }
            } catch (Exception e) {
                errors.add("línea " + n + ": " + e.getMessage());
            }
        }
        for (int i = 0; i < chain.size(); i++) {
            Manifest m = chain.get(i);
            String s = m.parentHash() + "|" + m.seq() + "|" + m.at() + "|" + m.note() + "|" + m.snapHash() + "|" + m.deltas();
            String want = sha256(s.getBytes(StandardCharsets.UTF_8));
            if (!want.equals(m.hash())) errors.add("manifiesto " + m.id() + ": su hash no corresponde a su contenido");
            if (i + 1 < chain.size()) {
                Manifest p = chain.get(i + 1);
                if (!m.parent().equals(p.id())) errors.add("manifiesto " + m.id() + ": su padre debería ser " + p.id());
                if (!m.parentHash().equals(p.hash())) errors.add("manifiesto " + m.id() + ": el hash del padre no coincide");
                if (m.seq() != p.seq() + 1) errors.add("manifiesto " + m.id() + ": la secuencia salta de " + p.seq() + " a " + m.seq());
                if (m.at() < p.at()) errors.add("manifiesto " + m.id() + ": la hora va hacia atrás");
            } else if (m.seq() == 1 && (!m.parent().isEmpty() || !m.parentHash().isEmpty())) {
                errors.add("manifiesto " + m.id() + ": el primero no debería tener padre");
            }
        }
        // anchor: el manifiesto más viejo que se pudo leer (el vacuum puede haber recortado los anteriores).
        String anchor = chain.isEmpty() ? "" : chain.get(chain.size() - 1).id();
        StringBuilder out = new StringBuilder();
        out.append("{\"ok\":").append(errors.isEmpty()).append(",\"manifests\":").append(chain.size())
           .append(",\"objects\":").append(objects).append(",\"anchor\":").append(json(anchor)).append(",\"errors\":[");
        for (int i = 0; i < Math.min(errors.size(), 50); i++) out.append(i > 0 ? "," : "").append(json(errors.get(i)));
        out.append("]}");
        System.out.println(out);
    }
}
