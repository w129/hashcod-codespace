package main

// La sincronización en los dos sentidos contra un servidor HTTPS de verdad (httptest con TLS) que imita el protocolo de GitDock.
// La prueba contra el Hashcod real (router.php) está en tests/test_gitdock_client.js.

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"testing"
)

type fakeServer struct {
	mu    sync.Mutex
	token string
	res   map[string]map[string]string // id → title, body
	calls []string
}

func (f *fakeServer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, r.Method+" "+r.URL.Path)
	w.Header().Set("Content-Type", "application/json")
	if r.URL.Path == "/gitdock/api/health" {
		json.NewEncoder(w).Encode(map[string]any{"status": "ok"})
		return
	}
	if r.Header.Get("Authorization") != "Bearer "+f.token {
		w.WriteHeader(401)
		w.Write([]byte(`{"detail":{"error":"unauthorized"}}`))
		return
	}
	id := strings.TrimPrefix(r.URL.Path, "/gitdock/api/resources/")
	switch {
	case r.URL.Path == "/gitdock/api/resources":
		items := []map[string]string{}
		for id, x := range f.res {
			items = append(items, map[string]string{"id": id, "title": x["title"], "sha256": sum(x["body"]), "updated_at": "2026-12-05T00:00:00Z"})
		}
		json.NewEncoder(w).Encode(map[string]any{"items": items})
	case r.Method == "GET":
		x, ok := f.res[id]
		if !ok {
			w.WriteHeader(404)
			w.Write([]byte(`{"error":"not_found"}`))
			return
		}
		json.NewEncoder(w).Encode(map[string]any{"frontmatter": map[string]string{"id": id, "title": x["title"], "sha256": sum(x["body"])}, "body": x["body"]})
	case r.Method == "PUT":
		var in map[string]any
		json.NewDecoder(r.Body).Decode(&in)
		f.res[id] = map[string]string{"title": in["title"].(string), "body": lf(in["body"].(string))}
		json.NewEncoder(w).Encode(map[string]any{"status": "updated", "sha256": sum(in["body"].(string))})
	case r.Method == "DELETE":
		if _, ok := f.res[id]; !ok {
			w.WriteHeader(404)
			return
		}
		delete(f.res, id)
		json.NewEncoder(w).Encode(map[string]any{"status": "deleted"})
	}
}

func (f *fakeServer) body(id string) string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.res[id]["body"]
}
func (f *fakeServer) has(id string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	_, ok := f.res[id]
	return ok
}

func setup(t *testing.T) (*fakeServer, *api, string) {
	f := &fakeServer{token: "gdk_" + strings.Repeat("x", 43), res: map[string]map[string]string{}}
	srv := httptest.NewTLSServer(f)
	t.Cleanup(srv.Close)
	a, err := newAPI(srv.URL+"/gitdock", f.token)
	if err != nil {
		t.Fatal(err)
	}
	a.hc = srv.Client()
	return f, a, t.TempDir()
}

func write(t *testing.T, dir, name, body string) {
	if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}
func read(t *testing.T, dir, name string) string {
	b, err := os.ReadFile(filepath.Join(dir, name))
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}
func exists(dir, name string) bool { _, err := os.Stat(filepath.Join(dir, name)); return err == nil }

