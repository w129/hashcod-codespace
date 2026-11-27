// hashcod-docmd convierte un documento a Markdown para el comando «hashcod ver» de Hashcod Command.
//
//	hashcod-docmd <nombre-del-archivo> < archivo
//
// Lee el archivo por la entrada estándar, lo convierte con internal/docmd (el mismo conversor de OpencriptG,
// sin conexión) y escribe un objeto JSON en la salida estándar: {"ok":true,"markdown":…,"format":…} o
// {"ok":false,"error":…} con código de salida 1; los dos llevan "review" (internal/filereview: huella SHA-256, nombre frente a
// contenido y, en los scripts, qué hacen sus órdenes; nada se ejecuta). No escribe nada en disco.
package main

import (
	"encoding/json"
	"fmt"
	"io"
	"os"

	"opencriptg.local/desktop/internal/docmd"
	"opencriptg.local/desktop/internal/filereview"
)

func main() {
	out := json.NewEncoder(os.Stdout)
	var review *filereview.Review
	fail := func(format string, args ...any) {
		_ = out.Encode(map[string]any{"ok": false, "error": fmt.Sprintf(format, args...), "review": review})
		os.Exit(1)
	}
	if len(os.Args) != 2 || os.Args[1] == "" || os.Args[1] == "-h" || os.Args[1] == "--help" {
		fmt.Fprintln(os.Stderr, "uso: hashcod-docmd <nombre-del-archivo> < archivo\n  ejemplo: hashcod-docmd informe.pdf < informe.pdf")
		os.Exit(2)
	}
	data, err := io.ReadAll(io.LimitReader(os.Stdin, docmd.MaxSize+1))
	if err != nil {
		fail("no se pudo leer el archivo")
	}
	r := filereview.Inspect(os.Args[1], data)
	review = &r
	if r.Kind != "" {
		fail("es un %s: no se muestra como texto", r.Kind)
	}
	if filereview.IsWide(data) { // texto UTF-16 (habitual en scripts de Windows): se pasa a UTF-8 antes de convertir
		if text, ok := filereview.Text(data); ok {
			data = []byte(text)
		}
	}
	res, err := docmd.Convert(os.Args[1], data)
	if err != nil {
		fail("%s", err.Error())
	}
	_ = out.Encode(map[string]any{"ok": true, "markdown": res.Markdown, "format": res.Format, "title": res.Title, "pages": res.Pages, "words": res.Words, "warnings": res.Warnings, "review": review})
}
