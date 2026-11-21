package main

// Registros: hojas de cálculo con Univer (Apache-2.0). Cada libro se guarda cifrado en la base interna
// (guardado automático desde la interfaz) y se exporta a .xlsx/.csv con el conversor propio de internal/sheet.

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"opencriptg.local/desktop/internal/engine"
	"opencriptg.local/desktop/internal/sheet"
	"opencriptg.local/desktop/internal/store"
)

type sheetReq struct {
	Action   string          `json:"action"`
	ID       int64           `json:"id"`
	DocID    int64           `json:"docId"`
	Name     string          `json:"name"`
	Template string          `json:"template"`
	Data     string          `json:"data"`
	Snapshot json.RawMessage `json:"snapshot"`
	Format   string          `json:"format"`
	Mode     string          `json:"mode"`
}

const sheetMaxSnapshot = 24 << 20

type sheetTemplate struct {
	ID, Name, Desc string
}

var sheetTemplates = []sheetTemplate{
	{"blank", "Libro en blanco", "Una hoja vacía"},
	{"registro", "Registro general", "Fecha, descripción, responsable, estado y notas"},
	{"codigos", "Registro de códigos generados", "Todo lo generado en OpencriptG, con su huella SHA-256 (sin el valor)"},
	{"activos", "Inventario de activos digitales", "Archivo, DNI, tamaño, código asignado, estándar y bits"},
	{"incidencias", "Registro de accesos e incidencias", "Fecha y hora, equipo, evento, gravedad y acción"},
	{"gastos", "Control de gastos", "Importe, IVA y total con fórmulas"},
}

