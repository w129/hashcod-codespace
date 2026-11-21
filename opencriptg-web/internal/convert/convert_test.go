package convert

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/binary"
	"image"
	"image/color"
	"image/png"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func tmpFile(t *testing.T, name string, data []byte) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(p, data, 0o600); err != nil {
		t.Fatal(err)
	}
	return p
}

func pngBytes(w, h int) []byte {
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, color.RGBA{uint8(x), uint8(y), 120, 255})
		}
	}
	var b bytes.Buffer
	_ = png.Encode(&b, img)
	return b.Bytes()
}

func conv(t *testing.T, r *Registry, name string, data []byte, to string, o Options) ([]byte, []Step) {
	t.Helper()
	in := tmpFile(t, name, data)
	out, steps, err := r.Convert(context.Background(), in, name, to, o, t.TempDir())
	if err != nil {
		t.Fatalf("%s → %s: %v", name, to, err)
	}
	b, _ := os.ReadFile(out)
	if len(b) == 0 {
		t.Fatalf("%s → %s: salida vacía", name, to)
	}
	return b, steps
}

func builtinsOnly() *Registry { return &Registry{Engines: Builtins()} }

func TestNormalize(t *testing.T) {
	for in, want := range map[string]string{"Foto.JPEG": "jpg", "a.tar.gz": "tgz", ".yml": "yaml", "md": "md", "x.HTM": "html"} {
		if got := Normalize(in); got != want {
			t.Fatalf("Normalize(%q)=%q, quiero %q", in, got, want)
		}
	}
}

func TestImages(t *testing.T) {
	r := builtinsOnly()
	src := pngBytes(400, 200)
	jpg, _ := conv(t, r, "a.png", src, "jpg", Options{Quality: 80})
	if !bytes.HasPrefix(jpg, []byte{0xFF, 0xD8}) {
		t.Fatal("no es JPEG")
	}
	ico, _ := conv(t, r, "a.png", src, "ico", Options{})
	if !bytes.HasPrefix(ico, []byte{0, 0, 1, 0}) {
		t.Fatal("no es ICO")
	}
	pdf, _ := conv(t, r, "a.png", src, "pdf", Options{})
	if !bytes.HasPrefix(pdf, []byte("%PDF-1.4")) || !bytes.Contains(pdf, []byte("/DCTDecode")) {
		t.Fatal("PDF no válido")
	}
	small, _ := conv(t, r, "a.png", src, "png", Options{MaxSide: 100}) // misma extensión no; png→png
	_ = small
}

func TestData(t *testing.T) {
	r := builtinsOnly()
	js := []byte(`{"nombre":"Ana","edad":31,"tags":["a","b"],"activo":true}`)
	y, _ := conv(t, r, "d.json", js, "yaml", Options{})
	if !strings.Contains(string(y), "nombre: Ana") {
		t.Fatalf("yaml: %s", y)
	}
	tm, steps := conv(t, r, "d.yaml", y, "toml", Options{})
	if !strings.Contains(string(tm), `nombre = "Ana"`) || len(steps) != 1 {
		t.Fatalf("toml: %s %v", tm, steps)
	}
	x, _ := conv(t, r, "d.json", js, "xml", Options{})
	back, _ := conv(t, r, "d.xml", x, "json", Options{})
	if !strings.Contains(string(back), `"Ana"`) {
		t.Fatalf("xml→json: %s", back)
	}
	csvB, _ := conv(t, r, "p.json", []byte(`[{"a":1,"b":"x"},{"a":2,"b":"y,z"}]`), "csv", Options{})
	if !strings.Contains(string(csvB), "\"y,z\"") {
		t.Fatalf("csv: %q", csvB)
	}
	j2, _ := conv(t, r, "p.csv", []byte("a,b\n1,x\n2,y\n"), "json", Options{})
	if !strings.Contains(string(j2), `"b": "y"`) {
		t.Fatalf("csv→json: %s", j2)
	}
	// ruta de varios pasos: csv → json → yaml
	y2, st := conv(t, r, "p.csv", []byte("a,b\n1,x\n"), "yaml", Options{})
	if len(st) != 2 || !strings.Contains(string(y2), "b: x") {
		t.Fatalf("csv→yaml: %v %s", st, y2)
	}
}

