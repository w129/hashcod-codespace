package qr

import (
	"fmt"
	"image"
	"image/color"
	"math"
	"math/rand"
	"strings"
	"testing"
)

// render dibuja el símbolo transformado: rotación ang, escala px por módulo y perspectiva k.
func render(c *Code, px, ang, k float64, noise int, seed int64) *image.Gray {
	q := 4.0
	n := float64(c.Size) + 2*q
	side := int(n*px*1.6) + 40
	img := image.NewGray(image.Rect(0, 0, side, side))
	cx, cy := float64(side)/2, float64(side)/2
	sa, ca := math.Sin(ang), math.Cos(ang)
	rng := rand.New(rand.NewSource(seed))
	for y := 0; y < side; y++ {
		for x := 0; x < side; x++ {
			dx, dy := float64(x)-cx, float64(y)-cy
			// perspectiva inversa simple
			w := 1 + k*dy/float64(side)
			dx, dy = dx*w, dy*w
			u := (ca*dx+sa*dy)/px + n/2
			v := (-sa*dx+ca*dy)/px + n/2
			val := 245
			mx, my := int(math.Floor(u-q)), int(math.Floor(v-q))
			if mx >= 0 && my >= 0 && mx < c.Size && my < c.Size && c.Modules[my][mx] {
				val = 25
			}
			if noise > 0 {
				val += rng.Intn(2*noise+1) - noise
			}
			img.Pix[y*img.Stride+x] = uint8(min(255, max(0, val)))
		}
	}
	return img
}

func TestDecodeOwn(t *testing.T) {
	cases := []struct {
		text    string
		lvl     Level
		alnum   bool
		px, ang float64
		k       float64
		noise   int
	}{
		{"HOLA", M, true, 6, 0, 0, 0},
		{"OCGL1:" + strings.Repeat("ABC123$%*+-./: ", 30), M, true, 4, 0, 0, 0},
		{"Código · ñandú ✓ https://hashcodcodespace.dev", Q, false, 5, 0.3, 0, 20},
		{strings.Repeat("0123456789ABCDEFGHIJ", 12), L, true, 4, math.Pi / 4, 0, 10},
		{strings.Repeat("x", 300), H, false, 4, math.Pi, 0.15, 25},
		{strings.Repeat("Q", 40), M, true, 7, 1.2, 0.2, 30},
		{strings.Repeat("LONG TEXT ", 80), M, true, 3, 0.05, 0, 0},
	}
	for i, tc := range cases {
		var c *Code
		var err error
		if tc.alnum {
			c, err = EncodeAlnum(tc.text, tc.lvl, 1)
		} else {
			c, err = Encode([]byte(tc.text), tc.lvl, 1)
		}
		if err != nil {
			t.Fatal(err)
		}
		img := render(c, tc.px, tc.ang, tc.k, tc.noise, int64(i))
		r, err := Decode(img)
		if err != nil || r.Text != tc.text {
			t.Fatalf("caso %d (v%d %s): %v %q", i, c.Version, tc.lvl, err, func() string {
				if r != nil {
					return r.Text
				}
				return ""
			}())
		}
		t.Logf("caso %d: v%d %s ángulo %.2f OK", i, c.Version, r.Level, tc.ang)
	}
}

func TestRSCorrection(t *testing.T) {
	c, _ := EncodeAlnum(strings.Repeat("HASHCOD 2026 ", 20), Q, 1)
	m := grid(c.Size)
	for y := range m {
		copy(m[y], c.Modules[y])
	}
	tmpl := &Code{Version: c.Version, Level: c.Level, Size: c.Size}
	tmpl.Modules, tmpl.isFn = grid(c.Size), grid(c.Size)
	tmpl.drawFunctionPatterns()
	rng := rand.New(rand.NewSource(7))
	flipped := 0
	for flipped < 40 {
		x, y := rng.Intn(c.Size), rng.Intn(c.Size)
		if !tmpl.isFn[y][x] {
			m[y][x] = !m[y][x]
			flipped++
		}
	}
	r, err := DecodeMatrix(m)
	if err != nil || r.Text != strings.Repeat("HASHCOD 2026 ", 20) {
		t.Fatalf("RS: %v", err)
	}
	t.Logf("v%d corrigió %d bytes", r.Version, r.Errors)
	if _, err := EncodeAlnum("minúsculas", M, 1); err == nil {
		t.Fatal("alfanumérico debería rechazar minúsculas")
	}
	_ = fmt.Sprint
	_ = color.Black
}