func (a *api) sheetTemplate(id, name string) (*sheet.Workbook, error) {
	var tpl *sheetTemplate
	for i := range sheetTemplates {
		if sheetTemplates[i].ID == id {
			tpl = &sheetTemplates[i]
		}
	}
	if tpl == nil {
		return nil, errors.New("plantilla desconocida")
	}
	if strings.TrimSpace(name) == "" {
		name = tpl.Name
	}
	w := sheet.New(name)
	// colores claros: Univer los invierte en modo oscuro y en Excel quedan como cabecera clásica
	head := w.StyleID(&sheet.Style{Bl: 1, Cl: &sheet.Color{RGB: "#14365E"}, Bg: &sheet.Color{RGB: "#DCE8F7"}, Vt: 2})
	date := w.StyleID(&sheet.Style{N: &sheet.NumFmt{Pattern: "dd/mm/yyyy"}})
	dateTime := w.StyleID(&sheet.Style{N: &sheet.NumFmt{Pattern: "dd/mm/yyyy hh:mm"}})
	money := w.StyleID(&sheet.Style{N: &sheet.NumFmt{Pattern: "#,##0.00"}})
	pct := w.StyleID(&sheet.Style{N: &sheet.NumFmt{Pattern: "0%"}})
	bold := w.StyleID(&sheet.Style{Bl: 1})
	sid := func(id string) json.RawMessage { return json.RawMessage(strconv.Quote(id)) }
	str := func(s string) *sheet.Cell { return &sheet.Cell{V: s, T: sheet.TString} }
	num := func(f float64, st string) *sheet.Cell {
		c := &sheet.Cell{V: f, T: sheet.TNumber}
		if st != "" {
			c.S = sid(st)
		}
		return c
	}
	today := float64(time.Now().Unix())/86400 + 25569
	header := func(sh *sheet.Sheet, cols []string, widths []float64) {
		for c, t := range cols {
			sh.Set(0, c, &sheet.Cell{V: t, T: sheet.TString, S: sid(head)})
			if c < len(widths) {
				sh.ColumnData[c] = &sheet.Dim{W: widths[c]}
			}
		}
		sh.RowData[0] = &sheet.Dim{H: 30}
		sh.Freeze = &sheet.Freeze{YSplit: 1, StartRow: 1}
	}
	switch tpl.ID {
	case "blank":
		w.AddSheet("Hoja1")
	case "registro":
		sh := w.AddSheet("Registro")
		header(sh, []string{"Fecha", "Descripción", "Responsable", "Estado", "Notas"}, []float64{110, 320, 160, 120, 300})
		sh.Set(1, 0, num(float64(int(today)), date))
		sh.Set(1, 1, str("Primer registro"))
		sh.Set(1, 3, str("Pendiente"))
	case "codigos":
		sh := w.AddSheet("Códigos")
		header(sh, []string{"Fecha", "Herramienta", "Tipo", "Etiqueta", "Huella SHA-256", "Longitud"}, []float64{150, 140, 200, 220, 220, 90})
		r := 1
		if a.db != nil {
			var after int64
			for r < 5001 {
				rows, err := a.db.CodesAfter(after, 500)
				if err != nil || len(rows) == 0 {
					break
				}
				for _, c := range rows {
					after = c.ID
					ts, _ := time.Parse(time.RFC3339Nano, c.TS)
					if ts.IsZero() {
						ts, _ = time.Parse(time.RFC3339, c.TS)
					}
					sum := sha256.Sum256([]byte(c.Code.Value))
					if !ts.IsZero() {
						sh.Set(r, 0, num(float64(ts.Local().Unix()+int64(tzOffset(ts)))/86400+25569, dateTime))
					}
					sh.Set(r, 1, str(c.Code.Tool))
					sh.Set(r, 2, str(c.Code.Type))
					sh.Set(r, 3, str(c.Code.Label))
					sh.Set(r, 4, str(hex.EncodeToString(sum[:8])+"…"))
					sh.Set(r, 5, num(float64(len(c.Code.Value)), ""))
					r++
				}
			}
		}
		sh.Set(r+1, 0, &sheet.Cell{V: "Total", T: sheet.TString, S: sid(bold)})
		sh.Set(r+1, 1, &sheet.Cell{F: fmt.Sprintf("=COUNTA(C2:C%d)", max(r, 2)), S: sid(bold)})
	case "activos":
		sh := w.AddSheet("Activos")
		header(sh, []string{"Activo", "Archivo", "DNI", "Tamaño", "Código asignado", "Estándar", "Bits", "Fecha"}, []float64{180, 220, 120, 100, 180, 100, 70, 110})
		sh.Set(1, 0, str("HSC-0001"))
		sh.Set(1, 5, str("NIST"))
		sh.Set(1, 7, num(float64(int(today)), date))
	case "incidencias":
		sh := w.AddSheet("Incidencias")
		header(sh, []string{"Fecha y hora", "Equipo", "Evento", "Gravedad", "Acción tomada", "Cerrada"}, []float64{150, 140, 280, 100, 280, 80})
		sh.Set(1, 0, num(float64(time.Now().Unix()+int64(tzOffset(time.Now())))/86400+25569, dateTime))
		sh.Set(1, 2, str("Inicio del registro"))
		sh.Set(1, 3, str("Baja"))
		sh.Set(1, 5, &sheet.Cell{V: false, T: sheet.TBoolean})
	case "gastos":
		sh := w.AddSheet("Gastos")
		header(sh, []string{"Fecha", "Concepto", "Categoría", "Importe", "IVA", "Total"}, []float64{110, 260, 140, 110, 80, 120})
		for i, x := range []struct {
			c, k string
			v    float64
		}{{"Licencias", "Software", 120}, {"Servidor", "Infraestructura", 45.5}, {"Formación", "Personal", 300}} {
			r := i + 1
			sh.Set(r, 0, num(float64(int(today)), date))
			sh.Set(r, 1, str(x.c))
			sh.Set(r, 2, str(x.k))
			sh.Set(r, 3, num(x.v, money))
			sh.Set(r, 4, num(0.18, pct))
			sh.Set(r, 5, &sheet.Cell{F: fmt.Sprintf("=D%d*(1+E%d)", r+1, r+1), S: sid(money)})
		}
		sh.Set(5, 2, &sheet.Cell{V: "Total", T: sheet.TString, S: sid(bold)})
		sh.Set(5, 3, &sheet.Cell{F: "=SUM(D2:D5)", S: sid(money)})
		sh.Set(5, 5, &sheet.Cell{F: "=SUM(F2:F5)", S: sid(money)})
	}
	for _, s := range w.Sheets {
		s.RowCount, s.ColumnCount = max(s.RowCount+100, 1000), max(s.ColumnCount+6, 26)
	}
	return w, nil
}

