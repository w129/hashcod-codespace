package gomod

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/rand"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"testing"

	"golang.org/x/mod/sumdb"
	"golang.org/x/mod/sumdb/dirhash"
	"golang.org/x/mod/sumdb/note"
)

type fakeMod struct {
	gomod string
	files map[string]string
}

// fakeWorld serves a module proxy and a signed checksum database for a few modules.
func fakeWorld(t *testing.T, mods map[string]fakeMod, tamper string) *Remote {
	zips := map[string][]byte{}
	build := func(key string, m fakeMod) []byte {
		var buf bytes.Buffer
		zw := zip.NewWriter(&buf)
		files := map[string]string{"go.mod": m.gomod}
		for n, c := range m.files {
			files[n] = c
		}
		names := make([]string, 0, len(files))
		for n := range files {
			names = append(names, n)
		}
		sort.Strings(names)
		for _, n := range names {
			w, _ := zw.Create(key + "/" + n)
			io.WriteString(w, files[n])
		}
		zw.Close()
		return buf.Bytes()
	}
	evil := map[string][]byte{}
	for key, m := range mods {
		zips[key] = build(key, m)
		if key == tamper {
			bad := fakeMod{gomod: m.gomod, files: map[string]string{}}
			for n, c := range m.files {
				bad.files[n] = strings.ReplaceAll(c, "Hola", "Malo")
			}
			evil[key] = build(key, bad)
		}
	}
	hashZip := func(data []byte) string {
		zr, _ := zip.NewReader(bytes.NewReader(data), int64(len(data)))
		var names []string
		by := map[string]*zip.File{}
		for _, f := range zr.File {
			names = append(names, f.Name)
			by[f.Name] = f
		}
		h, _ := dirhash.Hash1(names, func(n string) (io.ReadCloser, error) { return by[n].Open() })
		return h
	}
	hashMod := func(s string) string {
		h, _ := dirhash.Hash1([]string{"go.mod"}, func(string) (io.ReadCloser, error) { return io.NopCloser(strings.NewReader(s)), nil })
		return h
	}
	skey, vkey, err := note.GenerateKey(rand.Reader, "test.sum")
	if err != nil {
		t.Fatal(err)
	}
	ts := sumdb.NewTestServer(skey, func(path, vers string) ([]byte, error) {
		m, ok := mods[path+"@"+vers]
		if !ok {
			return nil, sumdb.ErrGONOSUMDB
		}
		return []byte(path + " " + vers + " " + hashZip(zips[path+"@"+vers]) + "\n" + path + " " + vers + "/go.mod " + hashMod(m.gomod) + "\n"), nil
	})
	sumSrv := httptest.NewServer(sumdb.NewServer(ts))
	t.Cleanup(sumSrv.Close)
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path, rest, _ := strings.Cut(strings.TrimPrefix(r.URL.Path, "/"), "/@")
		var versions []string
		for k := range mods {
			if p, v, _ := strings.Cut(k, "@"); p == path {
				versions = append(versions, v)
			}
		}
		sort.Strings(versions)
		switch {
		case rest == "latest" && len(versions) > 0:
			io.WriteString(w, `{"Version":"`+versions[len(versions)-1]+`"}`)
		case rest == "v/list" && len(versions) > 0:
			io.WriteString(w, strings.Join(versions, "\n")+"\n")
		case strings.HasSuffix(rest, ".mod"):
			v := strings.TrimSuffix(strings.TrimPrefix(rest, "v/"), ".mod")
			m, ok := mods[path+"@"+v]
			if !ok {
				http.NotFound(w, r)
				return
			}
			io.WriteString(w, m.gomod)
		case strings.HasSuffix(rest, ".zip"):
			v := strings.TrimSuffix(strings.TrimPrefix(rest, "v/"), ".zip")
			z, ok := zips[path+"@"+v]
			if !ok {
				http.NotFound(w, r)
				return
			}
			if e, ok := evil[path+"@"+v]; ok {
				z = e
			}
			w.Write(z)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(proxy.Close)
	return &Remote{Proxy: proxy.URL, SumURL: sumSrv.URL, Key: vkey, HTTP: http.DefaultClient}
}

var world = map[string]fakeMod{
	"example.com/a@v1.0.0":   {"module example.com/a\n\ngo 1.21\n\nrequire example.com/b v1.1.0\n", map[string]string{"sub/sub.go": "package sub\n\nfunc Hola() string { return \"Hola\" }\n"}},
	"example.com/b@v1.0.0":   {"module example.com/b\n\ngo 1.21\n", map[string]string{"b.go": "package b\n"}},
	"example.com/b@v1.1.0":   {"module example.com/b\n\ngo 1.21\n", map[string]string{"b.go": "package b\n"}},
	"example.com/b@v1.2.0":   {"module example.com/b\n\ngo 1.21\n\nretract v1.1.0 // tiene un error grave\n", map[string]string{"b.go": "package b\n"}},
	"example.com/c@v1.0.0":   {"module example.com/c\n\ngo 1.21\n\nrequire example.com/b v1.0.0\n", map[string]string{"c.go": "package c\n"}},
	"example.com/old@v1.0.0": {"module example.com/old\n\ngo 1.21\n", map[string]string{"old.go": "package old\n"}},
}

func TestTidyMVSAndVerifiedSums(t *testing.T) {
	r := fakeWorld(t, world, "")
	gomod := "module example.com/app\n\ngo 1.24\n\nrequire example.com/old v1.0.0\n"
	plan, err := Tidy(context.Background(), r, gomod, "", []string{"fmt", "example.com/a/sub", "example.com/c", "example.com/app/internal/x", "example.org/nada"})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Join(plan.BuildList, " ") != "example.com/a@v1.0.0 example.com/b@v1.1.0 example.com/c@v1.0.0" {
		t.Fatalf("MVS build list wrong: %v", plan.BuildList)
	}
	for _, want := range []string{"example.com/a v1.0.0\n", "example.com/c v1.0.0\n", "example.com/b v1.1.0 // indirect"} {
		if !strings.Contains(plan.GoMod, want) {
			t.Errorf("go.mod lacks %q:\n%s", want, plan.GoMod)
		}
	}
	if strings.Contains(plan.GoMod, "example.com/old") || len(plan.Removed) != 1 {
		t.Errorf("unused requirement must be removed: %+v", plan.Removed)
	}
	if len(plan.Unresolved) != 1 || plan.Unresolved[0] != "example.org/nada" {
		t.Errorf("unresolved import expected: %v", plan.Unresolved)
	}
	for _, want := range []string{"example.com/b v1.0.0/go.mod h1:", "example.com/b v1.1.0 h1:", "example.com/a v1.0.0 h1:"} {
		if !strings.Contains(plan.GoSum, want) {
			t.Errorf("go.sum lacks %q:\n%s", want, plan.GoSum)
		}
	}
	info, err := Parse(plan.GoMod, plan.GoSum)
	if err != nil || len(info.Problems) != 0 || len(info.Requires) != 3 {
		t.Fatalf("the tidy result should parse clean: %+v %v", info, err)
	}
}

func TestVersionsAndRetract(t *testing.T) {
	r := fakeWorld(t, world, "")
	vi, err := Versions(context.Background(), r, "example.com/b", "v1.1.0")
	if err != nil {
		t.Fatal(err)
	}
	if vi.Latest != "v1.2.0" || len(vi.Retracted) != 1 || vi.Retracted[0] != "v1.1.0" || vi.CurrentRetracted != "tiene un error grave" {
		t.Fatalf("retract not detected: %+v", vi)
	}
}

func TestDownloadVerifiesHash(t *testing.T) {
	r := fakeWorld(t, world, "")
	src, h, err := r.Download(context.Background(), "example.com/a", "v1.0.0")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(h, "h1:") || !strings.Contains(src["example.com/a/sub"]["sub.go"], "func Hola") {
		t.Fatalf("download wrong: %v %v", h, src)
	}
	bad := fakeWorld(t, world, "example.com/a@v1.0.0")
	if _, _, err := bad.Download(context.Background(), "example.com/a", "v1.0.0"); err == nil || !strings.Contains(err.Error(), "SEGURIDAD") {
		t.Fatalf("a tampered zip must be rejected, got %v", err)
	}
}

func TestInitParseAndSetRequire(t *testing.T) {
	if _, err := Init("no valido!", ""); err == nil {
		t.Fatal("invalid module path accepted")
	}
	m, err := Init("example.com/mi-app", "1.24")
	if err != nil || m != "module example.com/mi-app\n\ngo 1.24\n" {
		t.Fatalf("go mod init wrong: %q %v", m, err)
	}
	out, diff, err := SetRequire(m, "example.com/a", "v1.0.0", false)
	if err != nil || !strings.Contains(out, "require example.com/a v1.0.0") || !strings.Contains(diff, "+require example.com/a v1.0.0") {
		t.Fatalf("require not added: %q %q %v", out, diff, err)
	}
	info, _ := Parse(out, "")
	if info.Requires[0].Status != "sin go.sum" || len(info.Problems) != 1 {
		t.Fatalf("missing go.sum must be a problem: %+v", info)
	}
}

// The checksum database key must be exactly the one the go command ships (cmd/go/internal/modfetch/key.go).
func TestSumKeyMatchesGoCommand(t *testing.T) {
	src, err := os.ReadFile(filepath.Join(runtime.GOROOT(), "src", "cmd", "go", "internal", "modfetch", "key.go"))
	if err != nil {
		t.Skip("Go source not available: ", err)
	}
	if !strings.Contains(string(src), `"`+SumKey+`"`) {
		t.Fatalf("SumKey differs from cmd/go's: %s", SumKey)
	}
	if _, err := note.NewVerifier(SumKey); err != nil {
		t.Fatal(err)
	}
}
