package gomod

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"

	"golang.org/x/mod/modfile"
	"golang.org/x/mod/module"
	"golang.org/x/mod/semver"
	"golang.org/x/mod/sumdb"
	"golang.org/x/mod/sumdb/dirhash"
)

// SumKey is the public key of sum.golang.org (the value cmd/go ships).
const SumKey = "sum.golang.org+033de0ae+Ac4zctda0e5eza+HJyk9SxEdh+s3Ux18htTTAD8OuAn8"

// Remote talks to a module proxy and a checksum database.
type Remote struct {
	Proxy  string // https://proxy.golang.org
	SumURL string // https://sum.golang.org
	Key    string // verifier key of the checksum database
	HTTP   *http.Client

	once   sync.Once
	client *sumdb.Client
	ops    *sumOps
	mods   sync.Map // path@version → []byte go.mod
}

// NewRemote uses the public Go proxy and checksum database.
func NewRemote() *Remote {
	return &Remote{Proxy: "https://proxy.golang.org", SumURL: "https://sum.golang.org", Key: SumKey, HTTP: &http.Client{Timeout: 60 * time.Second}}
}

// ErrNotFound is returned when the proxy has no such module or version.
var ErrNotFound = errors.New("no encontrado en el proxy de módulos")

func (r *Remote) get(ctx context.Context, url string, limit int64) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", url, nil)
	if err != nil {
		return nil, err
	}
	resp, err := r.HTTP.Do(req)
	if err != nil {
		return nil, fmt.Errorf("sin conexión con %s: %v", hostOf(url), err)
	}
	defer resp.Body.Close()
	if resp.StatusCode == 404 || resp.StatusCode == 410 {
		return nil, ErrNotFound
	}
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("%s respondió %d", hostOf(url), resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, fmt.Errorf("respuesta demasiado grande de %s (más de %d MB)", hostOf(url), limit>>20)
	}
	return data, nil
}

func hostOf(u string) string {
	u = strings.TrimPrefix(strings.TrimPrefix(u, "https://"), "http://")
	h, _, _ := strings.Cut(u, "/")
	return h
}

func (r *Remote) modURL(path, rest string) (string, error) {
	esc, err := module.EscapePath(path)
	if err != nil {
		return "", err
	}
	return r.Proxy + "/" + esc + "/@" + rest, nil
}

// Latest returns the latest version of a module (proxy @latest).
func (r *Remote) Latest(ctx context.Context, path string) (string, error) {
	u, err := r.modURL(path, "latest")
	if err != nil {
		return "", err
	}
	data, err := r.get(ctx, u, 1<<20)
	if err != nil {
		return "", err
	}
	var info struct{ Version string }
	if err := json.Unmarshal(data, &info); err != nil {
		return "", err
	}
	return info.Version, nil
}

// Versions lists the tagged versions of a module, newest first.
func (r *Remote) Versions(ctx context.Context, path string) ([]string, error) {
	u, err := r.modURL(path, "v/list")
	if err != nil {
		return nil, err
	}
	data, err := r.get(ctx, u, 4<<20)
	if err != nil {
		return nil, err
	}
	var out []string
	for _, l := range strings.Fields(string(data)) {
		if semver.IsValid(l) {
			out = append(out, l)
		}
	}
	sort.Slice(out, func(i, j int) bool { return semver.Compare(out[i], out[j]) > 0 })
	return out, nil
}

// GoMod returns a module version's go.mod, verified against the checksum database.
func (r *Remote) GoMod(ctx context.Context, path, version string) ([]byte, error) {
	key := path + "@" + version
	if v, ok := r.mods.Load(key); ok {
		return v.([]byte), nil
	}
	esc, err := module.EscapeVersion(version)
	if err != nil {
		return nil, err
	}
	u, err := r.modURL(path, "v/"+esc+".mod")
	if err != nil {
		return nil, err
	}
	data, err := r.get(ctx, u, 4<<20)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", key, err)
	}
	h, err := dirhash.Hash1([]string{"go.mod"}, func(string) (io.ReadCloser, error) { return io.NopCloser(bytes.NewReader(data)), nil })
	if err != nil {
		return nil, err
	}
	want, err := r.Lookup(path, version+"/go.mod")
	if err != nil {
		return nil, err
	}
	if h != want {
		return nil, fmt.Errorf("SEGURIDAD: el go.mod de %s no coincide con la base de sumas (%s ≠ %s)", key, h, want)
	}
	r.mods.Store(key, data)
	return data, nil
}

