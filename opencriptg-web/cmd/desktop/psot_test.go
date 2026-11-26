package main

import "testing"

func TestBarcodeTool(t *testing.T) {
	a, _ := newTestAPI(t)
	c, r := call(t, a, "/api/barcode", map[string]any{"text": "OCG-2026-000123"})
	if c != 200 || len(r["widths"].([]any)) == 0 || r["modules"].(float64) < 60 {
		t.Fatalf("barcode: %d %v", c, r)
	}
	for _, bad := range []string{"", "ñandú", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"} {
		if c, _ := call(t, a, "/api/barcode", map[string]any{"text": bad}); c != 400 {
			t.Fatalf("aceptó %q", bad)
		}
	}
}
