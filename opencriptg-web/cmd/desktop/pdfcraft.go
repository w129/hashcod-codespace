package main

// PdfCraft (github.com/storytold/pdfcraft, MIT OR Apache-2.0) va tal cual en web/pdfcraft/ (WebAssembly) y se abre en un iframe del
// mismo origen con ?host=parent (contrato craft-web-host). Lo que PdfCraft guarda (Guardar, Guardar como, Exportar) llega a la página
// como un mensaje «pdfcraft:save» con los bytes, y la página lo sube aquí: queda en el laboratorio, en codes/pdf/.
//   POST /api/pdf/save   cuerpo = bytes del archivo, X-File-Name = nombre (codificado como URL)
// WordCraft (github.com/storytold/wordcraft) va igual en web/wordcraft/ y guarda en codes/word/:
//   POST /api/word/save  (mismo cuerpo y cabecera; .docx al guardar, .pdf al exportar o al enviar)

import (
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"opencriptg.local/desktop/internal/engine"
)

const pdfMaxSave = 2 << 30 // 2 GB, como las subidas del Convertidor

// pdfFreeName: un nombre libre en dir (documento.pdf, documento (2).pdf, …).
func pdfFreeName(dir, name string) string {
	ext := filepath.Ext(name)
	base := strings.TrimSuffix(name, ext)
	for i := 1; i < 10000; i++ {
		cand := name
		if i > 1 {
			cand = fmt.Sprintf("%s (%d)%s", base, i, ext)
		}
		if _, err := os.Lstat(filepath.Join(dir, cand)); os.IsNotExist(err) {
			return cand
		}
	}
	return fmt.Sprintf("%s-%d%s", base, os.Getpid(), ext)
}

func (a *api) registerPdfCraft(mux *http.ServeMux) {
	mux.HandleFunc("/api/pdf/save", a.craftSave("codes/pdf", "documento.pdf"))
	mux.HandleFunc("/api/word/save", a.craftSave("codes/word", "documento.docx"))
}

// craftSave: lo que una app Craft guarda queda en folder (dentro del espacio de OpencriptG) con un nombre libre.
func (a *api) craftSave(folder, fallback string) http.HandlerFunc {
	return a.tokenGuard(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" {
			http.Error(w, "method", 405)
			return
		}
		name := strings.TrimSpace(r.Header.Get("X-File-Name"))
		if n, err := urlDecode(name); err == nil {
			name = n
		}
		clean, err := engine.CleanFileName(filepath.Base(name))
		if err != nil || clean == "" || strings.HasPrefix(clean, ".") {
			clean = fallback
		}
		dir, err := a.core.SafePath(folder)
		if err == nil {
			err = os.MkdirAll(dir, 0o700)
		}
		if err != nil {
			jsonOut(w, 500, map[string]string{"error": "no se pudo preparar " + folder})
			return
		}
		final := pdfFreeName(dir, clean)
		tmp, err := os.CreateTemp(dir, ".craft-*.part")
		if err != nil {
			jsonOut(w, 500, map[string]string{"error": err.Error()})
			return
		}
		n, err := io.Copy(tmp, io.LimitReader(r.Body, pdfMaxSave+1))
		cerr := tmp.Close()
		if err != nil || cerr != nil || n == 0 || n > pdfMaxSave {
			_ = os.Remove(tmp.Name())
			msg := "no se pudo recibir el archivo"
			if n > pdfMaxSave {
				msg = "el archivo supera 2 GB"
			} else if n == 0 {
				msg = "el archivo está vacío"
			}
			jsonOut(w, 400, map[string]string{"error": msg})
			return
		}
		if err := os.Rename(tmp.Name(), filepath.Join(dir, final)); err != nil {
			_ = os.Remove(tmp.Name())
			jsonOut(w, 500, map[string]string{"error": "no se pudo guardar"})
			return
		}
		jsonOut(w, 200, map[string]any{"path": folder + "/" + final, "name": final, "size": n})
	})
}
