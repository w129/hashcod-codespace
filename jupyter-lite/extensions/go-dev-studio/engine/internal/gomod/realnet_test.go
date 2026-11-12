package gomod

import (
	"context"
	"os"
	"strings"
	"testing"
)

// Against the real proxy.golang.org and sum.golang.org (signed tree verified). Opt-in: GODEV_NET=1 go test ./internal/gomod/
func TestRealProxyAndChecksumDatabase(t *testing.T) {
	if os.Getenv("GODEV_NET") != "1" {
		t.Skip("set GODEV_NET=1 to use the network")
	}
	r := NewRemote()
	plan, err := Tidy(context.Background(), r, "module example.com/app\n\ngo 1.24\n", "", []string{"fmt", "github.com/google/uuid"})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(plan.GoMod, "github.com/google/uuid v") || !strings.Contains(plan.GoSum, "github.com/google/uuid") {
		t.Fatalf("tidy: %s\n%s", plan.GoMod, plan.GoSum)
	}
	v := strings.TrimPrefix(plan.BuildList[0], "github.com/google/uuid@")
	src, h, err := r.Download(context.Background(), "github.com/google/uuid", v)
	if err != nil || !strings.HasPrefix(h, "h1:") || len(src["github.com/google/uuid"]) == 0 {
		t.Fatalf("download: %v %v", h, err)
	}
	vi, err := Versions(context.Background(), r, "github.com/google/uuid", v)
	if err != nil || vi.Latest == "" || len(vi.Versions) == 0 {
		t.Fatalf("versions: %+v %v", vi, err)
	}
}