// Lookup returns the verified hash of path@version (version may end in /go.mod) from the checksum database.
func (r *Remote) Lookup(path, version string) (string, error) {
	r.once.Do(func() {
		r.ops = &sumOps{r: r, config: map[string][]byte{"key": []byte(r.Key)}, cache: map[string][]byte{}}
		r.client = sumdb.NewClient(r.ops)
	})
	lines, err := r.client.Lookup(path, version)
	if err != nil {
		if r.ops.security != "" {
			return "", fmt.Errorf("SEGURIDAD: la base de sumas no es coherente: %s", r.ops.security)
		}
		return "", fmt.Errorf("base de sumas: %v", err)
	}
	prefix := path + " " + version + " "
	for _, l := range lines {
		if strings.HasPrefix(l, prefix) {
			return strings.TrimPrefix(l, prefix), nil
		}
	}
	return "", fmt.Errorf("la base de sumas no tiene %s@%s", path, version)
}

// Download fetches a module zip, verifies its hash against the checksum database and returns the Go source by package import
// path (path/dir → file name → content), plus the verified hash. Tests, testdata and vendor are left out; limits keep the browser safe.
func (r *Remote) Download(ctx context.Context, path, version string) (map[string]map[string]string, string, error) {
	esc, err := module.EscapeVersion(version)
	if err != nil {
		return nil, "", err
	}
	u, err := r.modURL(path, "v/"+esc+".zip")
	if err != nil {
		return nil, "", err
	}
	data, err := r.get(ctx, u, 64<<20)
	if err != nil {
		return nil, "", fmt.Errorf("%s@%s: %w", path, version, err)
	}
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, "", err
	}
	var names []string
	byName := map[string]*zip.File{}
	for _, f := range zr.File {
		names = append(names, f.Name)
		byName[f.Name] = f
	}
	h, err := dirhash.Hash1(names, func(n string) (io.ReadCloser, error) { return byName[n].Open() })
	if err != nil {
		return nil, "", err
	}
	want, err := r.Lookup(path, version)
	if err != nil {
		return nil, "", err
	}
	if h != want {
		return nil, "", fmt.Errorf("SEGURIDAD: el zip de %s@%s no coincide con la base de sumas", path, version)
	}
	prefix := path + "@" + version + "/"
	out := map[string]map[string]string{}
	var total int
	for _, f := range zr.File {
		rel := strings.TrimPrefix(f.Name, prefix)
		if !strings.HasSuffix(rel, ".go") || strings.HasSuffix(rel, "_test.go") || strings.Contains("/"+rel, "/testdata/") || strings.Contains("/"+rel, "/vendor/") || strings.Contains("/"+rel, "/internal/testenv/") {
			continue
		}
		dir, file := "", rel
		if i := strings.LastIndex(rel, "/"); i >= 0 {
			dir, file = rel[:i], rel[i+1:]
		}
		imp := path
		if dir != "" {
			imp += "/" + dir
		}
		rc, err := f.Open()
		if err != nil {
			return nil, "", err
		}
		b, err := io.ReadAll(io.LimitReader(rc, 4<<20))
		rc.Close()
		if err != nil {
			return nil, "", err
		}
		total += len(b)
		if total > 48<<20 {
			return nil, "", fmt.Errorf("%s@%s tiene demasiado código para el navegador (más de 48 MB)", path, version)
		}
		if out[imp] == nil {
			out[imp] = map[string]string{}
		}
		out[imp][file] = string(b)
	}
	return out, h, nil
}

// sumOps implements sumdb.ClientOps in memory over HTTP.
type sumOps struct {
	r        *Remote
	mu       sync.Mutex
	config   map[string][]byte
	cache    map[string][]byte
	security string
}

func (o *sumOps) ReadRemote(path string) ([]byte, error) {
	return o.r.get(context.Background(), o.r.SumURL+path, 8<<20)
}
func (o *sumOps) ReadConfig(file string) ([]byte, error) {
	o.mu.Lock()
	defer o.mu.Unlock()
	return o.config[file], nil
}
func (o *sumOps) WriteConfig(file string, old, new []byte) error {
	o.mu.Lock()
	defer o.mu.Unlock()
	if !bytes.Equal(o.config[file], old) {
		return sumdb.ErrWriteConflict
	}
	o.config[file] = new
	return nil
}
func (o *sumOps) ReadCache(file string) ([]byte, error) {
	o.mu.Lock()
	defer o.mu.Unlock()
	if b, ok := o.cache[file]; ok {
		return b, nil
	}
	return nil, errors.New("no en caché")
}
func (o *sumOps) WriteCache(file string, data []byte) {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.cache[file] = data
}
func (o *sumOps) Log(string) {}
func (o *sumOps) SecurityError(msg string) {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.security = msg
}

// requirementsOf parses a verified go.mod into its requirements (excluding nothing; replace directives of dependencies are
// ignored, as the go command does).
func requirementsOf(data []byte) ([]module.Version, error) {
	f, err := modfile.ParseLax("go.mod", data, nil)
	if err != nil {
		return nil, err
	}
	var out []module.Version
	for _, r := range f.Require {
		out = append(out, r.Mod)
	}
	return out, nil
}

// retractions returns the retract directives of a go.mod.
func retractions(data []byte) []*modfile.Retract {
	f, err := modfile.ParseLax("go.mod", data, nil)
	if err != nil {
		return nil
	}
	return f.Retract
}
