//go:build js && wasm

// The Container Network Studio engine in the browser: exposes globalThis.cnsEngine with validate, allocate and capabilities.
// Every call takes and returns JSON strings, so the TypeScript side owns the types (src/integrations/cni.ts).
package main

import (
	"encoding/json"
	"io"
	"log"
	"syscall/js"

	"github.com/containernetworking/cni/pkg/version"

	"hashcod.dev/container-network-studio/internal/cni"
	"hashcod.dev/container-network-studio/internal/ipam"
	"hashcod.dev/container-network-studio/internal/runtime"
)

func reply(v any) any {
	b, err := json.Marshal(v)
	if err != nil {
		return `{"error":"` + err.Error() + `"}`
	}
	return string(b)
}

type allocIn struct {
	Plugin     json.RawMessage `json:"plugin"`
	Name       string          `json:"name"`
	CNIVersion string          `json:"cniVersion"`
	State      ipam.State      `json:"state"`
	Requests   []ipam.Request  `json:"requests"`
}

func main() {
	log.SetOutput(io.Discard) // the allocator logs "Error retrieving last reserved ip" on a fresh store: expected, not an error
	engine := js.Global().Get("Object").New()
	engine.Set("validate", js.FuncOf(func(_ js.Value, args []js.Value) any {
		if len(args) < 1 {
			return reply(map[string]string{"error": "falta la configuración"})
		}
		return reply(cni.Validate(args[0].String()))
	}))
	engine.Set("allocate", js.FuncOf(func(_ js.Value, args []js.Value) any {
		var in allocIn
		if len(args) < 1 || json.Unmarshal([]byte(args[0].String()), &in) != nil {
			return reply(map[string]string{"error": "solicitud no válida"})
		}
		out, st, err := ipam.Allocate(in.Plugin, in.Name, in.CNIVersion, in.State, in.Requests)
		if err != nil {
			return reply(map[string]string{"error": err.Error()})
		}
		return reply(map[string]any{"assigned": out, "state": st})
	}))
	engine.Set("capabilities", js.FuncOf(func(_ js.Value, _ []js.Value) any {
		return reply(map[string]any{"runtime": runtime.Describe(), "versions": version.All.SupportedVersions(), "library": cni.LibraryVersion})
	}))
	js.Global().Set("cnsEngine", engine)
	js.Global().Call("dispatchEvent", js.Global().Get("Event").New("cns-engine-ready"))
	select {}
}
