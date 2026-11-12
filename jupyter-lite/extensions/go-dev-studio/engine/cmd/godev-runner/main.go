//go:build js && wasm

// Command godev-runner is the Go interpreter (Yaegi) compiled to WebAssembly. The worker starts a fresh instance for every job
// (a run, a test run or a debug session), so no state leaks between jobs, and stops it by terminating the worker. Output of the
// program and of the testing package arrives through the worker's fs.writeSync. Global:
//
//	godevRunner.run(json) → Promise<json>          run package main
//	godevRunner.tests(json) → json                  list Test*/Benchmark* functions
//	godevRunner.test(json) → Promise<json>          go test -v [-run] [-bench] on the package
//	godevRunner.debug(json, onEvent) → json         start a debug session; onEvent(json) for every stop
//	godevRunner.dbg(json) → json                    continue, step, pause, breakpoints, stack, variables, watch, goroutines, stop
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"syscall/js"
	"testing"

	"hashcod.dev/godev/internal/runner"
)

func encode(v any, err error) string {
	if err != nil {
		b, _ := json.Marshal(map[string]string{"error": err.Error()})
		return string(b)
	}
	b, merr := json.Marshal(map[string]any{"result": v})
	if merr != nil {
		b, _ = json.Marshal(map[string]string{"error": merr.Error()})
	}
	return string(b)
}

func promise(f func() string) js.Value {
	return js.Global().Get("Promise").New(js.FuncOf(func(_ js.Value, p []js.Value) any {
		resolve := p[0]
		go func() { resolve.Invoke(f()) }()
		return nil
	}))
}

var session *runner.Session

func main() {
	r := js.Global().Get("Object").New()
	r.Set("run", js.FuncOf(func(_ js.Value, a []js.Value) any {
		var p runner.Program
		if err := json.Unmarshal([]byte(a[0].String()), &p); err != nil {
			return promise(func() string { return encode(nil, err) })
		}
		return promise(func() string {
			err := runner.Run(context.Background(), p, os.Stdout, os.Stderr)
			return encode(map[string]bool{"ok": err == nil}, err)
		})
	}))
	r.Set("tests", js.FuncOf(func(_ js.Value, a []js.Value) any {
		var p runner.Program
		if err := json.Unmarshal([]byte(a[0].String()), &p); err != nil {
			return encode(nil, err)
		}
		t, b, err := runner.TestFuncs(p)
		return encode(map[string][]string{"tests": t, "benchmarks": b}, err)
	}))
	r.Set("test", js.FuncOf(func(_ js.Value, a []js.Value) any {
		var req struct {
			runner.Program
			runner.TestSpec
		}
		if err := json.Unmarshal([]byte(a[0].String()), &req); err != nil {
			return promise(func() string { return encode(nil, err) })
		}
		return promise(func() string {
			tests, benches, l, err := runner.Collect(req.Program)
			if err != nil {
				return encode(nil, err)
			}
			testing.Init()
			flag.Set("test.v", "true")
			if req.Run != "" {
				flag.Set("test.run", req.Run)
			}
			if req.Short {
				flag.Set("test.short", "true")
			}
			if req.BenchTime != "" {
				flag.Set("test.benchtime", req.BenchTime)
			}
			if req.Bench != "" {
				flag.Set("test.bench", req.Bench)
			}
			flag.Parse()
			code := runner.RunTests(l.ImportPath, tests, benches)
			return encode(map[string]any{"ok": code == 0, "code": code, "tests": len(tests), "benchmarks": len(benches)}, nil)
		})
	}))
	r.Set("debug", js.FuncOf(func(_ js.Value, a []js.Value) any {
		var req struct {
			runner.Program
			Breakpoints map[string][]int `json:"breakpoints"`
			StopOnEntry bool             `json:"stopOnEntry"`
		}
		if err := json.Unmarshal([]byte(a[0].String()), &req); err != nil {
			return encode(nil, err)
		}
		cb := a[1]
		s, bps, err := runner.StartDebug(req.Program, req.Breakpoints, req.StopOnEntry, os.Stdout, os.Stderr, func(e runner.Event) {
			b, _ := json.Marshal(e)
			cb.Invoke(string(b))
		})
		session = s
		return encode(bps, err)
	}))
	r.Set("dbg", js.FuncOf(func(_ js.Value, a []js.Value) any {
		var c struct {
			Op    string `json:"op"`
			G     int    `json:"g"`
			Frame int    `json:"frame"`
			Path  string `json:"path"`
			Expr  string `json:"expr"`
			File  string `json:"file"`
			Lines []int  `json:"lines"`
			Kind  string `json:"kind"`
		}
		if err := json.Unmarshal([]byte(a[0].String()), &c); err != nil {
			return encode(nil, err)
		}
		if session == nil {
			return encode(nil, fmt.Errorf("no hay ninguna sesión de depuración"))
		}
		s := session
		switch c.Op {
		case "continue":
			return encode(true, s.Continue(c.G))
		case "step":
			return encode(true, s.Step(c.G, c.Kind))
		case "pause":
			return encode(s.Pause(c.G), nil)
		case "breakpoints":
			return encode(s.SetBreakpoints(c.File, c.Lines), nil)
		case "stack":
			return encode(s.Stack(c.G))
		case "variables":
			return encode(s.Variables(c.G, c.Frame, c.Path))
		case "watch":
			return encode(s.Watch(c.G, c.Frame, c.Expr))
		case "goroutines":
			return encode(s.Goroutines(), nil)
		case "stop":
			s.Terminate()
			return encode(true, nil)
		}
		return encode(nil, fmt.Errorf("orden desconocida: %s", c.Op))
	}))
	js.Global().Set("godevRunner", r)
	if pm := js.Global().Get("postMessage"); pm.Type() == js.TypeFunction {
		pm.Invoke(map[string]any{"type": "godev-runner-ready"})
	}
	select {}
}
