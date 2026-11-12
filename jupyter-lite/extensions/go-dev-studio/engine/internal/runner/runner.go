// Package runner runs Go in the browser with the Yaegi interpreter (github.com/traefik/yaegi, Apache-2.0): programs, tests,
// subtests and benchmarks (the testing package itself drives them), and debug sessions with breakpoints, stepping, stack frames,
// variables and goroutines (Yaegi's debugger). Files come from the Jupyter file browser and are laid out as a GOPATH in memory:
// the module of the folder under src/<module path>, downloaded modules under src/<import path>.
package runner

import (
	"context"
	"errors"
	"fmt"
	"go/parser"
	"io"
	"path"
	"reflect"
	"regexp"
	"sort"
	"strings"
	"sync"
	"testing"
	"testing/fstest"

	"github.com/traefik/yaegi/interp"
	"github.com/traefik/yaegi/stdlib"
	"golang.org/x/mod/modfile"
)

// Program is what the browser sends.
type Program struct {
	Files   map[string]string            `json:"files"`   // Jupyter path → content (the module or folder)
	Dir     string                       `json:"dir"`     // folder of the package to run or test
	Modules map[string]map[string]string `json:"modules"` // downloaded packages: import path → file → content
	Args    []string                     `json:"args,omitempty"`
}

// Layout is the in-memory GOPATH for one program.
type Layout struct {
	FS         fstest.MapFS
	ImportPath string            // what to evaluate
	Back       map[string]string // interpreter file name → Jupyter path
	Fwd        map[string]string // Jupyter path → interpreter file name
	Module     string
}

// Build lays the program out.
func Build(p Program) (*Layout, error) {
	l := &Layout{FS: fstest.MapFS{}, Back: map[string]string{}, Fwd: map[string]string{}}
	dir := strings.Trim(p.Dir, "/")
	if dir == "." {
		dir = ""
	}
	root, mod := "", ""
	for d := dir; ; d = path.Dir(d) {
		if d == "." {
			d = ""
		}
		if src, ok := p.Files[join(d, "go.mod")]; ok {
			f, err := modfile.ParseLax("go.mod", []byte(src), nil)
			if err != nil || f.Module == nil {
				return nil, fmt.Errorf("%s no es válido: %v", join(d, "go.mod"), err)
			}
			root, mod = d, f.Module.Mod.Path
			break
		}
		if d == "" {
			break
		}
	}
	put := func(jpath, ipath, content string) {
		l.FS[ipath] = &fstest.MapFile{Data: []byte(content)}
		l.Back[ipath] = jpath
		l.Fwd[jpath] = ipath
	}
	if mod != "" {
		l.Module = mod
		for name, src := range p.Files {
			if !strings.HasSuffix(name, ".go") || (root != "" && !strings.HasPrefix(name, root+"/")) {
				continue
			}
			rel := strings.TrimPrefix(name, root+"/")
			if root == "" {
				rel = name
			}
			put(name, "src/"+mod+"/"+rel, src)
		}
		rel := strings.TrimPrefix(dir, root)
		l.ImportPath = strings.TrimSuffix(mod+"/"+strings.Trim(rel, "/"), "/")
	} else {
		for name, src := range p.Files {
			if strings.HasSuffix(name, ".go") && path.Dir(name) == orDot(dir) {
				put(name, "src/app/"+path.Base(name), src)
			}
		}
		l.ImportPath = "app"
	}
	for imp, files := range p.Modules {
		for n, src := range files {
			l.FS["src/"+imp+"/"+n] = &fstest.MapFile{Data: []byte(src)}
		}
	}
	found := false
	prefix := "src/" + l.ImportPath + "/"
	for k := range l.FS {
		if strings.HasPrefix(k, prefix) && !strings.Contains(strings.TrimPrefix(k, prefix), "/") && strings.HasSuffix(k, ".go") {
			found = true
		}
	}
	if !found {
		return nil, fmt.Errorf("no hay archivos .go en %s", orDot(dir))
	}
	return l, nil
}

func join(d, n string) string {
	if d == "" {
		return n
	}
	return d + "/" + n
}

func orDot(d string) string {
	if d == "" {
		return "."
	}
	return d
}

func (l *Layout) interp(stdout, stderr io.Writer, args []string) (*interp.Interpreter, error) {
	i := interp.New(interp.Options{GoPath: ".", SourcecodeFilesystem: l.FS, Stdout: stdout, Stderr: stderr, Args: append([]string{"programa"}, args...)})
	if err := i.Use(stdlib.Symbols); err != nil {
		return nil, err
	}
	return i, nil
}

