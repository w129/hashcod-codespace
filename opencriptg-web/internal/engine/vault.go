package engine

// Bóveda de archivos cifrados (menú Archivo): guarda resultados binarios en
// <workspace>/vault/... y, si "cr in" está activo, una copia en la carpeta de salida.

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"unicode"
)

const MaxVaultBytes = 64 << 20 // 64 MiB

func cleanVaultName(name string) (string, error) {
	name = strings.TrimSpace(name)
	var b strings.Builder
	for _, r := range name {
		switch {
		case r == '/' || r == '\\' || r == ':' || r == '*' || r == '?' || r == '"' || r == '<' || r == '>' || r == '|':
			b.WriteRune('_')
		case unicode.IsControl(r):
		default:
			b.WriteRune(r)
		}
	}
	out := strings.Trim(b.String(), ". ")
	if out == "" {
		return "", errors.New("nombre de archivo vacío")
	}
	if len(out) > 180 {
		ext := filepath.Ext(out)
		if len(ext) > 20 {
			ext = ""
		}
		out = out[:180-len(ext)] + ext
	}
	return out, nil
}

func uniquePath(dir, name string) string {
	target := filepath.Join(dir, name)
	ext := filepath.Ext(name)
	base := strings.TrimSuffix(name, ext)
	for i := 2; ; i++ {
		if _, err := os.Lstat(target); os.IsNotExist(err) {
			return target
		}
		target = filepath.Join(dir, fmt.Sprintf("%s_%d%s", base, i, ext))
	}
}

// SaveVault guarda data en vault/<folder>/<name> sin sobrescribir. Devuelve la ruta
// relativa en el espacio de trabajo y la ruta externa (cr in) si la hay.
func (e *Engine) SaveVault(folder, name string, data []byte) (string, string, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if len(data) > MaxVaultBytes {
		return "", "", errors.New("archivo superior a 64 MiB")
	}
	switch folder {
	case "encrypted", "decrypted", "blank", "restored", "names":
	default:
		return "", "", errors.New("carpeta de bóveda no permitida")
	}
	clean, err := cleanVaultName(name)
	if err != nil {
		return "", "", err
	}
	dirRel := filepath.ToSlash(filepath.Join("vault", folder))
	dirAbs, err := e.securePath(dirRel)
	if err != nil {
		return "", "", err
	}
	if err = os.MkdirAll(dirAbs, 0700); err != nil {
		return "", "", err
	}
	abs := uniquePath(dirAbs, clean)
	if err = os.WriteFile(abs, data, 0600); err != nil {
		return "", "", err
	}
	rel, _ := filepath.Rel(e.Root, abs)
	ext := ""
	if e.OutDir != "" {
		if err := os.MkdirAll(e.OutDir, 0700); err == nil {
			t := uniquePath(e.OutDir, filepath.Base(abs))
			if os.WriteFile(t, data, 0600) == nil {
				ext = t
			}
		}
	}
	return filepath.ToSlash(rel), ext, nil
}

// CleanFileName y UniquePath se exportan para guardar copias fuera del espacio de trabajo.
func CleanFileName(name string) (string, error) { return cleanVaultName(name) }
func UniquePath(dir, name string) string        { return uniquePath(dir, name) }
