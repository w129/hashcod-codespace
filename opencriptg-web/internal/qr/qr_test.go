package qr

import (
	"fmt"
	"image/color"
	"os"
	"strings"
	"testing"

	desktop "opencriptg.local/desktop"
	"opencriptg.local/desktop/internal/javav"
)

func TestCapacityKnown(t *testing.T) { // capacidades oficiales en modo byte (ISO/IEC 18004, tabla 7)
	cases := map[[2]int]int{{1, int(L)}: 17, {1, int(H)}: 7, {10, int(M)}: 213, {40, int(L)}: 2953, {40, int(H)}: 1273, {7, int(Q)}: 86}
	for k, want := range cases {
		if got := Capacity(k[0], Level(k[1])); got != want {
			t.Errorf("v%d %s: %d, quiero %d", k[0], Level(k[1]), got, want)
		}
	}
}

func TestDecodeWithZXing(t *testing.T) {
	j := javav.Detect(t.TempDir(), desktop.JavaVerifier)
	if !j.Available {
		t.Skip("sin Java")
	}
	type tc struct {
		n   int
		lvl Level
	}
	cases := []tc{{5, L}, {17, H}, {40, M}, {120, Q}, {300, H}, {700, L}, {1200, M}, {1663, Q}, {1273, H}, {2953, L}}
	for i, c := range cases {
		payload := strings.Repeat(fmt.Sprintf("OCG-%02d·ñ¿%c", i, 'a'+i), c.n)[:0]
		for len(payload) < c.n {
			payload += string(rune('A' + (len(payload)*7+i)%26))
		}
		code, err := Encode([]byte(payload), c.lvl, 1)
		if err != nil {
			t.Fatal(err)
		}
		png, _ := code.PNG(4, color.Black, color.White)
		got, ecl, err := j.DecodeQR(png)
		if err != nil || got != payload || ecl != c.lvl.String() {
			os.WriteFile(fmt.Sprintf("/tmp/qr_fail_%d.png", i), png, 0644)
			t.Fatalf("v%d %s (%d bytes, máscara %d): %v ecl=%s ok=%v", code.Version, c.lvl, c.n, code.Mask, err, ecl, got == payload)
		}
		t.Logf("v%d %s %d bytes máscara %d: ZXing OK", code.Version, c.lvl, c.n, code.Mask)
	}
	// UTF-8 y tema invertido
	code, _ := Encode([]byte("Código de acceso · ñandú ✓"), Q, 1)
	png, _ := code.PNG(5, color.White, color.RGBA{11, 12, 13, 255})
	if got, _, err := j.DecodeQR(png); err != nil || got != "Código de acceso · ñandú ✓" {
		t.Fatalf("invertido/UTF-8: %v %q", err, got)
	}
}
