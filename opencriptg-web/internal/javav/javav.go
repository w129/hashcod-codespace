// Package javav ejecuta el verificador Java embebido (JDK 11+ y ZXing 3.5.3) si hay Java instalado.
package javav

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

type Java struct {
	Available bool   `json:"available"`
	Version   string `json:"version,omitempty"`
	jar       string
	data      []byte
}

var (
	once sync.Once
	jv   Java
)

// Detect escribe el JAR en dir y comprueba que Java lo ejecuta (una vez por proceso).
func Detect(dir string, jar []byte) Java {
	once.Do(func() {
		if _, err := exec.LookPath("java"); err != nil || len(jar) == 0 {
			return
		}
		if err := os.MkdirAll(dir, 0700); err != nil {
			return
		}
		p := filepath.Join(dir, "opencriptg-java-verifier.jar")
		if old, err := os.ReadFile(p); err != nil || !bytes.Equal(old, jar) {
			if os.WriteFile(p, jar, 0600) != nil {
				return
			}
		}
		j := Java{jar: p, data: jar}
		r, err := j.run("selftest\n")
		if err != nil || r["ok"] != true {
			return
		}
		j.Available = true
		j.Version, _ = r["java"].(string)
		jv = j
	})
	return jv
}

func (j Java) run(stdin string) (map[string]any, error) {
	if j.jar == "" {
		return nil, errors.New("Java no disponible")
	}
	if _, err := os.Stat(j.jar); err != nil && len(j.data) > 0 { // la carpeta pudo borrarse: se vuelve a escribir
		if os.MkdirAll(filepath.Dir(j.jar), 0700) != nil || os.WriteFile(j.jar, j.data, 0600) != nil {
			return nil, errors.New("no se pudo preparar el verificador Java")
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "java", "-Xshare:auto", "-jar", j.jar)
	cmd.Stdin = strings.NewReader(stdin)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		return nil, errors.New("java: " + err.Error())
	}
	// La JVM puede anteponer avisos («Picked up …»); el resultado es la última línea.
	lines := strings.Split(strings.TrimSpace(string(out)), "\n")
	var r map[string]any
	if err := json.Unmarshal([]byte(lines[len(lines)-1]), &r); err != nil {
		return nil, errors.New("java: salida no válida")
	}
	if e, ok := r["error"].(string); ok {
		return r, errors.New("java: " + e)
	}
	return r, nil
}

// DecodeQR lee un PNG con ZXing.
func (j Java) DecodeQR(png []byte) (text string, ecl string, err error) {
	r, err := j.run("qr\n" + base64.StdEncoding.EncodeToString(png) + "\n")
	if err != nil {
		return "", "", err
	}
	t, _ := r["text"].(string)
	e, _ := r["ecl"].(string)
	return t, e, nil
}

// BatchStats recalcula χ² y duplicados de un lote.
func (j Java) BatchStats(alphabet string, bodies []string) (chi2 float64, dupes int, err error) {
	var sb strings.Builder
	sb.WriteString("batch\n" + base64.StdEncoding.EncodeToString([]byte(alphabet)) + "\n")
	for _, b := range bodies {
		sb.WriteString(base64.StdEncoding.EncodeToString([]byte(b)) + "\n")
	}
	r, err := j.run(sb.String())
	if err != nil {
		return 0, 0, err
	}
	c, _ := r["chi2"].(float64)
	d, _ := r["dupes"].(float64)
	return c, int(d), nil
}

// Scanned es un código leído por ZXing.
type Scanned struct {
	Format string `json:"format"`
	Text   string `json:"text"`
}

// Scan lee todos los QR y Code 128 de una imagen con ZXing.
func (j Java) Scan(img []byte) ([]Scanned, error) {
	r, err := j.run("scan\n" + base64.StdEncoding.EncodeToString(img) + "\n")
	if err != nil {
		return nil, err
	}
	var out []Scanned
	list, _ := r["found"].([]any)
	for _, x := range list {
		m, _ := x.(map[string]any)
		f, _ := m["format"].(string)
		t, _ := m["text"].(string)
		out = append(out, Scanned{f, t})
	}
	return out, nil
}
