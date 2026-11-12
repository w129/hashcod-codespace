// Command stdgen writes the type information of Go's standard library (no code, types only) into one gzip bundle that the
// browser engine loads instead of a GOROOT: `go list -deps -export std` for GOOS=js GOARCH=wasm, each package re-encoded with
// gcexportdata.Write. Run at build time: go run ./cmd/stdgen -o dist/std.types.gz
package main

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"encoding/json"
	"flag"
	"fmt"
	"go/token"
	"go/types"
	"io"
	"log"
	"os"
	"os/exec"
	"strings"

	"golang.org/x/tools/go/gcexportdata"
	"hashcod.dev/godev/internal/stdtypes"
)

type listed struct {
	ImportPath string
	Export     string
	Standard   bool
	Name       string
	Doc        string
}

func main() {
	out := flag.String("o", "std.types.gz", "output bundle")
	flag.Parse()
	cmd := exec.Command("go", "list", "-deps", "-export", "-json=ImportPath,Export,Standard,Name,Doc", "std")
	cmd.Env = append(os.Environ(), "GOOS=js", "GOARCH=wasm", "CGO_ENABLED=0")
	cmd.Stderr = os.Stderr
	raw, err := cmd.Output()
	if err != nil {
		log.Fatalf("go list: %v", err)
	}
	fset := token.NewFileSet()
	imports := map[string]*types.Package{}
	var entries []stdtypes.Entry
	dec := json.NewDecoder(bytes.NewReader(raw))
	for dec.More() {
		var p listed
		if err := dec.Decode(&p); err != nil {
			log.Fatal(err)
		}
		if !p.Standard || p.Export == "" || p.ImportPath == "unsafe" {
			continue
		}
		f, err := os.Open(p.Export)
		if err != nil {
			log.Fatal(err)
		}
		r, err := gcexportdata.NewReader(bufio.NewReader(f))
		if err != nil {
			log.Fatalf("%s: %v", p.ImportPath, err)
		}
		pkg, err := gcexportdata.Read(r, fset, imports, p.ImportPath)
		f.Close()
		if err != nil {
			log.Fatalf("%s: %v", p.ImportPath, err)
		}
		var buf bytes.Buffer
		if err := gcexportdata.Write(&buf, fset, pkg); err != nil {
			log.Fatalf("write %s: %v", p.ImportPath, err)
		}
		public := !strings.Contains(p.ImportPath, "internal") && !strings.HasPrefix(p.ImportPath, "vendor/")
		entries = append(entries, stdtypes.Entry{Path: p.ImportPath, Name: p.Name, Public: public, Synopsis: synopsis(p.Doc), Data: buf.Bytes()})
	}
	var gz bytes.Buffer
	zw, _ := gzip.NewWriterLevel(&gz, gzip.BestCompression)
	if err := stdtypes.Encode(zw, entries); err != nil {
		log.Fatal(err)
	}
	zw.Close()
	if err := os.WriteFile(*out, gz.Bytes(), 0o644); err != nil {
		log.Fatal(err)
	}
	fmt.Fprintf(os.Stderr, "stdgen: %d packages, %d bytes\n", len(entries), gz.Len())
}

func synopsis(doc string) string {
	s := strings.TrimSpace(doc)
	if i := strings.Index(s, ". "); i > 0 {
		s = s[:i+1]
	}
	return s
}

var _ = io.EOF
