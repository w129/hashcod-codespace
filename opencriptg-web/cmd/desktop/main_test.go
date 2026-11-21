package main

import (
	"net/http"
	"net/http/httptest"
	"opencriptg.local/desktop/internal/engine"
	"strings"
	"testing"
)

func TestSecurityGuard(t *testing.T) {
	e, _ := engine.New(t.TempDir())
	a := &api{core: e, token: "secret", origin: "http://127.0.0.1:18765"}
	h := a.serve()
	for _, tc := range []struct {
		path   string
		token  string
		origin string
		code   int
	}{
		{"/api/files", "", "", 403}, {"/api/files", "secret", "http://attacker.invalid", 403}, {"/api/files", "secret", "http://127.0.0.1:18765", 200},
	} {
		r := httptest.NewRequest("GET", tc.path, nil)
		r.Host = "127.0.0.1:18765"
		if tc.token != "" {
			r.Header.Set("X-OpencriptG-Token", tc.token)
		}
		if tc.origin != "" {
			r.Header.Set("Origin", tc.origin)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != tc.code {
			t.Errorf("%s: want %d got %d", tc.path, tc.code, w.Code)
		}
	}
	r := httptest.NewRequest("GET", "/api/session", nil)
	r.Host = "badhost.example"
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != 403 {
		t.Fatal("dns-rebinding host accepted")
	}
}
func TestLocalApiCommands(t *testing.T) {
	e, _ := engine.New(t.TempDir())
	a := &api{core: e, token: "test", origin: "http://127.0.0.1:18765"}
	r := httptest.NewRequest("POST", "/api/command", strings.NewReader(`{"command":"ocg hash sha256 abc"}`))
	r.Host = "127.0.0.1:18765"
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("X-OpencriptG-Token", "test")
	w := httptest.NewRecorder()
	a.serve().ServeHTTP(w, r)
	if w.Code != 200 || !strings.Contains(w.Body.String(), "ba7816bf") {
		t.Fatalf("bad api: %d %s", w.Code, w.Body.String())
	}
	_ = http.MethodPost
}
func TestEndpointsAndContentTypes(t *testing.T) {
	e, _ := engine.New(t.TempDir())
	a := &api{core: e, token: "test", origin: "http://127.0.0.1:18765"}
	cases := []struct {
		url, method, payload string
		auth                 bool
		status               int
		contains             string
	}{
		{"/", "GET", "", false, 200, "OpencriptG Desktop"},
		{"/app.js", "GET", "", false, 200, "React.createElement"},
		{"/api/health", "GET", "", false, 200, "catalogReady"},
		{"/api/session", "GET", "", false, 200, "test"},
		{"/api/catalog", "GET", "", false, 200, "SHA-256"},
		{"/api/files", "GET", "", true, 200, "codes"},
		{"/api/save", "POST", `{"path":"codes/hash/demo.coffee","text":"console.log 'hi'"}`, true, 200, "true"},
		{"/api/read?path=codes/hash/demo.coffee", "GET", "", true, 200, "console.log"},
		{"/api/save", "POST", `{"path":"../evil.coffee","text":"wrong"}`, true, 400, "error"},
		{"/api/save", "POST", `{"path":"codes/demo.exe","text":"wrong"}`, true, 400, "error"},
		{"/api/read?path=../../etc/passwd", "GET", "", true, 400, "error"},
		{"/api/command", "POST", `{"command":"ocg test"}`, true, 200, "autopruebas"},
		{"/api/command", "GET", "", true, 405, ""},
		{"/api/save", "POST", "not json", true, 400, "json"},
	}
	for _, tc := range cases {
		var rdr *strings.Reader
		if tc.payload != "" {
			rdr = strings.NewReader(tc.payload)
		} else {
			rdr = strings.NewReader("")
		}
		r := httptest.NewRequest(tc.method, tc.url, rdr)
		r.Host = "127.0.0.1:18765"
		if tc.auth {
			r.Header.Set("X-OpencriptG-Token", "test")
		}
		if tc.method == "POST" {
			r.Header.Set("Content-Type", "application/json")
		}
		w := httptest.NewRecorder()
		a.serve().ServeHTTP(w, r)
		if w.Code != tc.status {
			t.Errorf("%s: status %d wanted %d: %s", tc.url, w.Code, tc.status, w.Body.String())
		}
		if tc.contains != "" && !strings.Contains(w.Body.String(), tc.contains) {
			t.Errorf("%s: missing %s", tc.url, tc.contains)
		}
	}
}