func mustSync(t *testing.T, a *api, dir string) report {
	t.Helper()
	r, err := syncOnce(a, dir)
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func TestSlugAndTitle(t *testing.T) {
	for in, want := range map[string]string{"Plan de Lanzamiento.md": "plan-de-lanzamiento", "Guía Ñandú.md": "guia-nandu", "ñ.md": "recurso-n", "skill.md": "skill", "--A--.markdown": "a" + "", "Notas_2026 (v2).md": "notas-2026-v2"} {
		got := slug(in)
		if in == "--A--.markdown" {
			want = "recurso-a"
		}
		if got != want {
			t.Errorf("slug(%q) = %q, quería %q", in, got, want)
		}
	}
	if s := slug(strings.Repeat("a", 100) + ".md"); len(s) != 80 {
		t.Errorf("slug largo: %d", len(s))
	}
	cases := map[string][2]string{
		"front": {"x.md", "---\r\nName: Guía de GitDock\r\n---\r\n\n# Otro"},
		"head":  {"x.md", "intro\n\n## Título dos ##\n"},
		"file":  {"Mis notas.md", "sin títulos"},
	}
	want := map[string]string{"front": "Guía de GitDock", "head": "Título dos", "file": "Mis notas"}
	for k, c := range cases {
		if got := title(c[0], c[1]); got != want[k] {
			t.Errorf("title %s = %q", k, got)
		}
	}
}

func TestCleanBaseOnlyHTTPS(t *testing.T) {
	for _, bad := range []string{"http://hashcodcodespace.dev/gitdock", "ftp://x", "hashcodcodespace.dev", "https://u:p@x.dev", "https://x.dev/?a=1"} {
		if _, err := cleanBase(bad); err == nil {
			t.Errorf("aceptó %q", bad)
		}
	}
	if b, err := cleanBase(" https://hashcodcodespace.dev/gitdock/ "); err != nil || b != "https://hashcodcodespace.dev/gitdock" {
		t.Errorf("%q %v", b, err)
	}
}

func TestSyncBothWays(t *testing.T) {
	f, a, dir := setup(t)

	// primera vez: lo de cada lado pasa al otro, nada se borra
	write(t, dir, "Local Uno.md", "# Local uno\r\nhola\r\n")
	write(t, dir, "notas.txt", "no es markdown")
	f.res["remoto-uno"] = map[string]string{"title": "Remoto uno", "body": "# Remoto\n\nde Hashcod"}
	r := mustSync(t, a, dir)
	if len(r.Uploaded) != 1 || len(r.Downloaded) != 1 || f.body("local-uno") != "# Local uno\nhola\n" || read(t, dir, "remoto-uno.md") != "# Remoto\n\nde Hashcod" {
		t.Fatalf("primera: %+v", r)
	}
	if f.res["local-uno"]["title"] != "Local uno" || f.has("notas") {
		t.Fatal("título o .txt")
	}
	if r = mustSync(t, a, dir); r.changed() || r.Same != 2 {
		t.Fatalf("segunda pasada debía quedar igual: %+v", r)
	}

	// cambia aquí → sube; cambia allá → baja
	write(t, dir, "Local Uno.md", "# Local uno\nv2")
	f.mu.Lock()
	f.res["remoto-uno"]["body"] = "# Remoto\n\nv2 desde gitdock"
	f.mu.Unlock()
	r = mustSync(t, a, dir)
	if len(r.Uploaded) != 1 || len(r.Downloaded) != 1 || f.body("local-uno") != "# Local uno\nv2" || read(t, dir, "remoto-uno.md") != "# Remoto\n\nv2 desde gitdock" {
		t.Fatalf("cambios: %+v", r)
	}
	// el archivo bajado conserva su nombre local
	if !exists(dir, "Local Uno.md") || exists(dir, "local-uno.md") {
		t.Fatal("el nombre local cambió")
	}

	// conflicto: los dos cambian → gana este equipo y la versión remota queda guardada
	write(t, dir, "Local Uno.md", "# Local uno\nv3 aquí")
	f.mu.Lock()
	f.res["local-uno"]["body"] = "# Local uno\nv3 allá"
	f.mu.Unlock()
	r = mustSync(t, a, dir)
	if len(r.Conflicts) != 1 || f.body("local-uno") != "# Local uno\nv3 aquí" {
		t.Fatalf("conflicto: %+v", r)
	}
	copies, _ := filepath.Glob(filepath.Join(dir, ".gitdock", "conflictos", "local-uno-remoto-*.md"))
	if len(copies) != 1 || read(t, filepath.Dir(copies[0]), filepath.Base(copies[0])) != "# Local uno\nv3 allá" {
		t.Fatalf("copia del conflicto: %v", copies)
	}

	// borrado aquí → se borra allá; borrado allá → se borra aquí
	os.Remove(filepath.Join(dir, "Local Uno.md"))
	f.mu.Lock()
	delete(f.res, "remoto-uno")
	f.mu.Unlock()
	r = mustSync(t, a, dir)
	if len(r.DeletedThere) != 1 || len(r.DeletedHere) != 1 || f.has("local-uno") || exists(dir, "remoto-uno.md") {
		t.Fatalf("borrados: %+v", r)
	}

	// borrado aquí pero cambiado allá → no se pierde: vuelve a bajar
	f.res["vuelve"] = map[string]string{"title": "Vuelve", "body": "a"}
	mustSync(t, a, dir)
	os.Remove(filepath.Join(dir, "vuelve.md"))
	f.mu.Lock()
	f.res["vuelve"]["body"] = "b (editado en Hashcod)"
	f.mu.Unlock()
	r = mustSync(t, a, dir)
	if len(r.Downloaded) != 1 || read(t, dir, "vuelve.md") != "b (editado en Hashcod)" {
		t.Fatalf("borrado aquí y cambiado allá: %+v", r)
	}
}

func TestSyncSkipsAndAuth(t *testing.T) {
	f, a, dir := setup(t)
	write(t, dir, "grande.md", strings.Repeat("x", maxBody+1))
	write(t, dir, "Doble.md", "uno")
	write(t, dir, "doble.md", "dos")
	r := mustSync(t, a, dir)
	sort.Strings(r.Skipped)
	if len(r.Skipped) != 2 || !strings.Contains(strings.Join(r.Skipped, "|"), "256 KB") || !strings.Contains(strings.Join(r.Skipped, "|"), "mismo id") || f.has("grande") {
		t.Fatalf("omitidos: %+v", r)
	}
	a.token = "gdk_otro"
	if _, err := syncOnce(a, dir); err != errAuth {
		t.Fatalf("token malo: %v", err)
	}
}

func TestConfigRoundTrip(t *testing.T) {
	t.Setenv("GITDOCK_CONFIG_DIR", t.TempDir())
	if _, _, err := loadConfig(); err != errNoConfig {
		t.Fatal(err)
	}
	tok := "gdk_" + strings.Repeat("Z", 43)
	if err := saveConfig(&config{URL: "https://hashcodcodespace.dev/gitdock", Folder: "C:/x"}, tok); err != nil {
		t.Fatal(err)
	}
	c, got, err := loadConfig()
	if err != nil || got != tok || c.Prefix != tok[:9] {
		t.Fatalf("%v %q", err, got)
	}
	p, _ := configPath()
	raw, _ := os.ReadFile(p)
	if c.Scheme == "dpapi" && strings.Contains(string(raw), tok) {
		t.Fatal("con DPAPI el token no puede quedar en claro")
	}
}
