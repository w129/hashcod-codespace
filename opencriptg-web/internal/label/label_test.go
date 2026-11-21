package label

import (
	"bytes"
	"crypto/rand"
	"image"
	"image/png"
	"os"
	"strings"
	"testing"
	"time"

	desktop "opencriptg.local/desktop"
	"opencriptg.local/desktop/internal/javav"
	"opencriptg.local/desktop/internal/qr"
)

func sample() Label {
	return Label{Ref: NewRef(time.Now()), Date: time.Now().Format("2006-01-02"), Created: time.Now().UTC().Format(time.RFC3339),
		Tracking: "830164552019473826519047", TrackingType: "pwd_numeric", Number: "Pedido 0042", PrivateKey: "7S28DE4XJ1EYAD1818NQ", KeyType: "random_b32c",
		ToName: "Destinatario de prueba", ToPhone: "+1 809 000 0000", ToAddress: "Calle Principal 12, Santiago, República Dominicana. Edificio azul frente al parque, preguntar en la recepción del segundo piso",
		QRCaption: "Digital Asset", Route: "STI-07", City: "Santiago", Note: "Frágil · manejar con cuidado", Category: "Normal", Pcs: "1/1", Qty: "2", GW: "0.03", ST: "ST", Call: "+1 809 000 0000", DNI: "402-1234567-8", FileSize: "2.4 MB"}
}

// raster pinta los rectángulos rellenos (barras y QR) a escala.
func raster(d *Doc, sc float64) *image.Gray {
	W, H := int(Wd*sc), int(Ht*sc)
	img := image.NewGray(image.Rect(0, 0, W, H))
	for i := range img.Pix {
		img.Pix[i] = 255
	}
	for i, o := range d.ops {
		if i == 0 || o.kind != 'r' || !o.fill {
			continue
		}
		for y := int(o.y * sc); y < int((o.y+o.h)*sc+0.5); y++ {
			for x := int(o.x*sc + 0.5); x < int((o.x+o.w)*sc+0.5); x++ {
				img.Pix[y*img.Stride+x] = 0
			}
		}
	}
	return img
}

func TestLabelEndToEnd(t *testing.T) {
	seed := make([]byte, 32)
	rand.Read(seed)
	l := sample()
	if err := l.Normalize(); err != nil {
		t.Fatal(err)
	}
	s := Sign(l, seed)
	if !s.Verify() {
		t.Fatal("firma")
	}
	logo, _ := os.ReadFile("../../web/opencriptg-mark.png")
	d, err := Build(&s, logo)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("info %+v", d.Info)
	svg := d.SVG()
	if !strings.Contains(svg, "hashcodcodespace.dev") || !strings.Contains(svg, "by Hashcod") || strings.Contains(strings.ToLower(svg), "imile") {
		t.Fatal("contenido del SVG")
	}
	pdf := d.PDF()
	os.WriteFile("/tmp/ocg_label_test.pdf", pdf, 0644)
	os.WriteFile("/tmp/ocg_label_test.svg", []byte(svg), 0644)
	img := raster(d, 2.5)
	var buf bytes.Buffer
	png.Encode(&buf, img)
	os.WriteFile("/tmp/ocg_label_test.png", buf.Bytes(), 0644)
	// QR propio → archivo de etiqueta
	r, err := qr.Decode(img)
	if err != nil {
		t.Fatal("QR:", err)
	}
	got, err := ParseQR(r.Text)
	if err != nil || !got.Verify() || got.Label != s.Label {
		t.Fatalf("QR → etiqueta: %v", err)
	}
	// Code 128 propio
	w, h, g := qr.Gray(img)
	f := Scan128(w, h, g)
	if len(f) != 2 || f[0].Text != l.Tracking || f[1].Text != l.PrivateKey {
		t.Fatalf("barras: %+v", f)
	}
	// alteración
	got.Label.Number = "Pedido 0043"
	if got.Verify() {
		t.Fatal("alteración no detectada")
	}
	// ZXing (Java) lee lo mismo
	j := javav.Detect(t.TempDir(), desktop.JavaVerifier)
	if j.Available {
		zs, err := j.Scan(buf.Bytes())
		if err != nil {
			t.Fatal(err)
		}
		want := map[string]bool{"QR|" + r.Text: true, "Code 128|" + l.Tracking: true, "Code 128|" + l.PrivateKey: true}
		for _, z := range zs {
			delete(want, z.Format+"|"+z.Text)
		}
		if len(want) != 0 {
			t.Fatalf("ZXing no leyó %v (leyó %+v)", want, zs)
		}
		t.Logf("ZXing leyó %d códigos", len(zs))
	}
	// demasiado largo
	l2 := l
	l2.PrivateKey = strings.Repeat("aB", 24)
	s2 := Sign(l2, seed)
	if _, err := Build(&s2, logo); err == nil {
		t.Fatal("debería rechazar un código ilegible")
	}
}

func TestBase45(t *testing.T) {
	for _, c := range []struct{ in, out string }{{"AB", "BB8"}, {"Hello!!", "%69 VD92EX0"}, {"ietf!", "QED8WEX0"}} {
		if Base45([]byte(c.in)) != c.out {
			t.Fatalf("%q → %q", c.in, Base45([]byte(c.in)))
		}
		b, _ := Unbase45(c.out)
		if string(b) != c.in {
			t.Fatal("decode")
		}
	}
}

func TestScanPDF(t *testing.T) {
	seed := make([]byte, 32)
	rand.Read(seed)
	l := sample()
	l.Normalize()
	s := Sign(l, seed)
	logo, _ := os.ReadFile("../../web/opencriptg-mark.png")
	d, err := Build(&s, logo)
	if err != nil {
		t.Fatal(err)
	}
	for _, dpi := range []float64{200, 300} {
		img, err := RasterizePDF(d.PDF(), dpi)
		if err != nil {
			t.Fatal(err)
		}
		r, err := qr.Decode(img)
		if err != nil {
			t.Fatalf("%v ppp: QR: %v", dpi, err)
		}
		got, err := ParseQR(r.Text)
		if err != nil || !got.Verify() || got.Label != s.Label {
			t.Fatal("QR del PDF")
		}
		w, h, g := qr.Gray(img)
		if f := Scan128(w, h, g); len(f) != 2 || f[0].Text != l.Tracking || f[1].Text != l.PrivateKey {
			t.Fatalf("%v ppp barras: %+v", dpi, f)
		}
		if dpi == 300 {
			var buf bytes.Buffer
			png.Encode(&buf, img)
			os.WriteFile("/tmp/ocg_pdf_raster.png", buf.Bytes(), 0644)
		}
	}
	if _, err := RasterizePDF([]byte("%PDF-1.4\n1 0 obj << /MediaBox [0 0 100 100] >> endobj"), 300); err == nil {
		t.Fatal("PDF sin dibujo debería fallar")
	}
}