// Clean rewrites interpreter file names in a message back to Jupyter paths.
func (l *Layout) Clean(msg string) string {
	keys := make([]string, 0, len(l.Back))
	for k := range l.Back {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool { return len(keys[i]) > len(keys[j]) })
	for _, k := range keys {
		msg = strings.ReplaceAll(msg, k, l.Back[k])
	}
	return msg
}

// Run executes the main package. Output goes to stdout/stderr as it is produced.
func Run(ctx context.Context, p Program, stdout, stderr io.Writer) error {
	l, err := Build(p)
	if err != nil {
		return err
	}
	i, err := l.interp(stdout, stderr, p.Args)
	if err != nil {
		return err
	}
	if !l.isMain() {
		return errors.New("este paquete no es «package main»: no tiene programa que ejecutar (usa Go Test Lab para sus pruebas)")
	}
	done := make(chan error, 1)
	go func() {
		defer func() {
			if r := recover(); r != nil {
				done <- fmt.Errorf("panic: %v", r)
			}
		}()
		_, err := i.EvalPath(l.ImportPath)
		done <- err
	}()
	select {
	case err = <-done:
	case <-ctx.Done():
		return ctx.Err()
	}
	if err != nil {
		var pe interp.Panic
		if errors.As(err, &pe) {
			return fmt.Errorf("panic: %v", pe.Value)
		}
		return errors.New(l.Clean(err.Error()))
	}
	return nil
}

func (l *Layout) isMain() bool {
	prefix := "src/" + l.ImportPath + "/"
	for k, f := range l.FS {
		if strings.HasPrefix(k, prefix) && !strings.Contains(strings.TrimPrefix(k, prefix), "/") && strings.HasSuffix(k, ".go") && !strings.HasSuffix(k, "_test.go") {
			if regexp.MustCompile(`(?m)^package\s+main\b`).Match(f.Data) {
				return true
			}
			return false
		}
	}
	return false
}

// TestSpec selects what to run.
type TestSpec struct {
	Run       string `json:"run"`       // -test.run
	Bench     string `json:"bench"`     // -test.bench ("" = no benchmarks)
	BenchTime string `json:"benchtime"` // -test.benchtime
	Short     bool   `json:"short"`
}

// TestFuncs lists the test and benchmark functions of the package (for the Test Lab's tree), without running them.
func TestFuncs(p Program) (tests, benches []string, err error) {
	l, err := Build(p)
	if err != nil {
		return nil, nil, err
	}
	i, err := l.interp(io.Discard, io.Discard, nil)
	if err != nil {
		return nil, nil, err
	}
	if err := i.EvalTest(l.ImportPath); err != nil {
		return nil, nil, errors.New(l.Clean(err.Error()))
	}
	syms := i.Symbols(l.ImportPath)[l.ImportPath]
	tests, benches = []string{}, []string{}
	for name, sym := range syms {
		switch sym.Interface().(type) {
		case func(*testing.T):
			if strings.HasPrefix(name, "Test") {
				tests = append(tests, name)
			}
		case func(*testing.B):
			if strings.HasPrefix(name, "Benchmark") {
				benches = append(benches, name)
			}
		}
	}
	sort.Strings(tests)
	sort.Strings(benches)
	return tests, benches, nil
}

// Collect evaluates the package with its tests and returns the functions for testing.RunTests / RunBenchmarks.
func Collect(p Program) ([]testing.InternalTest, []testing.InternalBenchmark, *Layout, error) {
	l, err := Build(p)
	if err != nil {
		return nil, nil, nil, err
	}
	i, err := l.interp(stdoutWriter{}, stdoutWriter{}, nil)
	if err != nil {
		return nil, nil, nil, err
	}
	if err := i.EvalTest(l.ImportPath); err != nil {
		return nil, nil, l, errors.New(l.Clean(err.Error()))
	}
	tests := []testing.InternalTest{}
	benches := []testing.InternalBenchmark{}
	for name, sym := range i.Symbols(l.ImportPath)[l.ImportPath] {
		switch fn := sym.Interface().(type) {
		case func(*testing.T):
			if strings.HasPrefix(name, "Test") {
				tests = append(tests, testing.InternalTest{Name: name, F: fn})
			}
		case func(*testing.B):
			if strings.HasPrefix(name, "Benchmark") {
				benches = append(benches, testing.InternalBenchmark{Name: name, F: fn})
			}
		}
	}
	sort.Slice(tests, func(a, b int) bool { return tests[a].Name < tests[b].Name })
	sort.Slice(benches, func(a, b int) bool { return benches[a].Name < benches[b].Name })
	return tests, benches, l, nil
}

