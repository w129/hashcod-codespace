# Markdown editing tools

Native tools behind `/api/markdown-tools`: a Go coordinator runs the original Ruby markdownlint (`mdl` 0.18.1), Microsoft MarkItDown 0.1.9 converters and Rust presenterm 0.16.1. Documents remain in browser IndexedDB; only explicit processing actions send a temporary copy to the authenticated server.

The UI offers formatting, undo/redo, line diagnostics, explicit correction/conversion application and sandboxed HTML slides. The API retains account, plan, origin and resource guards. Runtime folders are private HTTP paths.

Limits: Markdown 1 MiB, uploads 8 MiB, generated HTML 5 MiB and 200 slides, with process deadlines and temporary-file cleanup. Presentation execution, external renderers, YAML settings, raw HTML, images and external includes are rejected. Conversion accepts PDF, DOCX, PPTX, XLSX, HTML, CSV and TXT; no OCR, plugins, external URLs or cloud conversion.

Both hosted and Windows distributions build from these sources. Checkpoint commits on the development branch may precede final verification; the completion report records the tests actually executed.
