package convert

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
)

var wrapTargets = map[string]bool{"zip": true, "gz": true, "tgz": true}
var archiveFormats = map[string]bool{"zip": true, "tar": true, "tgz": true}
var reencode = map[string]bool{"png": true, "jpg": true, "gif": true, "bmp": true, "tiff": true}

// New crea el registro con los motores integrados y los externos.
func New() *Registry {
	r := &Registry{Engines: Builtins()}
	for _, e := range Externals() {
		r.Engines = append(r.Engines, e)
	}
	return r
}

// Refresh vuelve a detectar los motores externos.
func (r *Registry) Refresh() {
	for _, e := range r.Engines {
		if x, ok := e.(*external); ok {
			x.Refresh()
		}
	}
}

// Plan devuelve la ruta para convertir from en to (incluye «comprimir en ZIP/GZ» para cualquier archivo).
func (r *Registry) Plan(from, to string) ([]Step, error) {
	from, to = Normalize(from), Normalize(to)
	if from == to && reencode[from] { // recomprimir o redimensionar sin cambiar de formato
		return []Step{{From: from, To: to, Engine: "img", Name: "Imágenes (Go)"}}, nil
	}
	p, err := r.Route(from, to)
	if err == nil {
		return p, nil
	}
	if wrapTargets[to] && from != to && !(archiveFormats[from] && to != "gz") {
		return []Step{{From: from, To: to, Engine: "archive", Name: "Comprimidos (Go)"}}, nil
	}
	return nil, err
}

// AllTargets amplía Targets con ZIP y GZ, que valen para cualquier archivo.
func (r *Registry) AllTargets(from string) (map[string][]Step, map[string]string) {
	reach, miss := r.Targets(from)
	f := Normalize(from)
	for t := range wrapTargets {
		if _, ok := reach[t]; !ok && t != f {
			if p, err := r.Plan(f, t); err == nil {
				reach[t] = p
			}
		}
	}
	return reach, miss
}

// Convert ejecuta la ruta paso a paso en dir. in es el archivo de origen (con su nombre original en origName).
// Devuelve la ruta del resultado (dentro de dir) y los pasos seguidos.
func (r *Registry) Convert(ctx context.Context, in, origName, to string, o Options, dir string) (string, []Step, error) {
	from := Normalize(origName)
	to = Normalize(to)
	steps, err := r.Plan(from, to)
	if err != nil {
		return "", nil, err
	}
	// el archivo de entrada se copia con un nombre seguro: los motores externos no ven el nombre original
	cur := filepath.Join(dir, "in."+from)
	if err := copyFile(in, cur); err != nil {
		return "", nil, err
	}
	for i, s := range steps {
		if err := ctx.Err(); err != nil {
			return "", steps, err
		}
		out := filepath.Join(dir, fmt.Sprintf("paso%d.%s", i+1, s.To))
		if s.To == "tgz" {
			out = filepath.Join(dir, fmt.Sprintf("paso%d.tar.gz", i+1))
		}
		if s.Engine == "archive" && !archiveFormats[s.From] {
			if err := Wrap(s.To, cur, origName, out); err != nil {
				return "", steps, err
			}
		} else {
			e := r.Find(s.Engine)
			if e == nil {
				return "", steps, errors.New("motor desconocido: " + s.Engine)
			}
			if err := e.Run(ctx, s.From, s.To, cur, out, o); err != nil {
				return "", steps, fmt.Errorf("paso %d (%s → %s, %s): %w", i+1, s.From, s.To, e.Name(), err)
			}
		}
		cur = out
	}
	return cur, steps, nil
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}