// stdoutWriter writes interpreted test output where the testing package writes its own (os.Stdout), keeping the order.
type stdoutWriter struct{}

func (stdoutWriter) Write(b []byte) (int, error) { return osStdout.Write(b) }

// --- debugger ---

// Event is a debugger stop or state change.
type Event struct {
	Reason    string `json:"reason"` // entry, breakpoint, step, pause, terminated, goroutine-start, goroutine-exit
	Goroutine int    `json:"goroutine"`
	File      string `json:"file,omitempty"`
	Line      int    `json:"line,omitempty"`
	Col       int    `json:"col,omitempty"`
	Func      string `json:"func,omitempty"`
	Error     string `json:"error,omitempty"`
}

// Frame is one stack frame.
type Frame struct {
	Index int    `json:"index"`
	Name  string `json:"name"`
	File  string `json:"file"`
	Line  int    `json:"line"`
}

// Var is a variable or a child of one.
type Var struct {
	Name     string `json:"name"`
	Type     string `json:"type"`
	Value    string `json:"value"`
	Path     string `json:"path"`
	Children bool   `json:"children"`
}

// Breakpoint is the verified state of a requested breakpoint.
type Breakpoint struct {
	File  string `json:"file"`
	Line  int    `json:"line"`
	Valid bool   `json:"valid"`
}

// Session is one debug run.
type Session struct {
	mu         sync.Mutex
	l          *Layout
	main       *combined
	prog       *interp.Program
	mainBreaks map[string][]int
	dbg        *interp.Debugger
	last       map[int]*interp.DebugEvent
	running    map[int]bool
	onEvent    func(Event)
	done       chan struct{}
	err        error
}

var reasons = map[interp.DebugEventReason]string{
	interp.DebugPause: "pause", interp.DebugBreak: "breakpoint", interp.DebugEntry: "entry", interp.DebugStepInto: "step",
	interp.DebugStepOver: "step", interp.DebugStepOut: "step", interp.DebugTerminate: "terminated",
	interp.DebugEnterGoRoutine: "goroutine-start", interp.DebugExitGoRoutine: "goroutine-exit",
}

// StartDebug compiles the main package, sets the breakpoints (Jupyter path → lines) and starts it, stopping on entry if asked.
func StartDebug(p Program, bps map[string][]int, stopOnEntry bool, stdout, stderr io.Writer, onEvent func(Event)) (*Session, []Breakpoint, error) {
	l, err := Build(p)
	if err != nil {
		return nil, nil, err
	}
	if !l.isMain() {
		return nil, nil, errors.New("solo se depuran programas «package main»")
	}
	i, err := l.interp(stdout, stderr, p.Args)
	if err != nil {
		return nil, nil, err
	}
	cm, err := l.combineMain()
	if err != nil {
		return nil, nil, err
	}
	file, err := parser.ParseFile(i.FileSet(), cm.name, cm.src, parser.ParseComments)
	if err != nil {
		return nil, nil, errors.New(l.Clean(err.Error()))
	}
	prog, err := i.CompileAST(file)
	if err != nil {
		return nil, nil, errors.New(l.Clean(err.Error()))
	}
	s := &Session{l: l, main: cm, prog: prog, last: map[int]*interp.DebugEvent{}, running: map[int]bool{}, onEvent: onEvent, done: make(chan struct{})}
	s.dbg = i.Debug(context.Background(), prog, s.handle, &interp.DebugOptions{GoRoutineStartAt1: true})
	var set []Breakpoint
	mainBps := map[string][]int{}
	for file, lines := range bps {
		if cm.owns(file) {
			mainBps[file] = lines
			continue
		}
		set = append(set, s.SetBreakpoints(file, lines)...)
	}
	set = append(set, s.setMainBreakpoints(mainBps)...)
	go func() {
		_, err := s.dbg.Wait()
		s.mu.Lock()
		s.err = err
		s.mu.Unlock()
		close(s.done)
	}()
	if stopOnEntry {
		err = s.dbg.Step(1, interp.DebugEntry)
	} else {
		err = s.dbg.Continue(1)
	}
	return s, set, err
}

