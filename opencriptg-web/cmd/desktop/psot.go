package main

// PSOT (Constancia PSOT, src/psot.ts): la emisión va a la plataforma (/api/constancia/seal, mismo origen y con la sesión del
// administrador); aquí solo está lo que el laboratorio aporta a la vista previa de los códigos del certificado:
//   POST /api/barcode {text} → {widths, modules}: anchos barra/espacio del Code 128 (el mismo motor que Etiquetas), para dibujarlo.
//   El QR usa /api/qr {action:"make"} (filas de módulos).

import (
	"errors"
	"net/http"

	"opencriptg.local/desktop/internal/label"
)

type barcodeReq struct {
	Text string `json:"text"`
}

func (a *api) barcodeTool(q barcodeReq) (map[string]any, int, error) {
	if len(q.Text) > 48 {
		return nil, 400, errors.New("Code 128: máximo 48 caracteres en el certificado")
	}
	_, widths, err := label.Encode128(q.Text)
	if err != nil {
		return nil, 400, err
	}
	return map[string]any{"widths": widths, "modules": label.Modules(widths)}, 200, nil
}

func (a *api) registerPsot(mux *http.ServeMux) {
	mux.HandleFunc("/api/barcode", jsonHandler(a, 4<<10, a.barcodeTool))
}
