//go:build js && wasm

// Command godev-analysis is the analysis engine compiled to WebAssembly. It exposes one global:
//
//	godevAnalysis.load(bundle Uint8Array) → error string or ""
//	godevAnalysis.call(method string, params string) → JSON string, or a Promise of it for network methods
//
// It runs inside a Web Worker of the Go Dev Studio extension; the page never blocks on it.
package main

import (
	"context"
	"encoding/json"
	"syscall/js"

	"hashcod.dev/godev/internal/api"
)

func reply(out any, err error) string {
	if err != nil {
		b, _ := json.Marshal(api.Error{Message: err.Error()})
		return string(b)
	}
	b, merr := json.Marshal(map[string]any{"result": out})
	if merr != nil {
		b, _ = json.Marshal(api.Error{Message: merr.Error()})
	}
	return string(b)
}

func main() {
	obj := js.Global().Get("Object").New()
	obj.Set("load", js.FuncOf(func(_ js.Value, args []js.Value) any {
		buf := make([]byte, args[0].Get("length").Int())
		js.CopyBytesToGo(buf, args[0])
		if err := api.LoadBundle(buf); err != nil {
			return err.Error()
		}
		return ""
	}))
	obj.Set("call", js.FuncOf(func(_ js.Value, args []js.Value) any {
		method, params := args[0].String(), []byte(args[1].String())
		if !api.Async[method] {
			return reply(api.Call(context.Background(), method, params))
		}
		return js.Global().Get("Promise").New(js.FuncOf(func(_ js.Value, p []js.Value) any {
			resolve := p[0]
			go func() { resolve.Invoke(reply(api.Call(context.Background(), method, params))) }()
			return nil
		}))
	}))
	obj.Set("version", api.Version)
	js.Global().Set("godevAnalysis", obj)
	js.Global().Call("postMessage", map[string]any{"type": "godev-analysis-ready"})
	select {}
}
