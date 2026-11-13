// Package runtime describes what this engine can and cannot do where it runs. In the browser (js/wasm) there is no kernel, no
// network namespace and no container runtime: the engine is limited to reading, validating and simulating configuration.
package runtime

import goruntime "runtime"

// Capabilities of this build.
type Capabilities struct {
	OS                 string   `json:"os"`
	Arch               string   `json:"arch"`
	CanExecutePlugins  bool     `json:"canExecutePlugins"`
	CanReadHostNetwork bool     `json:"canReadHostNetwork"`
	Operations         []string `json:"operations"`
}

// Describe reports the capabilities of the current build honestly.
func Describe() Capabilities {
	return Capabilities{OS: goruntime.GOOS, Arch: goruntime.GOARCH, CanExecutePlugins: false, CanReadHostNetwork: false,
		Operations: []string{"validate", "allocate", "versions"}}
}