func TestTextAndArchives(t *testing.T) {
	r := builtinsOnly()
	h, _ := conv(t, r, "n.md", []byte("# Título\n\nHola **mundo**.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n"), "html", Options{})
	if !strings.Contains(string(h), "<strong>mundo</strong>") || !strings.Contains(string(h), "<table>") {
		t.Fatalf("html: %s", h)
	}
	z, _ := conv(t, r, "nota.txt", []byte("hola"), "zip", Options{})
	zr, err := zip.NewReader(bytes.NewReader(z), int64(len(z)))
	if err != nil || len(zr.File) != 1 || zr.File[0].Name != "nota.txt" {
		t.Fatalf("zip: %v", err)
	}
	tg, _ := conv(t, r, "a.zip", z, "tgz", Options{})
	z2, _ := conv(t, r, "a.tar.gz", tg, "zip", Options{})
	zr2, _ := zip.NewReader(bytes.NewReader(z2), int64(len(z2)))
	if len(zr2.File) != 1 || zr2.File[0].Name != "nota.txt" {
		t.Fatal("zip→tgz→zip pierde el archivo")
	}
}

func TestPlannerMissing(t *testing.T) {
	r := New()
	reach, miss := r.AllTargets("x.png")
	if _, ok := reach["jpg"]; !ok {
		t.Fatal("png→jpg debería estar disponible siempre")
	}
	if _, ok := reach["zip"]; !ok {
		t.Fatal("cualquier archivo → zip")
	}
	_ = miss
}

// Motores externos: solo si están instalados en esta máquina.
func TestExternals(t *testing.T) {
	r := New()
	ok := func(id string) bool { e := r.Find(id); return e != nil && e.Status().Available }
	if ok("pandoc") {
		d, st := conv(t, r, "n.md", []byte("# Hola\n\nTexto *con* formato.\n"), "docx", Options{})
		if !bytes.HasPrefix(d, []byte("PK")) || st[len(st)-1].Engine != "pandoc" {
			t.Fatalf("pandoc: %v", st)
		}
		if ok("libreoffice") {
			p, st2 := conv(t, r, "n.docx", d, "pdf", Options{})
			if !bytes.HasPrefix(p, []byte("%PDF")) {
				t.Fatalf("libreoffice: %v", st2)
			}
			t.Logf("docx→pdf: %v (%d bytes)", st2, len(p))
		}
	}
	if ok("ffmpeg") {
		// WAV de 1 s, 8 kHz, 16 bits, tono de 440 Hz
		n := 8000
		var w bytes.Buffer
		w.WriteString("RIFF")
		_ = binary.Write(&w, binary.LittleEndian, uint32(36+n*2))
		w.WriteString("WAVEfmt ")
		for _, v := range []any{uint32(16), uint16(1), uint16(1), uint32(8000), uint32(16000), uint16(2), uint16(16)} {
			_ = binary.Write(&w, binary.LittleEndian, v)
		}
		w.WriteString("data")
		_ = binary.Write(&w, binary.LittleEndian, uint32(n*2))
		for i := 0; i < n; i++ {
			_ = binary.Write(&w, binary.LittleEndian, int16(8000*math.Sin(2*math.Pi*440*float64(i)/8000)))
		}
		mp3, st := conv(t, r, "tono.wav", w.Bytes(), "mp3", Options{Quality: 70})
		if st[0].Engine != "ffmpeg" || len(mp3) < 500 {
			t.Fatalf("ffmpeg: %v %d", st, len(mp3))
		}
	}
	if ok("imagemagick") {
		p, st := conv(t, r, "a.png", pngBytes(64, 48), "webp", Options{Quality: 80})
		if !bytes.HasPrefix(p, []byte("RIFF")) || st[0].Engine != "imagemagick" {
			t.Fatalf("imagemagick: %v", st)
		}
	}
}

func TestSensible(t *testing.T) {
	r := New()
	reach, _ := r.AllTargets("x.png")
	for _, bad := range []string{"mp3", "mp4", "docx", "md", "html"} {
		if _, ok := reach[bad]; ok {
			t.Fatalf("png → %s no debería ofrecerse", bad)
		}
	}
	for _, good := range []string{"jpg", "pdf", "zip"} {
		if _, ok := reach[good]; !ok {
			t.Fatalf("png → %s debería ofrecerse", good)
		}
	}
	if !Sensible("mp4", "mp3") || !Sensible("mov", "gif") || Sensible("wav", "pdf") || !Sensible("docx", "md") {
		t.Fatal("reglas de compatibilidad")
	}
}
