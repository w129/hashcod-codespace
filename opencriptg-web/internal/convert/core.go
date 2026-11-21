// Package convert es el convertidor de archivos de OpencriptG. Sigue la arquitectura de Filee
// (KnifeLemon/Filee, MIT): cada conversor es una arista «formato → formato» con un coste, un planificador
// (Dijkstra, máximo 3 saltos) busca la ruta más barata entre el formato de origen y el de destino, y cada
// paso lo ejecuta un motor: integrado (Go, sin dependencias) o externo y opcional (FFmpeg, LibreOffice,
// Pandoc, Ghostscript, ImageMagick, calibre o el propio Filee) si está instalado en el equipo.
// Nada se sube a ningún sitio.
package convert

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"sort"
	"strings"
)

// Options son las opciones de una conversión.
type Options struct {
	Quality int `json:"quality"` // 1–100 (imágenes con pérdida, audio/vídeo)
	MaxSide int `json:"maxSide"` // redimensionar: lado mayor en píxeles (0 = sin cambio)
}

// Edge es un conversor: de un formato a otro con un coste (menor = preferido).
type Edge struct {
	From, To string
	Cost     int
}

// Engine convierte archivos.
type Engine interface {
	ID() string
	Name() string
	// Status dice si el motor está disponible y dónde.
	Status() EngineStatus
	Edges() []Edge
	// Run convierte in (formato from) en out (formato to).
	Run(ctx context.Context, from, to, in, out string, o Options) error
}

// EngineStatus describe un motor.
type EngineStatus struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Available bool   `json:"available"`
	Builtin   bool   `json:"builtin"`
	Path      string `json:"path,omitempty"`
	Hint      string `json:"hint,omitempty"` // cómo instalarlo
	Formats   string `json:"formats"`        // qué añade
}

// Step es un paso de una ruta.
type Step struct {
	From   string `json:"from"`
	To     string `json:"to"`
	Engine string `json:"engine"`
	Name   string `json:"engineName"`
}

// Registry reúne los motores.
type Registry struct {
	Engines []Engine
}

// Normalize devuelve el formato canónico de un nombre de archivo o extensión.
func Normalize(nameOrExt string) string {
	e := strings.ToLower(strings.TrimSpace(nameOrExt))
	if strings.HasSuffix(e, ".tar.gz") {
		return "tgz"
	}
	if strings.Contains(e, ".") || strings.ContainsAny(e, `/\`) {
		e = strings.TrimPrefix(filepath.Ext(e), ".")
	}
	e = strings.TrimPrefix(e, ".")
	if a, ok := alias[e]; ok {
		return a
	}
	return e
}

var alias = map[string]string{"jpeg": "jpg", "jpe": "jpg", "tif": "tiff", "htm": "html", "xhtml": "html", "markdown": "md", "yml": "yaml",
	"text": "txt", "log": "txt", "oga": "ogg", "m4v": "mp4", "tar.gz": "tgz", "jfif": "jpg", "heif": "heic", "svgz": "svg"}

type node struct {
	f    string
	cost int
	hops int
	path []Step
}

// Route busca la ruta más barata de from a to (máximo 3 pasos) con los motores disponibles.
func (r *Registry) Route(from, to string) ([]Step, error) {
	from, to = Normalize(from), Normalize(to)
	if from == to {
		return nil, errors.New("el archivo ya está en ese formato")
	}
	if !Sensible(from, to) {
		return nil, fmt.Errorf("convertir %s en %s no tiene sentido", strings.ToUpper(from), strings.ToUpper(to))
	}
	type edge struct {
		Edge
		eng Engine
	}
	adj := map[string][]edge{}
	for _, e := range r.Engines {
		if !e.Status().Available {
			continue
		}
		for _, ed := range e.Edges() {
			adj[ed.From] = append(adj[ed.From], edge{ed, e})
		}
	}
	best := map[string]int{from: 0}
	queue := []node{{f: from}}
	for len(queue) > 0 {
		sort.Slice(queue, func(i, j int) bool { return queue[i].cost < queue[j].cost })
		cur := queue[0]
		queue = queue[1:]
		if cur.f == to {
			return cur.path, nil
		}
		if cur.hops >= 3 || cur.cost > best[cur.f] {
			continue
		}
		for _, ed := range adj[cur.f] {
			c := cur.cost + ed.Cost
			if b, ok := best[ed.To]; ok && b <= c {
				continue
			}
			best[ed.To] = c
			p := append(append([]Step{}, cur.path...), Step{From: cur.f, To: ed.To, Engine: ed.eng.ID(), Name: ed.eng.Name()})
			queue = append(queue, node{f: ed.To, cost: c, hops: cur.hops + 1, path: p})
		}
	}
	return nil, fmt.Errorf("no hay ninguna ruta de %s a %s con los motores instalados", strings.ToUpper(from), strings.ToUpper(to))
}

// Targets devuelve los formatos alcanzables desde from (con su ruta), y los que necesitarían un motor no instalado.
func (r *Registry) Targets(from string) (reachable map[string][]Step, missing map[string]string) {
	from = Normalize(from)
	reachable, missing = map[string][]Step{}, map[string]string{}
	all := map[string]bool{}
	for _, e := range r.Engines {
		for _, ed := range e.Edges() {
			all[ed.To] = true
		}
	}
	for t := range all {
		if t == from {
			continue
		}
		if p, err := r.Route(from, t); err == nil {
			reachable[t] = p
		}
	}
	// con todos los motores, ¿qué más se podría?
	full := &Registry{}
	for _, e := range r.Engines {
		full.Engines = append(full.Engines, alwaysOn{e})
	}
	for t := range all {
		if _, ok := reachable[t]; ok || t == from {
			continue
		}
		if p, err := full.Route(from, t); err == nil {
			for _, s := range p {
				for _, e := range r.Engines {
					if e.ID() == s.Engine && !e.Status().Available {
						missing[t] = e.Name()
					}
				}
			}
		}
	}
	return
}

type alwaysOn struct{ Engine }

func (a alwaysOn) Status() EngineStatus { s := a.Engine.Status(); s.Available = true; return s }

// Find devuelve un motor por su ID.
func (r *Registry) Find(id string) Engine {
	for _, e := range r.Engines {
		if e.ID() == id {
			return e
		}
	}
	return nil
}
