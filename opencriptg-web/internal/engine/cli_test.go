package engine

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// La consola, apta para agentes y scripts (patrones de cli-for-agents, github.com/cursor/plugins, MIT).

func TestCLIHelpPerCommandWithExamples(t *testing.T) {
	e, _ := New(t.TempDir())
	for _, in := range []string{"ocg gen --help", "ocg gen -h", "ocg help gen"} {
		r := e.Execute(in)
		if !r.OK || !strings.Contains(r.Output, "Ejemplos:") || !strings.Contains(r.Output, "ocg gen sha256") {
			t.Fatalf("%q: ayuda del comando sin ejemplos: %q", in, r.Output)
		}
	}
	if r := e.Execute("help"); !strings.Contains(r.Output, "--help") || !strings.Contains(r.Output, "--json") || !strings.Contains(r.Output, "--dry-run") {
		t.Fatalf("la ayuda general no explica las opciones: %q", r.Output)
	}
}

func TestCLIErrorsSayWhatIsMissingWithAnExample(t *testing.T) {
	e, _ := New(t.TempDir())
	r := e.Execute("ocg gen")
	if r.OK || !strings.Contains(r.Output, "Uso:") || !strings.Contains(r.Output, "Ejemplo:") || !strings.Contains(r.Output, "ocg gen sha256") {
		t.Fatalf("error sin uso ni ejemplo: %q", r.Output)
	}
	if r := e.Execute("ocg hsah sha256 x"); r.OK || !strings.Contains(r.Output, "¿Quisiste decir «ocg hash»?") {
		t.Fatalf("sin sugerencia: %q", r.Output)
	}
	if r := e.Execute("gen sha256 demo"); r.OK || !strings.Contains(r.Output, "«ocg gen sha256 demo»") {
		t.Fatalf("sin sugerencia del prefijo ocg: %q", r.Output)
	}
}

func TestCLIDryRunWritesNothing(t *testing.T) {
	root := t.TempDir()
	e, _ := New(root)
	r := e.Execute("ocg gen sha256 demo --dry-run")
	if !r.OK || r.Changed || !strings.Contains(r.Output, "Simulación") || !strings.Contains(r.Output, "codes/hash/demo.coffee") {
		t.Fatalf("simulación de gen: %+v", r)
	}
	if _, err := os.Stat(filepath.Join(root, "codes", "hash", "demo.coffee")); err == nil {
		t.Fatal("--dry-run creó el archivo")
	}
	if r := e.Execute("ocg gen nope demo --dry-run"); r.OK {
		t.Fatal("la simulación tiene que validar igual que la ejecución real")
	}
	if r := e.Execute("ocg keygen ed25519 --dry-run"); !r.OK || r.Changed {
		t.Fatalf("simulación de keygen: %+v", r)
	}
	if _, err := os.Stat(filepath.Join(root, ".ocg-keys", "ed25519-private.key")); err == nil {
		t.Fatal("--dry-run generó la clave")
	}
	if r := e.Execute("ocg variables set API_URL https://x.example --dry-run"); !r.OK || r.Changed {
		t.Fatalf("simulación de variables: %+v", r)
	}
	if _, err := os.Stat(filepath.Join(root, ".ocg-variables.json")); err == nil || len(e.Vars) != 0 {
		t.Fatal("--dry-run guardó la variable")
	}
	e.Execute("ocg gen sha256 real")
	for _, in := range []string{"ocg seal codes/hash/real.coffee --dry-run", "ocg sign codes/hash/real.coffee --dry-run"} {
		r := e.Execute(in)
		if strings.HasPrefix(in, "ocg sign") {
			if r.OK || !strings.Contains(r.Output, "ocg keygen ed25519") {
				t.Fatalf("%q sin clave tiene que decir cómo crearla: %q", in, r.Output)
			}
			continue
		}
		if !r.OK || r.Changed {
			t.Fatalf("%q: %+v", in, r)
		}
	}
	if _, err := os.Stat(filepath.Join(root, "codes", "hash", "real.coffee.proof.json")); err == nil {
		t.Fatal("--dry-run escribió el registro de integridad")
	}
	if r := e.Execute("ocg hash sha256 abc --dry-run"); !r.OK || !strings.Contains(r.Output, "ba7816bf") {
		t.Fatalf("un comando que solo lee se ejecuta igual con --dry-run: %q", r.Output)
	}
}

func TestCLIJSONOutput(t *testing.T) {
	e, _ := New(t.TempDir())
	var j struct {
		OK      bool           `json:"ok"`
		Command string         `json:"command"`
		Output  string         `json:"output"`
		Path    string         `json:"path"`
		DryRun  bool           `json:"dryRun"`
		Data    map[string]any `json:"data"`
	}
	r := e.Execute("ocg hash sha256 abc --json")
	if err := json.Unmarshal([]byte(r.Output), &j); err != nil || !j.OK || j.Command != "hash" || j.Data["value"] != "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" {
		t.Fatalf("--json de hash: %v %q", err, r.Output)
	}
	r = e.Execute("ocg gen sha256 demo --json")
	if json.Unmarshal([]byte(r.Output), &j) != nil || !j.OK || j.Path != "codes/hash/demo.coffee" {
		t.Fatalf("--json de gen: %q", r.Output)
	}
	r = e.Execute("ocg list --json")
	if json.Unmarshal([]byte(r.Output), &j) != nil || len(j.Data["files"].([]any)) != 1 {
		t.Fatalf("--json de list: %q", r.Output)
	}
	r = e.Execute("ocg catalog hash --json")
	if json.Unmarshal([]byte(r.Output), &j) != nil || len(j.Data["entries"].([]any)) < 2 {
		t.Fatalf("--json de catalog: %q", r.Output)
	}
	r = e.Execute("ocg gen --json")
	if json.Unmarshal([]byte(r.Output), &j) != nil || j.OK || !strings.Contains(j.Output, "Ejemplo:") {
		t.Fatalf("--json de un error: %q", r.Output)
	}
	// «--» termina las opciones: lo que sigue es texto, aunque empiece por guiones
	if r := e.Execute("ocg hash sha256 -- --json"); !r.OK || strings.HasPrefix(r.Output, "{") || len(strings.TrimSpace(r.Output)) != 64 {
		t.Fatalf("«--» no protegió el texto: %q", r.Output)
	}
}
