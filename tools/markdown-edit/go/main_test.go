package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func TestPresentationPolicy(t *testing.T) {
	cases := []struct {
		content string
		valid   bool
	}{
		{"# Uno\n\nTexto\n\n---\n\n# Dos\n", true},
		{"# Uno\n\n<!-- end_slide -->\n\n# Dos\n", true},
		{"# Uno\n\n```rust\nlet x = 1;\n```", true},
		{"--- \nfile: /etc/passwd\n---", false},
		{"![archivo](/etc/passwd)", false},
		{"# Uno\n\n<!-- include: /etc/passwd -->", false},
		{"<script>alert(1)</script>", false},
		{"# Uno\n\n```sh +exec\nid\n```", false},
		{"# Uno\n\n```mermaid +render\ngraph\n```", false},
		{"# Uno\x1b[1m", false},
		{"# Uno\n\n" + strings.Repeat("---\n\n", 200), false},
	}
	for _, c := range cases {
		err := validatePresentation(c.content)
		if (err == nil) != c.valid {
			t.Errorf("%q valid=%v got %v", c.content, c.valid, err)
		}
	}
}
func TestRequestBounds(t *testing.T) {
	for _, body := range []string{"{}", "{\"action\":\"shell\"}", "{\"action\":\"lint\",\"url\":\"file:///etc/passwd\"}", "{}{}"} {
		if _, err := handle(strings.NewReader(body)); err == nil {
			t.Fatalf("accepted %s", body)
		}
	}
	body, _ := json.Marshal(request{Action: "lint", Content: strings.Repeat("x", maxMarkdown+1)})
	_, err := handle(bytes.NewReader(body))
	var expected *toolError
	if !errors.As(err, &expected) || expected.code != "SIZE" {
		t.Fatal(err)
	}
}
func TestOutputBounds(t *testing.T) {
	b := limitedBuffer{limit: 3}
	if _, err := b.Write([]byte("four")); err == nil {
		t.Fatal("output unbounded")
	}
}
func TestConversionTypeBeforeExecution(t *testing.T) {
	_, err := convert(request{Filename: "evil.zip", Data: "eA=="}, t.TempDir())
	var expected *toolError
	if !errors.As(err, &expected) || expected.code != "FORMAT" {
		t.Fatal(err)
	}
}
func TestSecretEnvironment(t *testing.T) {
	t.Setenv("SECRET_KEY", "private")
	t.Setenv("HTTP_PROXY", "proxy")
	for _, item := range childEnv(t.TempDir(), "/usr/bin/program") {
		if strings.HasPrefix(item, "SECRET_KEY=") || strings.HasPrefix(item, "HTTP_PROXY=") {
			t.Fatal("leaked environment")
		}
	}
}
