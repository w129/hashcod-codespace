// Package gomod is Go Module Manager's engine: it reads and writes go.mod and go.sum with golang.org/x/mod (the same parser the go
// command uses), talks to the module proxy (proxy.golang.org) and verifies every checksum against the checksum database
// (sum.golang.org, signed tree, through x/mod/sumdb's client), downloads module zips and checks their hash before handing their
// source to the browser. Nothing changes go.mod without the user accepting the preview.
package gomod

import (
	"fmt"
	"sort"
	"strings"

	"golang.org/x/mod/modfile"
	"golang.org/x/mod/module"
	"golang.org/x/mod/semver"
)

// Require is one requirement of go.mod with its status.
type Require struct {
	Path     string `json:"path"`
	Version  string `json:"version"`
	Indirect bool   `json:"indirect"`
	SumZip   bool   `json:"sumZip"` // go.sum has the hash of the module zip
	SumMod   bool   `json:"sumMod"` // go.sum has the hash of its go.mod
	Status   string `json:"status"` // ok, sin go.sum, reemplazado, excluido
	Replaced string `json:"replaced,omitempty"`
}

// Info is go.mod + go.sum, read.
type Info struct {
	Module    string    `json:"module"`
	Go        string    `json:"go"`
	Toolchain string    `json:"toolchain,omitempty"`
	Requires  []Require `json:"requires"`
	Replaces  []string  `json:"replaces,omitempty"`
	Excludes  []string  `json:"excludes,omitempty"`
	Retracts  []string  `json:"retracts,omitempty"`
	SumLines  int       `json:"sumLines"`
	Problems  []string  `json:"problems,omitempty"`
}

// Sum is a parsed go.sum: "path version" and "path version/go.mod" → hash.
type Sum map[string]string

// ParseSum reads go.sum, reporting malformed lines.
func ParseSum(text string) (Sum, []string) {
	s := Sum{}
	var bad []string
	for i, line := range strings.Split(text, "\n") {
		f := strings.Fields(line)
		if len(f) == 0 {
			continue
		}
		if len(f) != 3 || !strings.HasPrefix(f[2], "h1:") {
			bad = append(bad, fmt.Sprintf("go.sum línea %d mal formada", i+1))
			continue
		}
		s[f[0]+" "+f[1]] = f[2]
	}
	return s, bad
}

// Format writes go.sum lines sorted like the go command.
func (s Sum) Format() string {
	keys := make([]string, 0, len(s))
	for k := range s {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool {
		pi, vi, _ := strings.Cut(keys[i], " ")
		pj, vj, _ := strings.Cut(keys[j], " ")
		if pi != pj {
			return pi < pj
		}
		bi, bj := strings.TrimSuffix(vi, "/go.mod"), strings.TrimSuffix(vj, "/go.mod")
		if bi != bj {
			return semver.Compare(bi, bj) < 0
		}
		return vi < vj
	})
	var b strings.Builder
	for _, k := range keys {
		b.WriteString(k + " " + s[k] + "\n")
	}
	return b.String()
}

// Parse reads go.mod (and go.sum if given).
func Parse(gomod, gosum string) (Info, error) {
	f, err := modfile.Parse("go.mod", []byte(gomod), nil)
	if err != nil {
		return Info{}, fmt.Errorf("go.mod no es válido: %v", err)
	}
	sum, bad := ParseSum(gosum)
	info := Info{Problems: append([]string{}, bad...), SumLines: len(sum), Requires: []Require{}}
	if f.Module != nil {
		info.Module = f.Module.Mod.Path
	} else {
		info.Problems = append(info.Problems, "go.mod no declara «module»")
	}
	if f.Go != nil {
		info.Go = f.Go.Version
	}
	if f.Toolchain != nil {
		info.Toolchain = f.Toolchain.Name
	}
	replaced := map[string]string{}
	for _, r := range f.Replace {
		to := r.New.Path
		if r.New.Version != "" {
			to += "@" + r.New.Version
		}
		replaced[r.Old.Path] = to
		info.Replaces = append(info.Replaces, r.Old.Path+" => "+to)
	}
	excluded := map[string]bool{}
	for _, x := range f.Exclude {
		excluded[x.Mod.Path+"@"+x.Mod.Version] = true
		info.Excludes = append(info.Excludes, x.Mod.Path+"@"+x.Mod.Version)
	}
	for _, r := range f.Retract {
		s := r.Low
		if r.High != r.Low {
			s = "[" + r.Low + ", " + r.High + "]"
		}
		if r.Rationale != "" {
			s += " · " + r.Rationale
		}
		info.Retracts = append(info.Retracts, s)
	}
	for _, r := range f.Require {
		rq := Require{Path: r.Mod.Path, Version: r.Mod.Version, Indirect: r.Indirect}
		_, rq.SumZip = sum[r.Mod.Path+" "+r.Mod.Version]
		_, rq.SumMod = sum[r.Mod.Path+" "+r.Mod.Version+"/go.mod"]
		switch {
		case replaced[r.Mod.Path] != "":
			rq.Status, rq.Replaced = "reemplazado", replaced[r.Mod.Path]
		case excluded[r.Mod.Path+"@"+r.Mod.Version]:
			rq.Status = "excluido"
			info.Problems = append(info.Problems, r.Mod.Path+"@"+r.Mod.Version+" está requerido y excluido a la vez")
		case !rq.SumMod:
			rq.Status = "sin go.sum"
			info.Problems = append(info.Problems, r.Mod.Path+"@"+r.Mod.Version+" no tiene suma en go.sum: ejecuta «go mod tidy»")
		default:
			rq.Status = "ok"
		}
		if err := module.Check(r.Mod.Path, r.Mod.Version); err != nil {
			rq.Status = "no válido"
			info.Problems = append(info.Problems, err.Error())
		}
		info.Requires = append(info.Requires, rq)
	}
	return info, nil
}

// Init writes a new go.mod for modulePath (go mod init).
func Init(modulePath, goVersion string) (string, error) {
	if err := module.CheckImportPath(modulePath); err != nil {
		return "", fmt.Errorf("ruta de módulo no válida: %v", err)
	}
	if goVersion == "" {
		goVersion = "1.24"
	}
	f := &modfile.File{}
	f.AddModuleStmt(modulePath)
	if err := f.AddGoStmt(goVersion); err != nil {
		return "", err
	}
	out, err := f.Format()
	return string(out), err
}

// IsStd reports whether an import path belongs to the standard library (no dot in the first element).
func IsStd(path string) bool {
	first, _, _ := strings.Cut(path, "/")
	return !strings.Contains(first, ".")
}
