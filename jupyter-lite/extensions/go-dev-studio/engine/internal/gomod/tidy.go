package gomod

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"

	"golang.org/x/mod/modfile"
	"golang.org/x/mod/module"
	"golang.org/x/mod/semver"

	"hashcod.dev/godev/internal/edit"
)

// Plan is a proposed go mod tidy: the new files and what changes. Nothing is written until the user accepts.
type Plan struct {
	GoMod      string   `json:"goMod"`
	GoSum      string   `json:"goSum"`
	ModDiff    string   `json:"modDiff"`
	SumDiff    string   `json:"sumDiff"`
	Added      []string `json:"added"`
	Removed    []string `json:"removed"`
	Changed    []string `json:"changed"`
	Unresolved []string `json:"unresolved"` // imports no module provides
	BuildList  []string `json:"buildList"`
	Edges      []string `json:"edges"`
}

const maxNodes = 600

// graph walks requirements from roots, fetching each verified go.mod; selected keeps the highest version per path (MVS).
type graph struct {
	r        *Remote
	visited  map[module.Version]bool
	edges    []string
	selected map[string]string
	sums     Sum
}

func (g *graph) walk(ctx context.Context, from string, roots []module.Version) error {
	queue := []module.Version{}
	for _, m := range roots {
		g.edges = append(g.edges, from+" "+m.Path+"@"+m.Version)
		queue = append(queue, m)
	}
	for len(queue) > 0 {
		m := queue[0]
		queue = queue[1:]
		if g.visited[m] {
			continue
		}
		g.visited[m] = true
		if len(g.visited) > maxNodes {
			return fmt.Errorf("el grafo de dependencias tiene más de %d versiones; demasiado grande para el navegador", maxNodes)
		}
		if semver.Compare(m.Version, g.selected[m.Path]) > 0 {
			g.selected[m.Path] = m.Version
		}
		data, err := g.r.GoMod(ctx, m.Path, m.Version)
		if err != nil {
			return err
		}
		h, err := g.r.Lookup(m.Path, m.Version+"/go.mod")
		if err != nil {
			return err
		}
		g.sums[m.Path+" "+m.Version+"/go.mod"] = h
		reqs, err := requirementsOf(data)
		if err != nil {
			return fmt.Errorf("go.mod de %s@%s: %v", m.Path, m.Version, err)
		}
		for _, q := range reqs {
			g.edges = append(g.edges, m.Path+"@"+m.Version+" "+q.Path+"@"+q.Version)
			queue = append(queue, q)
		}
	}
	return nil
}

// findModule returns the module that provides an import: an existing requirement whose path is a prefix, or the longest prefix
// the proxy knows (at its latest version).
func findModule(ctx context.Context, r *Remote, imp string, requires map[string]string) (string, string, error) {
	best := ""
	for p := range requires {
		if (imp == p || strings.HasPrefix(imp, p+"/")) && len(p) > len(best) {
			best = p
		}
	}
	if best != "" {
		return best, requires[best], nil
	}
	parts := strings.Split(imp, "/")
	for n := len(parts); n >= 1; n-- {
		cand := strings.Join(parts[:n], "/")
		if module.CheckPath(cand) != nil {
			continue
		}
		v, err := r.Latest(ctx, cand)
		if err == nil && v != "" {
			return cand, v, nil
		}
		if err != nil && !errors.Is(err, ErrNotFound) {
			return "", "", err
		}
	}
	return "", "", ErrNotFound
}

