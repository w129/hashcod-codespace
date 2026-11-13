// Added to a VENDORED copy of github.com/containernetworking/cni/pkg/invoke ONLY when building the browser engine (see
// scripts/build-engine.sh): the package declares ExecutableFileExtensions for unix and windows but not for js/wasm. The browser
// engine never invokes a plugin (it cannot: there is no process to run), it only needs libcni's configuration parser to compile.

//go:build js && wasm

package invoke

// ExecutableFileExtensions is unused in the browser: plugins are never executed there.
var ExecutableFileExtensions = []string{""}