func (s *Session) handle(e *interp.DebugEvent) {
	ev := Event{Reason: reasons[e.Reason()]}
	if e.Reason() != interp.DebugTerminate {
		ev.Goroutine = e.GoRoutine() // the terminate event carries no frame
	}
	s.mu.Lock()
	if e.Reason() == interp.DebugTerminate {
		s.mu.Unlock()
		<-s.done
		s.mu.Lock()
		if s.err != nil {
			var pe interp.Panic
			if errors.As(s.err, &pe) {
				ev.Error = fmt.Sprintf("panic: %v", pe.Value)
			} else {
				ev.Error = s.l.Clean(s.err.Error())
			}
		}
		s.mu.Unlock()
		s.onEvent(ev)
		return
	}
	switch e.Reason() {
	case interp.DebugEnterGoRoutine, interp.DebugExitGoRoutine:
		s.running[ev.Goroutine] = e.Reason() == interp.DebugEnterGoRoutine
	default:
		s.last[ev.Goroutine] = e
		s.running[ev.Goroutine] = false
		if fr := e.Frames(0, 1); len(fr) > 0 {
			pos := fr[0].Position()
			ev.File, ev.Line = s.where(pos.Filename, pos.Line)
			ev.Col, ev.Func = pos.Column, fr[0].Name()
		}
	}
	s.mu.Unlock()
	s.onEvent(ev)
}

// where maps an interpreter position to a Jupyter file and line.
func (s *Session) where(name string, line int) (string, int) {
	if name == s.main.name {
		return s.main.toOriginal(line)
	}
	return s.l.Back[name], line
}

func (c *combined) owns(file string) bool {
	for _, sg := range c.segments {
		if sg.file == file {
			return true
		}
	}
	return false
}

// mainBreaks remembers the main-package breakpoints: they share one compiled root, so every change re-sets all of them.
func (s *Session) setMainBreakpoints(byFile map[string][]int) []Breakpoint {
	if s.mainBreaks == nil {
		s.mainBreaks = map[string][]int{}
	}
	for f, ls := range byFile {
		s.mainBreaks[f] = ls
	}
	var out []Breakpoint
	var reqs []interp.BreakpointRequest
	var idx []int
	files := make([]string, 0, len(s.mainBreaks))
	for f := range s.mainBreaks {
		files = append(files, f)
	}
	sort.Strings(files)
	for _, f := range files {
		for _, ln := range s.mainBreaks[f] {
			out = append(out, Breakpoint{File: f, Line: ln})
			if cl := s.main.toCombined(f, ln); cl > 0 {
				reqs = append(reqs, interp.LineBreakpoint(cl))
				idx = append(idx, len(out)-1)
			}
		}
	}
	res := s.dbg.SetBreakpoints(interp.ProgramBreakpointTarget(s.prog), reqs...)
	for k, b := range res {
		o := &out[idx[k]]
		o.Valid = b.Valid
		if b.Valid {
			if f, l := s.main.toOriginal(b.Position.Line); f == o.File {
				o.Line = l
			}
		}
	}
	var mine []Breakpoint
	for _, b := range out {
		if _, ok := byFile[b.File]; ok {
			mine = append(mine, b)
		}
	}
	return mine
}

// SetBreakpoints replaces the breakpoints of one file.
func (s *Session) SetBreakpoints(file string, lines []int) []Breakpoint {
	if s.main.owns(file) {
		return s.setMainBreakpoints(map[string][]int{file: lines})
	}
	ipath, ok := s.l.Fwd[file]
	out := make([]Breakpoint, len(lines))
	for k, ln := range lines {
		out[k] = Breakpoint{File: file, Line: ln}
	}
	if !ok {
		return out
	}
	reqs := make([]interp.BreakpointRequest, len(lines))
	for k, ln := range lines {
		reqs[k] = interp.LineBreakpoint(ln)
	}
	for k, b := range s.dbg.SetBreakpoints(interp.PathBreakpointTarget(ipath), reqs...) {
		out[k].Valid = b.Valid
		if b.Valid && b.Position.Line > 0 {
			out[k].Line = b.Position.Line
		}
	}
	return out
}

// Continue resumes a goroutine.
func (s *Session) Continue(g int) error {
	s.mu.Lock()
	s.running[g] = true
	s.mu.Unlock()
	return s.dbg.Continue(g)
}

// Step steps a goroutine: into, over, out.
func (s *Session) Step(g int, kind string) error {
	r := map[string]interp.DebugEventReason{"into": interp.DebugStepInto, "over": interp.DebugStepOver, "out": interp.DebugStepOut}[kind]
	if r == 0 {
		return fmt.Errorf("paso desconocido: %s", kind)
	}
	s.mu.Lock()
	s.running[g] = true
	s.mu.Unlock()
	return s.dbg.Step(g, r)
}

