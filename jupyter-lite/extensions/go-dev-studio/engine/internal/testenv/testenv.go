// Package testenv gives tests the standard-library bundle, generating it once with cmd/stdgen when dist/ has none.
package testenv

import (
	"bytes"
	"compress/gzip"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sync"
	"testing"

	"hashcod.dev/godev/internal/stdtypes"
)

var (
	once sync.Once
	uni  *stdtypes.Universe
	err  error
)

// Root is the engine module directory.
func Root() string {
	_, f, _, _ := runtime.Caller(0)
	return filepath.Join(filepath.Dir(f), "..", "..")
}

// Universe returns the decoded bundle.
func Universe(t testing.TB) *stdtypes.Universe {
	once.Do(func() {
		path := filepath.Join(Root(), "dist", "std.types.gz")
		if _, e := os.Stat(path); e != nil {
			os.MkdirAll(filepath.Dir(path), 0o755)
			cmd := exec.Command("go", "run", "./cmd/stdgen", "-o", path)
			cmd.Dir = Root()
			if out, e := cmd.CombinedOutput(); e != nil {
				err = e
				t.Log(string(out))
				return
			}
		}
		raw, e := os.ReadFile(path)
		if e != nil {
			err = e
			return
		}
		zr, e := gzip.NewReader(bytes.NewReader(raw))
		if e != nil {
			err = e
			return
		}
		data, _ := io.ReadAll(zr)
		entries, e := stdtypes.Decode(data)
		if e != nil {
			err = e
			return
		}
		uni = stdtypes.NewUniverse(entries)
	})
	if err != nil {
		t.Fatal(err)
	}
	return uni
}
