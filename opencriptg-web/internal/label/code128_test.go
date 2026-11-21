package label

import (
	"math"
	"math/rand"
	"testing"
)

func TestCode128Table(t *testing.T) {
	seen := map[string]bool{}
	for i, p := range c128 {
		s := 0
		for _, c := range p {
			s += int(c - '0')
		}
		want := 11
		if i == stopV {
			want = 13
		}
		if s != want || seen[p] {
			t.Fatalf("patrón %d no válido: %s", i, p)
		}
		seen[p] = true
	}
}

// pinta un código con módulo px, inclinación y ruido.
func paint(widths []int, px float64, tilt float64, noise int, seed int64) (int, int, []uint8) {
	mods := Modules(widths)
	W := int(float64(mods+30)*px) + 20
	H := 160
	g := make([]uint8, W*H)
	rng := rand.New(rand.NewSource(seed))
	for y := 0; y < H; y++ {
		off := tilt * float64(y-H/2)
		for x := 0; x < W; x++ {
			m := (float64(x)-off-10)/px - 15
			v := 240
			if m >= 0 && y > 20 && y < H-20 {
				pos := 0.0
				for i, w := range widths {
					if m >= pos && m < pos+float64(w) {
						if i%2 == 0 {
							v = 30
						}
						break
					}
					pos += float64(w)
				}
			}
			if noise > 0 {
				v += rng.Intn(2*noise+1) - noise
			}
			g[y*W+x] = uint8(math.Max(0, math.Min(255, float64(v))))
		}
	}
	return W, H, g
}

func TestCode128RoundTrip(t *testing.T) {
	for i, s := range []string{"610326944374", "7S28DE4XJ1EYAD1818NQA2XA", "HC-2611198XK4QF2M7A", "abc123456789xyz", "1", "A", "123456789012345678901234", "qHuQPSJTbbym/+=Jk"} {
		_, w, err := Encode128(s)
		if err != nil {
			t.Fatal(err)
		}
		W, H, g := paint(w, 2.2+float64(i%3)*0.7, float64(i%2)*0.08, 18, int64(i))
		f := Scan128(W, H, g)
		if len(f) == 0 || f[0].Text != s {
			t.Fatalf("%q: %+v", s, f)
		}
		// girado 90°
		g2 := make([]uint8, W*H)
		for y := 0; y < H; y++ {
			for x := 0; x < W; x++ {
				g2[x*H+(H-1-y)] = g[y*W+x]
			}
		}
		if f := Scan128(H, W, g2); len(f) == 0 || f[0].Text != s {
			t.Fatalf("%q girado: %+v", s, f)
		}
		t.Logf("%q: %d módulos OK", s, Modules(w))
	}
}