// Pause asks a running goroutine to stop.
func (s *Session) Pause(g int) bool { return s.dbg.Interrupt(g, interp.DebugPause) }

// Terminate stops the program.
func (s *Session) Terminate() { s.dbg.Terminate() }

// Goroutines lists the goroutines and whether each is stopped.
func (s *Session) Goroutines() []map[string]any {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []map[string]any{}
	for _, g := range s.dbg.GoRoutines() {
		item := map[string]any{"id": g.ID(), "name": g.Name(), "stopped": !s.running[g.ID()]}
		if e, ok := s.last[g.ID()]; ok && !s.running[g.ID()] {
			if fr := e.Frames(0, 1); len(fr) > 0 {
				pos := fr[0].Position()
				item["file"], item["line"] = s.where(pos.Filename, pos.Line)
				item["func"] = fr[0].Name()
			}
		}
		out = append(out, item)
	}
	sort.Slice(out, func(i, j int) bool { return out[i]["id"].(int) < out[j]["id"].(int) })
	return out
}

func (s *Session) event(g int) (*interp.DebugEvent, error) {
	e, ok := s.last[g]
	if !ok || s.running[g] {
		return nil, fmt.Errorf("la goroutine %d no está detenida", g)
	}
	return e, nil
}

// Stack returns the frames of a stopped goroutine.
func (s *Session) Stack(g int) ([]Frame, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	e, err := s.event(g)
	if err != nil {
		return nil, err
	}
	out := []Frame{}
	for k, f := range e.Frames(0, e.FrameDepth()) {
		pos := f.Position()
		file, line := s.where(pos.Filename, pos.Line)
		out = append(out, Frame{Index: k, Name: f.Name(), File: file, Line: line})
	}
	return out, nil
}

func (s *Session) frameVars(g, frame int) ([]*interp.DebugVariable, error) {
	e, err := s.event(g)
	if err != nil {
		return nil, err
	}
	frs := e.Frames(frame, frame+1)
	if len(frs) == 0 {
		return nil, fmt.Errorf("no existe el marco %d", frame)
	}
	var vars []*interp.DebugVariable
	for _, sc := range frs[0].Scopes() {
		vars = append(vars, sc.Variables()...)
	}
	return vars, nil
}

// Variables lists the variables of a frame, or the children of one (path like «persona», «lista[2]», «m["k"]»).
func (s *Session) Variables(g, frame int, path string) ([]Var, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	vars, err := s.frameVars(g, frame)
	if err != nil {
		return nil, err
	}
	if path == "" {
		out := []Var{}
		for _, v := range vars {
			if v.Name == "" || v.Name == "_" {
				continue
			}
			out = append(out, describe(v.Name, v.Name, v.Value))
		}
		sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
		return out, nil
	}
	v, err := resolve(vars, path)
	if err != nil {
		return nil, err
	}
	return children(path, v), nil
}

// Watch evaluates a watch expression: a variable path (a, a.b, a[2], m["k"], *p, len(a)). Arbitrary Go expressions are not
// supported by the interpreter's debugger; the answer says so.
func (s *Session) Watch(g, frame int, expr string) (Var, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	vars, err := s.frameVars(g, frame)
	if err != nil {
		return Var{}, err
	}
	expr = strings.TrimSpace(expr)
	if strings.HasPrefix(expr, "len(") && strings.HasSuffix(expr, ")") {
		v, err := resolve(vars, expr[4:len(expr)-1])
		if err != nil {
			return Var{}, err
		}
		switch v.Kind() {
		case reflect.Slice, reflect.Array, reflect.Map, reflect.String, reflect.Chan:
			return Var{Name: expr, Type: "int", Value: fmt.Sprint(v.Len()), Path: expr}, nil
		}
		return Var{}, fmt.Errorf("len no se aplica a %s", v.Type())
	}
	v, err := resolve(vars, expr)
	if err != nil {
		return Var{}, err
	}
	return describe(expr, expr, v), nil
}

var stepRe = regexp.MustCompile(`^(\.[A-Za-z_][A-Za-z0-9_]*|\[[0-9]+\]|\["[^"]*"\])`)

