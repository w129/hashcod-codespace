# Markdown editing tools

Native tools behind `/api/markdown-tools`: a Go coordinator runs the original Ruby markdownlint (`mdl` 0.18.1), Microsoft MarkItDown 0.1.9 converters and Rust presenterm 0.16.1. Documents remain in browser IndexedDB; only explicit processing actions send a temporary copy to the authenticated server.

The UI offers formatting, undo/redo, line diagnostics, explicit correction/conversion application and sandboxed HTML slides. The API retains account, plan, origin and resource guards. Runtime folders are private HTTP paths.

Limits: Markdown 1 MiB, uploads 8 MiB, generated HTML 5 MiB and 200 slides, with process deadlines and temporary-file cleanup. Presentation execution, external renderers, YAML settings, raw HTML, images and external includes are rejected. Conversion accepts PDF, DOCX, PPTX, XLSX, HTML, CSV and TXT; no OCR, plugins, external URLs or cloud conversion.

Build Linux: `go build -buildvcs=false -o ../bin/hashcod-markdown .` from `go/`, install the pinned Python requirements/constraints and Ruby Gemfile/lock, then run `python install_presenterm.py`. Docker performs these steps automatically. `MARKDOWN_PYTHON_BIN`, `MARKDOWN_MDL_BIN` (or `MARKDOWN_RUBY_BIN` + `MARKDOWN_MDL_SCRIPT`) can point to trusted installed runtimes. Go defaults to the executable-relative tool root; PHP fixes this root itself.

Windows CI uses `build-desktop.ps1`: Go executable in `bin/`, original Presenterm in `bin/`, frozen Python converter in `runtime/converter/`, portable Ruby in `runtime/ruby/` with locked gems. It tests all seven conversion formats plus actual lint/fix/Rust output. Python wheels were resolved for both Linux3.11 and Windows3.13; native Windows installer execution remains unverified in this session.

Run `python test_native.py`, PHP bridge and browser tests described in `MARKDOWN_LIBRARY.md`. Keep the server tool directory private. Convert only explicit user uploads; no URLs or plugins are accepted. An Office file with external relationships is rejected; export a copy without those links. Generated HTML slides use original Presenterm and no PDF export or external diagrams are promised.
