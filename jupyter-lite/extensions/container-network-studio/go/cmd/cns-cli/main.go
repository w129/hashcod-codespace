// cns-cli: the same engine for the Jupyter Server extension of a local JupyterLab (server/container_network_studio). It reads ONE
// JSON request on stdin ({"op": "validate"|"allocate"|"capabilities", ...}) and writes one JSON reply; it takes no arguments, runs
// no other program and touches no file, so the server can call it with a fixed argv and a time limit.
package main

import (
	"encoding/json"
	"io"
	"log"
	"os"

	"github.com/containernetworking/cni/pkg/version"

	"hashcod.dev/container-network-studio/internal/cni"
	"hashcod.dev/container-network-studio/internal/ipam"
	"hashcod.dev/container-network-studio/internal/runtime"
)

type request struct {
	Op         string          `json:"op"`
	Config     string          `json:"config"`
	Plugin     json.RawMessage `json:"plugin"`
	Name       string          `json:"name"`
	CNIVersion string          `json:"cniVersion"`
	State      ipam.State      `json:"state"`
	Requests   []ipam.Request  `json:"requests"`
}

func main() {
	log.SetOutput(io.Discard) // the allocator logs "Error retrieving last reserved ip" on a fresh store: expected, not an error
	enc := json.NewEncoder(os.Stdout)
	raw, err := io.ReadAll(io.LimitReader(os.Stdin, 1<<20))
	var q request
	if err != nil || json.Unmarshal(raw, &q) != nil {
		_ = enc.Encode(map[string]string{"error": "solicitud no válida"})
		os.Exit(2)
	}
	switch q.Op {
	case "validate":
		_ = enc.Encode(cni.Validate(q.Config))
	case "allocate":
		out, st, err := ipam.Allocate(q.Plugin, q.Name, q.CNIVersion, q.State, q.Requests)
		if err != nil {
			_ = enc.Encode(map[string]string{"error": err.Error()})
			return
		}
		_ = enc.Encode(map[string]any{"assigned": out, "state": st})
	case "capabilities":
		_ = enc.Encode(map[string]any{"runtime": runtime.Describe(), "versions": version.All.SupportedVersions(), "library": cni.LibraryVersion})
	default:
		_ = enc.Encode(map[string]string{"error": "operación desconocida"})
		os.Exit(2)
	}
}