func resolve(vars []*interp.DebugVariable, path string) (reflect.Value, error) {
	deref := strings.HasPrefix(path, "*")
	path = strings.TrimPrefix(path, "*")
	name := path
	rest := ""
	if i := strings.IndexAny(path, ".["); i > 0 {
		name, rest = path[:i], path[i:]
	}
	var v reflect.Value
	found := false
	for _, dv := range vars {
		if dv.Name == name {
			v, found = dv.Value, true
		}
	}
	if !found {
		return v, fmt.Errorf("no hay ninguna variable %s en este marco (solo se admiten rutas de variables: a, a.b, a[2], m[\"k\"], *p, len(a))", name)
	}
	for rest != "" {
		m := stepRe.FindString(rest)
		if m == "" {
			return v, fmt.Errorf("expresión no admitida: %s", rest)
		}
		rest = rest[len(m):]
		for v.Kind() == reflect.Interface || v.Kind() == reflect.Ptr {
			if v.IsNil() {
				return v, errors.New("puntero nil")
			}
			v = v.Elem()
		}
		switch {
		case m[0] == '.':
			if v.Kind() != reflect.Struct {
				return v, fmt.Errorf("%s no es un struct", v.Type())
			}
			f := v.FieldByName(m[1:])
			if !f.IsValid() {
				return v, fmt.Errorf("%s no tiene el campo %s", v.Type(), m[1:])
			}
			v = f
		case m[1] == '"':
			if v.Kind() != reflect.Map {
				return v, fmt.Errorf("%s no es un mapa", v.Type())
			}
			v = v.MapIndex(reflect.ValueOf(m[2 : len(m)-2]).Convert(v.Type().Key()))
			if !v.IsValid() {
				return v, errors.New("la clave no existe")
			}
		default:
			var n int
			fmt.Sscanf(m, "[%d]", &n)
			if v.Kind() != reflect.Slice && v.Kind() != reflect.Array && v.Kind() != reflect.String {
				return v, fmt.Errorf("%s no se puede indexar", v.Type())
			}
			if n >= v.Len() {
				return v, fmt.Errorf("índice %d fuera de rango (longitud %d)", n, v.Len())
			}
			v = v.Index(n)
		}
	}
	if deref {
		if v.Kind() != reflect.Ptr || v.IsNil() {
			return v, errors.New("no es un puntero válido")
		}
		v = v.Elem()
	}
	return v, nil
}

func describe(name, path string, v reflect.Value) Var {
	out := Var{Name: name, Path: path}
	if !v.IsValid() {
		out.Type, out.Value = "?", "<sin valor>"
		return out
	}
	out.Type = v.Type().String()
	val := ""
	func() {
		defer func() {
			if r := recover(); r != nil {
				val = "<no legible>"
			}
		}()
		if v.CanInterface() {
			val = fmt.Sprintf("%#v", v.Interface())
		} else {
			val = v.String()
		}
	}()
	if len(val) > 300 {
		val = val[:300] + "…"
	}
	out.Value = val
	k := v.Kind()
	for k == reflect.Interface || k == reflect.Ptr {
		if v.IsNil() {
			break
		}
		v = v.Elem()
		k = v.Kind()
	}
	out.Children = (k == reflect.Struct && v.NumField() > 0) || ((k == reflect.Slice || k == reflect.Array || k == reflect.Map) && v.Len() > 0)
	return out
}

func children(path string, v reflect.Value) []Var {
	out := []Var{}
	for v.Kind() == reflect.Interface || v.Kind() == reflect.Ptr {
		if v.IsNil() {
			return out
		}
		v = v.Elem()
	}
	switch v.Kind() {
	case reflect.Struct:
		for i := 0; i < v.NumField(); i++ {
			f := v.Type().Field(i)
			out = append(out, describe(f.Name, path+"."+f.Name, v.Field(i)))
		}
	case reflect.Slice, reflect.Array:
		for i := 0; i < v.Len() && i < 100; i++ {
			out = append(out, describe(fmt.Sprintf("[%d]", i), fmt.Sprintf("%s[%d]", path, i), v.Index(i)))
		}
	case reflect.Map:
		keys := v.MapKeys()
		sort.Slice(keys, func(i, j int) bool { return fmt.Sprint(keys[i]) < fmt.Sprint(keys[j]) })
		for i, k := range keys {
			if i >= 100 {
				break
			}
			ks := fmt.Sprint(k.Interface())
			out = append(out, describe(fmt.Sprintf("[%q]", ks), fmt.Sprintf("%s[%q]", path, ks), v.MapIndex(k)))
		}
	}
	return out
}