// Tidy computes go mod tidy for the module whose go.mod/go.sum are given and whose packages import imports.
func Tidy(ctx context.Context, r *Remote, gomod, gosum string, imports []string) (Plan, error) {
	f, err := modfile.Parse("go.mod", []byte(gomod), nil)
	if err != nil {
		return Plan{}, fmt.Errorf("go.mod no es válido: %v", err)
	}
	if f.Module == nil {
		return Plan{}, errors.New("go.mod no declara «module»")
	}
	main := f.Module.Mod.Path
	requires := map[string]string{}
	for _, rq := range f.Require {
		requires[rq.Mod.Path] = rq.Mod.Version
	}
	plan := Plan{Added: []string{}, Removed: []string{}, Changed: []string{}, Unresolved: []string{}, BuildList: []string{}, Edges: []string{}}
	direct := map[string]string{}
	sort.Strings(imports)
	for _, imp := range imports {
		if IsStd(imp) || imp == main || strings.HasPrefix(imp, main+"/") {
			continue
		}
		path, version, err := findModule(ctx, r, imp, requires)
		if errors.Is(err, ErrNotFound) {
			plan.Unresolved = append(plan.Unresolved, imp)
			continue
		}
		if err != nil {
			return Plan{}, err
		}
		if semver.Compare(version, direct[path]) > 0 {
			direct[path] = version
		}
	}
	g := &graph{r: r, visited: map[module.Version]bool{}, selected: map[string]string{}, sums: Sum{}}
	var roots []module.Version
	for p, v := range direct {
		roots = append(roots, module.Version{Path: p, Version: v})
	}
	sort.Slice(roots, func(i, j int) bool { return roots[i].Path < roots[j].Path })
	if err := g.walk(ctx, main, roots); err != nil {
		return Plan{}, err
	}
	// new require block: the build list, direct ones without // indirect
	nf, _ := modfile.Parse("go.mod", []byte(gomod), nil)
	var paths []string
	for p := range g.selected {
		if p != main {
			paths = append(paths, p)
		}
	}
	sort.Strings(paths)
	var reqs []*modfile.Require
	for _, p := range paths {
		v := g.selected[p]
		_, isDirect := direct[p]
		reqs = append(reqs, &modfile.Require{Mod: module.Version{Path: p, Version: v}, Indirect: !isDirect})
		plan.BuildList = append(plan.BuildList, p+"@"+v)
		old, had := requires[p]
		switch {
		case !had:
			plan.Added = append(plan.Added, p+"@"+v)
		case old != v:
			plan.Changed = append(plan.Changed, p+" "+old+" → "+v)
		}
	}
	for p, v := range requires {
		if _, ok := g.selected[p]; !ok {
			plan.Removed = append(plan.Removed, p+"@"+v)
		}
	}
	sort.Strings(plan.Removed)
	nf.SetRequireSeparateIndirect(reqs)
	nf.Cleanup()
	out, err := nf.Format()
	if err != nil {
		return Plan{}, err
	}
	sum := g.sums
	for _, p := range paths {
		h, err := r.Lookup(p, g.selected[p])
		if err != nil {
			return Plan{}, err
		}
		sum[p+" "+g.selected[p]] = h
	}
	plan.GoMod, plan.GoSum = string(out), sum.Format()
	plan.ModDiff, plan.SumDiff = edit.Diff("go.mod", gomod, plan.GoMod), edit.Diff("go.sum", gosum, plan.GoSum)
	plan.Edges = g.edges
	return plan, nil
}

// Graph lists the requirement graph of a go.mod like `go mod graph`.
func Graph(ctx context.Context, r *Remote, gomod string) ([]string, error) {
	f, err := modfile.Parse("go.mod", []byte(gomod), nil)
	if err != nil || f.Module == nil {
		return nil, fmt.Errorf("go.mod no es válido: %v", err)
	}
	var roots []module.Version
	for _, rq := range f.Require {
		roots = append(roots, rq.Mod)
	}
	g := &graph{r: r, visited: map[module.Version]bool{}, selected: map[string]string{}, sums: Sum{}}
	if err := g.walk(ctx, f.Module.Mod.Path, roots); err != nil {
		return nil, err
	}
	return g.edges, nil
}

// VersionInfo is what Go Module Manager shows for one dependency (modules/tip002 retract).
type VersionInfo struct {
	Path             string   `json:"path"`
	Current          string   `json:"current"`
	Latest           string   `json:"latest"`
	Versions         []string `json:"versions"`
	Retracted        []string `json:"retracted"`
	CurrentRetracted string   `json:"currentRetracted,omitempty"` // rationale when the version in use is retracted
}

// Versions reports available versions and retractions (read from the latest version's go.mod, as the go command does).
func Versions(ctx context.Context, r *Remote, path, current string) (VersionInfo, error) {
	vi := VersionInfo{Path: path, Current: current, Versions: []string{}, Retracted: []string{}}
	list, err := r.Versions(ctx, path)
	if err != nil {
		return vi, err
	}
	latest, err := r.Latest(ctx, path)
	if err != nil {
		return vi, err
	}
	vi.Latest = latest
	data, err := r.GoMod(ctx, path, latest)
	if err != nil {
		return vi, err
	}
	rets := retractions(data)
	retracted := func(v string) (bool, string) {
		for _, rt := range rets {
			if semver.Compare(v, rt.Low) >= 0 && semver.Compare(v, rt.High) <= 0 {
				return true, rt.Rationale
			}
		}
		return false, ""
	}
	for _, v := range list {
		if ok, _ := retracted(v); ok {
			vi.Retracted = append(vi.Retracted, v)
		} else {
			vi.Versions = append(vi.Versions, v)
		}
	}
	if current != "" {
		if ok, why := retracted(current); ok {
			if why == "" {
				why = "retirada por sus autores"
			}
			vi.CurrentRetracted = why
		}
	}
	return vi, nil
}

// SetRequire returns go.mod with path required at version (go get path@version), unformatted changes refused if invalid.
func SetRequire(gomod, path, version string, drop bool) (string, string, error) {
	f, err := modfile.Parse("go.mod", []byte(gomod), nil)
	if err != nil {
		return "", "", fmt.Errorf("go.mod no es válido: %v", err)
	}
	if drop {
		if err := f.DropRequire(path); err != nil {
			return "", "", err
		}
	} else {
		if err := module.Check(path, version); err != nil {
			return "", "", err
		}
		if err := f.AddRequire(path, version); err != nil {
			return "", "", err
		}
	}
	f.Cleanup()
	out, err := f.Format()
	if err != nil {
		return "", "", err
	}
	return string(out), edit.Diff("go.mod", gomod, string(out)), nil
}
