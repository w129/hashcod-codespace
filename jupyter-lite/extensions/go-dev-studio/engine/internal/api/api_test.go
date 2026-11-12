package api

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"hashcod.dev/godev/internal/testenv"
)

// The browser reads every list with .length / .map: an empty answer must be [] in JSON, never null.
func TestEmptyListsAreArrays(t *testing.T) {
	SetUniverse(testenv.Universe(t))
	clean := `{"files":{"a/main.go":"package main\n\nfunc main() {}\n"},"file":"a/main.go"}`
	for _, c := range []struct{ method, params, field string }{
		{"diagnostics", clean, `"findings":[]`},
		{"symbols", `{"files":{"a/main.go":"package main\n"},"file":"a/main.go"}`, `[]`},
		{"complete", `{"files":{"a/main.go":"package main\n\nfunc main() { zzzq }\n"},"file":"a/main.go","offset":32}`, `"items":[]`},
		{"mod.parse", `{"GoMod":"module example.com/x\n\ngo 1.24\n","GoSum":""}`, `"requires":[]`},
	} {
		out, err := Call(context.Background(), c.method, []byte(c.params))
		if err != nil {
			t.Fatalf("%s: %v", c.method, err)
		}
		b, _ := json.Marshal(out)
		if !strings.Contains(string(b), c.field) || strings.Contains(string(b), ":null") {
			t.Errorf("%s: %s", c.method, b)
		}
	}
}

func TestUnknownMethodAndBadParams(t *testing.T) {
	SetUniverse(testenv.Universe(t))
	if _, err := Call(context.Background(), "nope", nil); err == nil {
		t.Fatal("unknown method accepted")
	}
	if _, err := Call(context.Background(), "diagnostics", []byte("{")); err == nil {
		t.Fatal("bad JSON accepted")
	}
	out, err := Call(context.Background(), "rename", []byte(`{"files":{"a/main.go":"package main\n\nfunc main() { a := 1; _ = a }\n"},"file":"a/main.go","start":27,"newName":"func"}`))
	if err != nil {
		t.Fatal(err)
	}
	if e, ok := out.(Error); !ok || !e.Refused {
		t.Fatalf("an unsafe rename is a refusal, not a failure: %#v", out)
	}
}
