package eoc

// Verificación cruzada Go ↔ Python. Si hay un Python 3 en el equipo, cada resultado de EOC se
// recalcula con ocg_eoc.py (implementación independiente) y se compara. Sin Python, Go sigue
// funcionando y la interfaz indica que la verificación cruzada no está disponible.

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

//go:embed ocg_eoc.py
var pyScript []byte

type Python struct {
	Available bool   `json:"available"`
	Version   string `json:"version"`
	cmd       []string
	script    string
}

var (
	pyOnce sync.Once
	py     Python
)

// DetectPython busca un intérprete (py -3, python, python3) y deja el script listo en dir.
func DetectPython(dir string) Python {
	pyOnce.Do(func() {
		cands := [][]string{{"python3"}, {"python"}}
		if runtime.GOOS == "windows" {
			cands = [][]string{{"py", "-3"}, {"python"}, {"python3"}}
		}
		for _, c := range cands {
			ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
			out, err := exec.CommandContext(ctx, c[0], append(c[1:], "--version")...).CombinedOutput()
			cancel()
			v := strings.TrimSpace(string(out))
			if err == nil && strings.HasPrefix(v, "Python 3") {
				if err := os.MkdirAll(dir, 0700); err != nil {
					return
				}
				p := filepath.Join(dir, "ocg_eoc.py")
				if err := os.WriteFile(p, pyScript, 0600); err != nil {
					return
				}
				py = Python{Available: true, Version: strings.TrimPrefix(v, "Python "), cmd: c, script: p}
				return
			}
		}
	})
	return py
}

func (p Python) run(req map[string]any) (map[string]any, error) {
	return p.runScript(p.script, req)
}

// RunEmbedded ejecuta otro script embebido (p. ej. ocg_dvc.py) junto a ocg_eoc.py.
func (p Python) RunEmbedded(name string, script []byte, req map[string]any) (map[string]any, error) {
	if !p.Available {
		return nil, fmt.Errorf("python no disponible")
	}
	path := filepath.Join(filepath.Dir(p.script), filepath.Base(name))
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return nil, err
	}
	if old, err := os.ReadFile(path); err != nil || !bytes.Equal(old, script) {
		if err := os.WriteFile(path, script, 0600); err != nil {
			return nil, err
		}
	}
	return p.runScript(path, req)
}

func (p Python) runScript(script string, req map[string]any) (map[string]any, error) {
	if !p.Available {
		return nil, fmt.Errorf("python no disponible")
	}
	in, _ := json.Marshal(req)
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, p.cmd[0], append(p.cmd[1:], "-I", script)...)
	cmd.Stdin = bytes.NewReader(in)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		return nil, fmt.Errorf("python: %v %s", err, strings.TrimSpace(stderr.String()))
	}
	var res map[string]any
	if err := json.Unmarshal(out, &res); err != nil {
		return nil, fmt.Errorf("python: salida no válida")
	}
	return res, nil
}

type Verification struct {
	Engine   string   `json:"engine"`
	Python   string   `json:"python,omitempty"`
	Verified bool     `json:"verified"`
	Checked  []string `json:"checked,omitempty"`
	Mismatch []string `json:"mismatch,omitempty"`
	Error    string   `json:"error,omitempty"`
}

func num(v any) float64 {
	switch x := v.(type) {
	case float64:
		return x
	case bool:
		if x {
			return 1
		}
	}
	return math.NaN()
}

// Verify recalcula en Python y compara los campos indicados (números con tolerancia 1e-5).
func (p Python) Verify(req map[string]any, goResult any, keys []string) Verification {
	v := Verification{Engine: "Go"}
	if !p.Available {
		v.Error = "Python 3 no detectado: verificación cruzada no disponible"
		return v
	}
	v.Python = p.Version
	pr, err := p.run(req)
	if err != nil {
		v.Error = err.Error()
		return v
	}
	gb, _ := json.Marshal(goResult)
	var g map[string]any
	_ = json.Unmarshal(gb, &g)
	for _, k := range keys {
		gv, pv := g[k], pr[k]
		same := false
		switch gx := gv.(type) {
		case string:
			ps, _ := pv.(string)
			same = strings.EqualFold(gx, ps)
		case float64, bool:
			a, b := num(gv), num(pv)
			same = math.Abs(a-b) <= 1e-5*math.Max(1, math.Abs(a))
		default:
			ja, _ := json.Marshal(gv)
			jb, _ := json.Marshal(pv)
			same = bytes.Equal(ja, jb)
		}
		if same {
			v.Checked = append(v.Checked, k)
		} else {
			v.Mismatch = append(v.Mismatch, k)
		}
	}
	v.Verified = len(v.Mismatch) == 0 && len(v.Checked) > 0
	return v
}
