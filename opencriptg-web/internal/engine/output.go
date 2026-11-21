package engine

// Comando "cr in (ruta)": carpeta de salida externa donde se guarda una copia
// de cada código CoffeeScript generado. La ruta se recuerda en .ocg-output.json.

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
)

const outputConfig = ".ocg-output.json"

var winEnv = regexp.MustCompile(`%([A-Za-z_][A-Za-z0-9_()]*)%`)

func (e *Engine) loadOutput() {
	b, err := os.ReadFile(filepath.Join(e.Root, outputConfig))
	if err != nil {
		return
	}
	var c struct {
		Dir string `json:"dir"`
	}
	if json.Unmarshal(b, &c) == nil && c.Dir != "" {
		if st, err := os.Stat(c.Dir); err == nil && st.IsDir() {
			e.OutDir = c.Dir
		}
	}
}

func (e *Engine) saveOutput() error {
	b, _ := json.MarshalIndent(map[string]string{"dir": e.OutDir}, "", "  ")
	return os.WriteFile(filepath.Join(e.Root, outputConfig), b, 0600)
}

// resolveOutputDir interpreta la ruta escrita por el usuario: admite paréntesis,
// comillas, ~, %VARIABLE% (Windows) y $VARIABLE. Las rutas relativas cuelgan de la
// carpeta personal del usuario.
func resolveOutputDir(raw string) (string, error) {
	p := strings.TrimSpace(raw)
	if strings.HasPrefix(p, "(") && strings.HasSuffix(p, ")") {
		p = strings.TrimSpace(p[1 : len(p)-1])
	}
	if len(p) >= 2 && (p[0] == '"' && p[len(p)-1] == '"' || p[0] == '\'' && p[len(p)-1] == '\'') {
		p = strings.TrimSpace(p[1 : len(p)-1])
	}
	if p == "" {
		return "", errors.New("indica la dirección: cr in (C:\\Users\\tu_usuario\\Documents\\MisCodes)")
	}
	if strings.ContainsRune(p, 0) || len(p) > 1024 {
		return "", errors.New("ruta inválida")
	}
	p = winEnv.ReplaceAllStringFunc(p, func(m string) string {
		if v, ok := os.LookupEnv(m[1 : len(m)-1]); ok {
			return v
		}
		return m
	})
	p = os.ExpandEnv(p)
	home, _ := os.UserHomeDir()
	if p == "~" || strings.HasPrefix(p, "~/") || strings.HasPrefix(p, `~\`) {
		p = filepath.Join(home, p[1:])
	}
	if runtime.GOOS == "windows" {
		p = strings.ReplaceAll(p, "/", `\`)
	}
	if !filepath.IsAbs(p) {
		if home == "" {
			return "", errors.New("usa una ruta completa, por ejemplo C:\\OpencriptG\\codes")
		}
		p = filepath.Join(home, p)
	}
	return filepath.Clean(p), nil
}

func (e *Engine) outputCommand(input string) Result {
	rest := strings.TrimSpace(input[2:])
	low := strings.ToLower(rest)
	switch {
	case low == "" || low == "status" || low == "in" || low == "in ()":
		if e.OutDir == "" {
			return ok("Carpeta de salida: no definida (los códigos se guardan solo en el espacio de trabajo).\nUso: cr in (C:\\ruta\\de\\la\\carpeta)")
		}
		return ok("Carpeta de salida activa: " + e.OutDir + "\nTodo código CoffeeScript generado se guarda ahí. Desactivar: cr off")
	case low == "off" || low == "out":
		if e.OutDir == "" {
			return ok("No había carpeta de salida activa.")
		}
		prev := e.OutDir
		e.OutDir = ""
		_ = os.Remove(filepath.Join(e.Root, outputConfig))
		return ok("✓ Carpeta de salida desactivada (" + prev + "). Los archivos ya guardados no se borran.")
	case strings.HasPrefix(low, "in ") || strings.HasPrefix(low, "in("):
		dir, err := resolveOutputDir(rest[2:])
		if err != nil {
			return fail(err.Error())
		}
		existed := false
		if st, err := os.Stat(dir); err == nil {
			if !st.IsDir() {
				return fail("ya existe un archivo con ese nombre: " + dir)
			}
			existed = true
		}
		if err := os.MkdirAll(dir, 0700); err != nil {
			return fail("no se pudo crear la carpeta: " + err.Error())
		}
		probe, err := os.CreateTemp(dir, ".ocg-write-test-*")
		if err != nil {
			return fail("la carpeta no permite escribir: " + err.Error())
		}
		probe.Close()
		_ = os.Remove(probe.Name())
		e.OutDir = dir
		if err := e.saveOutput(); err != nil {
			return fail(err.Error())
		}
		e.outMap = map[string]string{}
		verb := "creada"
		if existed {
			verb = "ya existía; se usará"
		}
		return Result{OK: true, Output: fmt.Sprintf("✓ Carpeta %s: %s\n✓ Desde ahora cada código CoffeeScript generado (catálogo de 10.100 y ocg gen) se guarda ahí.\n  Ver destino: cr in · Desactivar: cr off", verb, dir)}
	}
	return fail("uso: cr in (C:\\ruta\\de\\la\\carpeta)   ·   cr in   ·   cr off")
}

// exportCode copia un .coffee del espacio de trabajo a la carpeta de salida.
// fresh=true (código recién generado) nunca sobrescribe: añade _2, _3...
// fresh=false (guardado desde el editor) actualiza la copia de ese mismo archivo.
func (e *Engine) exportCode(rel, contents string, fresh bool) (string, error) {
	if e.OutDir == "" || !strings.HasSuffix(strings.ToLower(rel), ".coffee") {
		return "", nil
	}
	if e.outMap == nil {
		e.outMap = map[string]string{}
	}
	target, known := e.outMap[rel]
	if fresh || !known {
		if !fresh {
			return "", nil // edición de un archivo que no se exportó en esta sesión
		}
		base := strings.TrimSuffix(filepath.Base(filepath.FromSlash(rel)), ".coffee")
		target = filepath.Join(e.OutDir, base+".coffee")
		for i := 2; ; i++ {
			if _, err := os.Lstat(target); os.IsNotExist(err) {
				break
			}
			target = filepath.Join(e.OutDir, fmt.Sprintf("%s_%d.coffee", base, i))
		}
	}
	if err := os.MkdirAll(e.OutDir, 0700); err != nil {
		return "", err
	}
	if err := os.WriteFile(target, []byte(contents), 0600); err != nil {
		return "", err
	}
	e.outMap[rel] = target
	return target, nil
}

// SaveCode guarda en el espacio de trabajo y, si hay carpeta de salida, también ahí.
func (e *Engine) SaveCode(rel, contents string, fresh bool) (string, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if err := e.WriteFile(rel, contents); err != nil {
		return "", err
	}
	return e.exportCode(rel, contents, fresh)
}

func (e *Engine) OutputDir() string { e.mu.Lock(); defer e.mu.Unlock(); return e.OutDir }