func tzOffset(t time.Time) int { _, off := t.Local().Zone(); return off }

func sheetSummary(r store.SheetRecord) map[string]any {
	return map[string]any{"id": r.ID, "ts": r.TS, "created": r.Created, "name": r.Name, "source": r.Source, "sheets": r.Sheets, "cells": r.Cells, "sha": r.SHA}
}

// sheetStore valida el libro, calcula sus datos y lo guarda cifrado.
func (a *api) sheetStore(id int64, name, source, created string, raw []byte) (*store.SheetRecord, error) {
	if len(raw) > sheetMaxSnapshot {
		return nil, errors.New("el libro es demasiado grande para guardarlo")
	}
	w, err := sheet.Parse(raw)
	if err != nil {
		return nil, err
	}
	name = strings.TrimSpace(name)
	if name == "" {
		name = w.Name
	}
	if name == "" {
		name = "Libro sin nombre"
	}
	if r := []rune(name); len(r) > 120 {
		name = string(r[:120])
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	if created == "" {
		created = now
	}
	sum := sha256.Sum256(raw)
	rec := store.SheetRecord{ID: id, TS: now, Created: created, Name: name, Source: source, Sheets: len(w.Sheets), Cells: w.Count(), SHA: hex.EncodeToString(sum[:]), Snapshot: raw}
	nid, err := a.db.PutSheet(rec)
	if err != nil {
		return nil, err
	}
	rec.ID = nid
	return &rec, nil
}

func (a *api) sheetsAPI(q sheetReq) (map[string]any, int, error) {
	if a.db == nil {
		return nil, 503, errors.New("la base de datos interna no está disponible")
	}
	open := func(w *sheet.Workbook, name, source string) (map[string]any, int, error) {
		w.Name = name
		raw, _ := json.Marshal(w)
		rec, err := a.sheetStore(0, name, source, "", raw)
		if err != nil {
			return nil, 400, err
		}
		out := sheetSummary(*rec)
		return map[string]any{"sheet": out, "snapshot": json.RawMessage(raw)}, 200, nil
	}
	switch q.Action {
	case "templates":
		out := []map[string]string{}
		for _, t := range sheetTemplates {
			out = append(out, map[string]string{"id": t.ID, "name": t.Name, "desc": t.Desc})
		}
		return map[string]any{"templates": out}, 200, nil
	case "list":
		recs, err := a.db.SheetList()
		if err != nil {
			return nil, 500, err
		}
		out := []map[string]any{}
		for _, r := range recs {
			out = append(out, sheetSummary(r))
		}
		return map[string]any{"sheets": out}, 200, nil
	case "new":
		w, err := a.sheetTemplate(q.Template, q.Name)
		if err != nil {
			return nil, 400, err
		}
		return open(w, w.Name, "plantilla: "+q.Template)
	case "import":
		name := strings.TrimSpace(filepath.Base(q.Name))
		b64 := q.Data
		if i := strings.Index(b64, ","); strings.HasPrefix(b64, "data:") && i > 0 {
			b64 = b64[i+1:]
		}
		raw, err := base64.StdEncoding.DecodeString(b64)
		if err != nil {
			return nil, 400, errors.New("archivo no válido")
		}
		w, err := sheet.Read(name, raw)
		if err != nil {
			return nil, 400, err
		}
		return open(w, strings.TrimSuffix(name, filepath.Ext(name)), "archivo: "+name)
	case "fromDoc":
		ix, err := a.docs()
		if err != nil {
			return nil, 503, err
		}
		var name string
		ix.mu.Lock()
		for _, it := range ix.items {
			if it.rec.ID == q.DocID {
				name = it.rec.Name
			}
		}
		ix.mu.Unlock()
		if name == "" {
			return nil, 404, errors.New("documento no encontrado")
		}
		if !sheet.Supported(name) {
			return nil, 400, errors.New("ese documento no es una hoja de cálculo (.xlsx, .ods, .csv)")
		}
		raw, err := a.db.DocFile(q.DocID)
		if err != nil {
			return nil, 404, err
		}
		w, err := sheet.Read(name, raw)
		if err != nil {
			return nil, 400, err
		}
		return open(w, strings.TrimSuffix(name, filepath.Ext(name)), "documento: "+name)
	case "get":
		r, err := a.db.Sheet(q.ID)
		if err != nil {
			return nil, 404, err
		}
		return map[string]any{"sheet": sheetSummary(*r), "snapshot": r.Snapshot}, 200, nil
	case "save", "rename", "duplicate":
		r, err := a.db.Sheet(q.ID)
		if err != nil {
			return nil, 404, err
		}
		raw := []byte(r.Snapshot)
		if q.Action == "save" {
			if len(q.Snapshot) == 0 {
				return nil, 400, errors.New("falta el libro")
			}
			raw = q.Snapshot
		}
		name := r.Name
		if q.Name != "" {
			name = q.Name
		}
		id, created, source := r.ID, r.Created, r.Source
		if q.Action == "duplicate" {
			id, created, source = 0, "", "copia de: "+r.Name
			if q.Name == "" {
				name = r.Name + " (copia)"
			}
		}
		if q.Action == "rename" || q.Action == "duplicate" { // el nombre también va dentro del libro
			var m map[string]json.RawMessage
			if json.Unmarshal(raw, &m) == nil {
				m["name"], _ = json.Marshal(name)
				raw, _ = json.Marshal(m)
			}
		}
		rec, err := a.sheetStore(id, name, source, created, raw)
		if err != nil {
			return nil, 400, err
		}
		return map[string]any{"sheet": sheetSummary(*rec)}, 200, nil
	case "delete":
		if err := a.db.DeleteSheet(q.ID); err != nil {
			return nil, 500, err
		}
		return map[string]any{"deleted": q.ID}, 200, nil
	case "export":
		r, err := a.db.Sheet(q.ID)
		if err != nil {
			return nil, 404, err
		}
		raw := []byte(r.Snapshot)
		if len(q.Snapshot) > 0 { // lo que hay en pantalla, aunque aún no se haya guardado
			raw = q.Snapshot
		}
		w, err := sheet.Parse(raw)
		if err != nil {
			return nil, 400, err
		}
		base, _ := engine.CleanFileName(r.Name)
		if base == "" {
			base = "libro"
		}
		var data []byte
		var name string
		switch q.Format {
		case "xlsx", "":
			if data, err = sheet.WriteXLSX(w); err != nil {
				return nil, 500, err
			}
			name = base + ".xlsx"
		case "csv":
			ss := w.Ordered()
			if len(ss) == 0 {
				return nil, 400, errors.New("el libro no tiene hojas")
			}
			data, name = sheet.WriteCSV(ss[0], ','), base+".csv"
		case "md":
			data, name = []byte(sheet.Markdown(w, 2000)), base+".md"
		default:
			return nil, 400, errors.New("formato no válido")
		}
		if q.Mode == "folder" { // codes/hojas/<nombre>.xlsx y se abre la carpeta desde la interfaz
			abs, err := a.core.SafePath("codes/hojas/" + name)
			if err != nil {
				return nil, 400, err
			}
			if err := os.MkdirAll(filepath.Dir(abs), 0o700); err != nil {
				return nil, 500, err
			}
			if err := os.WriteFile(abs, data, 0o600); err != nil {
				return nil, 500, err
			}
			return map[string]any{"saved": map[string]string{"path": "codes/hojas/" + name}}, 200, nil
		}
		target, cancelled, status, err := saveExternal(name, data, q.Mode)
		if err != nil {
			return nil, status, err
		}
		return map[string]any{"saved": target, "cancelled": cancelled}, 200, nil
	}
	return nil, 400, errors.New("acción no válida")
}

func (a *api) registerSheets(mux *http.ServeMux) {
	mux.HandleFunc("/api/sheets", jsonHandler(a, 40<<20, a.sheetsAPI))
}
