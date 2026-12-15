package main

import "testing"

func TestStripPublicBase(t *testing.T) {
	cases := []struct{ path, want string }{
		{"/CRSM", "/"},
		{"/CRSM/", "/"},
		{"/crsm/api/capsules", "/api/capsules"},
		{"/api/capsules", "/api/capsules"},
		{"/CRSMULE", "/CRSMULE"},
	}
	for _, tc := range cases {
		if got := stripPublicBase(tc.path, "/CRSM"); got != tc.want {
			t.Fatalf("strip %q = %q, want %q", tc.path, got, tc.want)
		}
	}
}

func TestLegacyCCSTarget(t *testing.T) {
	got, ok := legacyCCSTarget("/CCS", "/CRSM")
	if !ok || got != "/CRSM/" {
		t.Fatalf("/CCS -> %q ok=%v", got, ok)
	}
	got, ok = legacyCCSTarget("/ccs/ipv6/fd00", "/CRSM")
	if !ok || got != "/CRSM/ipv6/fd00" {
		t.Fatalf("/ccs/ipv6 -> %q ok=%v", got, ok)
	}
	if _, ok = legacyCCSTarget("/CRSM/api", "/CRSM"); ok {
		t.Fatal("/CRSM no debe redirigirse como legado")
	}
}
