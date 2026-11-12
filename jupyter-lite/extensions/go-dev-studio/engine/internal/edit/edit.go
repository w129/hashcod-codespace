// Package edit applies byte-offset edits to files and produces line diffs for the change previews.
package edit

import (
	"fmt"
	"sort"
	"strings"
)

// Edit replaces Src[Start:End] of File with New.
type Edit struct {
	File  string `json:"file"`
	Start int    `json:"start"`
	End   int    `json:"end"`
	New   string `json:"new"`
}

// Change is the full new content of one file, with its diff for the preview.
type Change struct {
	File   string `json:"file"`
	Before string `json:"before"`
	After  string `json:"after"`
	Diff   string `json:"diff"`
}

// Apply applies edits to src (all for the same file). Overlapping edits are an error, never silently merged.
func Apply(src string, edits []Edit) (string, error) {
	sorted := append([]Edit(nil), edits...)
	sort.SliceStable(sorted, func(i, j int) bool { return sorted[i].Start < sorted[j].Start })
	var b strings.Builder
	last := 0
	for _, e := range sorted {
		if e.Start < last || e.End < e.Start || e.End > len(src) {
			return "", fmt.Errorf("cambios superpuestos o fuera del archivo en %d–%d", e.Start, e.End)
		}
		b.WriteString(src[last:e.Start])
		b.WriteString(e.New)
		last = e.End
	}
	b.WriteString(src[last:])
	return b.String(), nil
}

// Changes groups edits by file, applies them and returns one Change per modified file (sorted by name).
func Changes(srcs map[string]string, edits []Edit) ([]Change, error) {
	by := map[string][]Edit{}
	for _, e := range edits {
		by[e.File] = append(by[e.File], e)
	}
	names := make([]string, 0, len(by))
	for n := range by {
		names = append(names, n)
	}
	sort.Strings(names)
	var out []Change
	for _, n := range names {
		before, ok := srcs[n]
		if !ok {
			return nil, fmt.Errorf("el cambio toca %q, que no está abierto", n)
		}
		after, err := Apply(before, by[n])
		if err != nil {
			return nil, err
		}
		if after != before {
			out = append(out, Change{File: n, Before: before, After: after, Diff: Diff(n, before, after)})
		}
	}
	return out, nil
}

// Diff returns a unified diff (3 lines of context) between two texts.
func Diff(name, a, b string) string {
	if a == b {
		return ""
	}
	x, y := splitLines(a), splitLines(b)
	ops := lcsOps(x, y)
	var out strings.Builder
	fmt.Fprintf(&out, "--- %s\n+++ %s\n", name, name)
	const ctx = 3
	i := 0
	for i < len(ops) {
		if ops[i].kind == ' ' {
			i++
			continue
		}
		start := i - ctx
		if start < 0 {
			start = 0
		}
		end := i
		for end < len(ops) {
			if ops[end].kind != ' ' {
				end++
				continue
			}
			run := end
			for run < len(ops) && ops[run].kind == ' ' {
				run++
			}
			if run-end > 2*ctx || run == len(ops) {
				end += ctx
				if end > len(ops) {
					end = len(ops)
				}
				break
			}
			end = run
		}
		ax, ay, cx, cy := 0, 0, 0, 0
		for k := 0; k < start; k++ {
			if ops[k].kind != '+' {
				ax++
			}
			if ops[k].kind != '-' {
				ay++
			}
		}
		for k := start; k < end; k++ {
			if ops[k].kind != '+' {
				cx++
			}
			if ops[k].kind != '-' {
				cy++
			}
		}
		fmt.Fprintf(&out, "@@ -%d,%d +%d,%d @@\n", ax+1, cx, ay+1, cy)
		for k := start; k < end; k++ {
			out.WriteByte(ops[k].kind)
			out.WriteString(ops[k].text)
			out.WriteByte('\n')
		}
		i = end
	}
	return out.String()
}

type op struct {
	kind byte
	text string
}

func splitLines(s string) []string {
	s = strings.TrimSuffix(s, "\n")
	if s == "" {
		return nil
	}
	return strings.Split(s, "\n")
}

// lcsOps computes a line-level edit script. Common prefix/suffix are trimmed first so large files with small changes stay cheap.
func lcsOps(x, y []string) []op {
	pre := 0
	for pre < len(x) && pre < len(y) && x[pre] == y[pre] {
		pre++
	}
	suf := 0
	for suf < len(x)-pre && suf < len(y)-pre && x[len(x)-1-suf] == y[len(y)-1-suf] {
		suf++
	}
	mx, my := x[pre:len(x)-suf], y[pre:len(y)-suf]
	var out []op
	for _, l := range x[:pre] {
		out = append(out, op{' ', l})
	}
	if len(mx)*len(my) > 4_000_000 { // too big for the table: show it as replace
		for _, l := range mx {
			out = append(out, op{'-', l})
		}
		for _, l := range my {
			out = append(out, op{'+', l})
		}
	} else {
		t := make([][]int32, len(mx)+1)
		for i := range t {
			t[i] = make([]int32, len(my)+1)
		}
		for i := len(mx) - 1; i >= 0; i-- {
			for j := len(my) - 1; j >= 0; j-- {
				if mx[i] == my[j] {
					t[i][j] = t[i+1][j+1] + 1
				} else if t[i+1][j] >= t[i][j+1] {
					t[i][j] = t[i+1][j]
				} else {
					t[i][j] = t[i][j+1]
				}
			}
		}
		i, j := 0, 0
		for i < len(mx) && j < len(my) {
			switch {
			case mx[i] == my[j]:
				out = append(out, op{' ', mx[i]})
				i, j = i+1, j+1
			case t[i+1][j] >= t[i][j+1]:
				out = append(out, op{'-', mx[i]})
				i++
			default:
				out = append(out, op{'+', my[j]})
				j++
			}
		}
		for ; i < len(mx); i++ {
			out = append(out, op{'-', mx[i]})
		}
		for ; j < len(my); j++ {
			out = append(out, op{'+', my[j]})
		}
	}
	for _, l := range x[len(x)-suf:] {
		out = append(out, op{' ', l})
	}
	return out
}
