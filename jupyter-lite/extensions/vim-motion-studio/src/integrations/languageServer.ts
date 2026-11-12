// Language servers: this JupyterLab runs in the browser without jupyterlab-lsp, so Vim Motion Studio has nothing to connect
// here. Go intelligence comes from Go Dev Studio (go/types in WebAssembly) and is reached with :GoComplete / :GoInspect.
export const LANGUAGE_SERVER_AVAILABLE = false;
