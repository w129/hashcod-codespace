package main

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

type step struct {
	Key    string `json:"key"`
	Label  string `json:"label"`
	State  string `json:"state"` // wait · run · ok · skip · err
	Detail string `json:"detail"`
	weight float64
}

type job struct {
	mu        sync.Mutex
	Steps     []*step `json:"steps"`
	Percent   float64 `json:"percent"`
	File      string  `json:"file"`
	Done      int64   `json:"done"`
	Total     int64   `json:"total"`
	Speed     float64 `json:"speed"`
	Remaining float64 `json:"remaining"`
	Finished  bool    `json:"finished"`
	Error     string  `json:"error"`
	Cancelled bool    `json:"cancelled"`
	Summary   any     `json:"summary"`
	cancel    bool
	start     time.Time
	created   []string // para deshacer si se cancela
	dirNew    bool
}

func (j *job) set(key, state, detail string) {
	j.mu.Lock()
	defer j.mu.Unlock()
	for _, s := range j.Steps {
		if s.Key == key {
			s.State = state
			if detail != "" {
				s.Detail = detail
			}
		}
	}
	j.recalc()
}

// recalc: porcentaje = pasos terminados + fracción del paso en curso.
func (j *job) recalc() {
	var p float64
	for _, s := range j.Steps {
		switch s.State {
		case "ok", "skip":
			p += s.weight
		case "run":
			if s.Key == "exe" && j.Total > 0 {
				p += s.weight * float64(j.Done) / float64(j.Total)
			}
		}
	}
	j.Percent = p
	if el := time.Since(j.start).Seconds(); p > 0 && p < 100 && el > 0.5 {
		j.Remaining = el * (100 - p) / p
	}
}

func (j *job) cancelled() bool { j.mu.Lock(); defer j.mu.Unlock(); return j.cancel }

type installReq struct {
	Dir       string `json:"dir"`
	Desktop   bool   `json:"desktop"`
	StartMenu bool   `json:"startMenu"`
	Autostart bool   `json:"autostart"`
	Java      bool   `json:"java"`
	Purge     bool   `json:"purge"` // desinstalar: borrar también los datos
	Launch    bool   `json:"launch"`
}

func decodeJSON(r *http.Request, v any) error {
	return json.NewDecoder(io.LimitReader(r.Body, 64<<10)).Decode(v)
}

func (s *server) info(w http.ResponseWriter, r *http.Request) {
	m, _ := loadManifest()
	dir := defaultInstallDir()
	prevDir, prevVer := existingInstall()
	if prevDir != "" {
		dir = prevDir
	}
	need := m.ExeSize + 1<<20
	free, _ := freeSpace(dir)
	jsonOut(w, 200, map[string]any{
		"version": Version, "uninstall": s.uninstall, "dir": dir, "dataDir": filepath.Join(dataDir(), "workspace"),
		"previous": prevVer, "previousDir": prevDir, "needBytes": need, "freeBytes": free, "drive": driveOf(dir),
		"java": javaVersion(), "os": osName(), "exeSha": m.ExeSHA, "canBrowse": canBrowse(),
	})
}

func (s *server) space(w http.ResponseWriter, r *http.Request) {
	dir := r.URL.Query().Get("dir")
	free, err := freeSpace(dir)
	res := map[string]any{"freeBytes": free, "drive": driveOf(dir)}
	if err != nil {
		res["error"] = err.Error()
	}
	if err := validDir(dir); err != nil {
		res["invalid"] = err.Error()
	}
	jsonOut(w, 200, res)
}

func (s *server) browse(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Dir string `json:"dir"`
	}
	_ = decodeJSON(r, &q)
	s.mu.Lock()
	s.lastPing = time.Now().Add(10 * time.Minute) // el diálogo puede tardar
	s.mu.Unlock()
	dir, err := browseFolder(q.Dir)
	s.mu.Lock()
	s.lastPing = time.Now()
	s.mu.Unlock()
	if err != nil {
		jsonOut(w, 400, map[string]string{"error": err.Error()})
		return
	}
	if dir != "" && !strings.EqualFold(filepath.Base(dir), "OpencriptG") {
		dir = filepath.Join(dir, "OpencriptG")
	}
	jsonOut(w, 200, map[string]string{"dir": dir})
}

// validDir exige una ruta absoluta que no sea la raíz de una unidad ni una carpeta del sistema.
func validDir(dir string) error {
	if dir == "" || !filepath.IsAbs(dir) {
		return errors.New("elige una carpeta con ruta completa")
	}
	c := filepath.Clean(dir)
	if filepath.Dir(c) == c {
		return errors.New("no se puede instalar en la raíz de la unidad")
	}
	low := strings.ToLower(c)
	for _, bad := range systemDirs() {
		if bad != "" && (low == strings.ToLower(bad)) {
			return errors.New("elige una subcarpeta, no una carpeta del sistema")
		}
	}
	return nil
}

func (s *server) progress(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	j := s.job
	s.mu.Unlock()
	if j == nil {
		jsonOut(w, 200, map[string]any{"idle": true})
		return
	}
	j.mu.Lock()
	defer j.mu.Unlock()
	jsonOut(w, 200, j)
}

func (s *server) cancel(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	j := s.job
	s.mu.Unlock()
	if j != nil {
		j.mu.Lock()
		j.cancel = true
		fin := j.Finished
		j.mu.Unlock()
		if !fin {
			jsonOut(w, 200, map[string]bool{"cancelling": true})
			return
		}
	}
	jsonOut(w, 200, map[string]bool{"closed": true})
	s.stop()
}

func (s *server) finish(w http.ResponseWriter, r *http.Request) {
	var q installReq
	_ = decodeJSON(r, &q)
	s.mu.Lock()
	j := s.job
	s.mu.Unlock()
	if q.Launch && j != nil && j.Error == "" && !j.Cancelled && !s.uninstall {
		if sum, ok := j.Summary.(map[string]any); ok {
			if dir, ok := sum["dir"].(string); ok {
				if err := launchApp(dir); err != nil {
					log.Printf("abrir: %v", err)
				}
			}
		}
	}
	jsonOut(w, 200, map[string]bool{"ok": true})
	s.stop()
}

func (s *server) startJob(steps []*step, run func(j *job) error) (*job, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.busy {
		return nil, errors.New("ya hay una operación en curso")
	}
	j := &job{Steps: steps, start: time.Now()}
	s.job, s.busy = j, true
	go func() {
		err := run(j)
		j.mu.Lock()
		if err != nil {
			if j.cancel {
				j.Cancelled = true
			} else {
				j.Error = err.Error()
			}
			for _, st := range j.Steps {
				if st.State == "run" {
					st.State = "err"
				}
			}
		} else {
			j.Percent = 100
		}
		j.Finished = true
		j.Remaining = 0
		j.mu.Unlock()
		s.mu.Lock()
		s.busy = false
		s.lastPing = time.Now()
		s.mu.Unlock()
	}()
	return j, nil
}

func (s *server) install(w http.ResponseWriter, r *http.Request) {
	var q installReq
	if err := decodeJSON(r, &q); err != nil {
		jsonOut(w, 400, map[string]string{"error": "petición no válida"})
		return
	}
	q.Dir = filepath.Clean(strings.TrimSpace(q.Dir))
	if err := validDir(q.Dir); err != nil {
		jsonOut(w, 400, map[string]string{"error": err.Error()})
		return
	}
	m, err := loadManifest()
	if err != nil {
		jsonOut(w, 500, map[string]string{"error": "paquete dañado: falta el manifiesto"})
		return
	}
	if free, err := freeSpace(q.Dir); err == nil && free > 0 && free < uint64(m.ExeSize)+2<<20 {
		jsonOut(w, 400, map[string]string{"error": "no hay espacio suficiente en " + driveOf(q.Dir)})
		return
	}
	if exe := filepath.Join(q.Dir, ExeName); appRunning(exe) {
		jsonOut(w, 409, map[string]string{"error": "OpencriptG está abierto. Ciérralo (también su ventana de consola) y pulsa «Instalar» otra vez."})
		return
	}
	steps := []*step{
		{Key: "verify", Label: "Verificación del paquete (SHA-256)", State: "wait", weight: 6},
		{Key: "exe", Label: "Programa principal (" + ExeName + ")", State: "wait", weight: 70},
		{Key: "files", Label: "Licencia, avisos, icono y desinstalador", State: "wait", weight: 10},
		{Key: "java", Label: "Verificador Java con ZXing", State: "wait", weight: 2},
		{Key: "data", Label: "Carpeta de datos cifrados", State: "wait", weight: 2},
		{Key: "links", Label: "Accesos directos y registro de Windows", State: "wait", weight: 10},
	}
	_, err = s.startJob(steps, func(j *job) error { return s.runInstall(j, q, m) })
	if err != nil {
		jsonOut(w, 409, map[string]string{"error": err.Error()})
		return
	}
	jsonOut(w, 200, map[string]bool{"started": true})
}

func (s *server) runInstall(j *job, q installReq, m manifest) (err error) {
	defer func() {
		if err != nil && j.cancelled() {
			rollback(j)
			err = errors.New("instalación cancelada")
		}
	}()
	check := func() error {
		if j.cancelled() {
			return errors.New("cancelado")
		}
		return nil
	}
	// 1 · verificación del paquete
	j.set("verify", "run", "")
	gz, err := payloadFS.ReadFile("payload/app.exe.gz")
	if err != nil {
		return errors.New("paquete dañado: falta el programa")
	}
	sum := sha256.Sum256(gz)
	if hex.EncodeToString(sum[:]) != m.GzSHA {
		return errors.New("el paquete no supera la verificación SHA-256: descarga el instalador de nuevo")
	}
	j.set("verify", "ok", m.ExeSHA[:8]+"…")
	if err := check(); err != nil {
		return err
	}
	// 2 · programa principal (descompresión con progreso y verificación del resultado)
	if _, err := os.Stat(q.Dir); os.IsNotExist(err) {
		j.dirNew = true
	}
	if err := os.MkdirAll(q.Dir, 0o755); err != nil {
		return fmt.Errorf("no se pudo crear la carpeta: %v", err)
	}
	j.mu.Lock()
	j.Total, j.File = m.ExeSize, "app.exe.gz → "+ExeName
	j.mu.Unlock()
	j.set("exe", "run", "")
	dst := filepath.Join(q.Dir, ExeName)
	tmp := dst + ".nuevo"
	zr, err := gzip.NewReader(bytes.NewReader(gz))
	if err != nil {
		return errors.New("paquete dañado")
	}
	f, err := os.Create(tmp)
	if err != nil {
		return fmt.Errorf("no se pudo escribir en la carpeta: %v", err)
	}
	j.created = append(j.created, tmp)
	h := sha256.New()
	buf := make([]byte, 256<<10)
	var done int64
	t0 := time.Now()
	for {
		if err := check(); err != nil {
			f.Close()
			return err
		}
		n, rerr := zr.Read(buf)
		if n > 0 {
			if _, werr := f.Write(buf[:n]); werr != nil {
				f.Close()
				return fmt.Errorf("error al escribir: %v", werr)
			}
			h.Write(buf[:n])
			done += int64(n)
			j.mu.Lock()
			j.Done = done
			if el := time.Since(t0).Seconds(); el > 0 {
				j.Speed = float64(done) / el
			}
			j.recalc()
			j.mu.Unlock()
		}
		if rerr == io.EOF {
			break
		}
		if rerr != nil {
			f.Close()
			return errors.New("paquete dañado al descomprimir")
		}
	}
	if err := f.Close(); err != nil {
		return err
	}
	if hex.EncodeToString(h.Sum(nil)) != m.ExeSHA || done != m.ExeSize {
		return errors.New("el programa extraído no coincide con su huella SHA-256")
	}
	if _, err := os.Stat(dst); err == nil {
		old := dst + ".anterior"
		_ = os.Remove(old)
		if err := os.Rename(dst, old); err != nil {
			return errors.New("no se pudo reemplazar la versión anterior: cierra OpencriptG y reintenta")
		}
		defer os.Remove(old)
	}
	if err := os.Rename(tmp, dst); err != nil {
		return err
	}
	j.created = append(j.created[:len(j.created)-1], dst)
	j.set("exe", "ok", fmt.Sprintf("%.1f MB", float64(m.ExeSize)/(1<<20)))
	if err := check(); err != nil {
		return err
	}
	// 3 · archivos de apoyo y desinstalador
	j.set("files", "run", "")
	for _, f := range []struct{ src, dst string }{{"payload/LICENCIA.txt", "LICENCIA.txt"}, {"payload/THIRD-PARTY-NOTICES.md", "THIRD-PARTY-NOTICES.md"}, {"payload/OpencriptG.ico", "OpencriptG.ico"}, {"payload/LEEME.txt", "LEEME.txt"}} {
		b, err := payloadFS.ReadFile(f.src)
		if err != nil {
			continue
		}
		p := filepath.Join(q.Dir, f.dst)
		if err := os.WriteFile(p, b, 0o644); err != nil {
			return err
		}
		j.created = append(j.created, p)
	}
	if self, err := os.Executable(); err == nil {
		un := filepath.Join(q.Dir, UninstExe)
		if !strings.EqualFold(filepath.Clean(self), filepath.Clean(un)) {
			if err := copyFile(self, un); err != nil {
				return fmt.Errorf("no se pudo crear el desinstalador: %v", err)
			}
			j.created = append(j.created, un)
		}
	}
	j.set("files", "ok", "")
	// 4 · Java (el verificador va dentro del programa; aquí solo se comprueba)
	j.set("java", "run", "")
	if !q.Java {
		j.set("java", "skip", "no elegido")
	} else if v := javaVersion(); v != "" {
		j.set("java", "ok", "Java "+v)
	} else {
		j.set("java", "skip", "Java no instalado · opcional")
	}
	// 5 · carpeta de datos (la base de datos cifrada se crea al primer desbloqueo)
	j.set("data", "run", "")
	ws := filepath.Join(dataDir(), "workspace")
	if err := os.MkdirAll(ws, 0o700); err != nil {
		return fmt.Errorf("no se pudo crear la carpeta de datos: %v", err)
	}
	j.set("data", "ok", "")
	if err := check(); err != nil {
		return err
	}
	// 6 · accesos directos, «Aplicaciones instaladas» e inicio con Windows
	j.set("links", "run", "")
	links, err := createShortcuts(q.Dir, q.Desktop, q.StartMenu)
	if err != nil {
		return fmt.Errorf("accesos directos: %v", err)
	}
	if err := registerUninstall(q.Dir, m.ExeSize/1024+64); err != nil {
		return fmt.Errorf("registro de Windows: %v", err)
	}
	if err := setAutostart(q.Dir, q.Autostart); err != nil {
		return fmt.Errorf("inicio con Windows: %v", err)
	}
	rec := map[string]any{"version": Version, "dir": q.Dir, "installed": time.Now().Format(time.RFC3339), "shortcuts": links, "autostart": q.Autostart, "files": []string{ExeName, "LICENCIA.txt", "THIRD-PARTY-NOTICES.md", "OpencriptG.ico", "LEEME.txt", UninstExe}}
	rb, _ := json.MarshalIndent(rec, "", "  ")
	_ = os.WriteFile(filepath.Join(q.Dir, "install.json"), rb, 0o644)
	where := []string{}
	if q.Desktop {
		where = append(where, "Escritorio")
	}
	if q.StartMenu {
		where = append(where, "Inicio")
	}
	if len(where) == 0 {
		where = append(where, "ninguno")
	}
	j.set("links", "ok", strings.Join(where, " · "))
	j.mu.Lock()
	ok := 0
	for _, st := range j.Steps {
		if st.State == "ok" || st.State == "skip" {
			ok++
		}
	}
	j.Summary = map[string]any{"dir": q.Dir, "version": Version, "components": fmt.Sprintf("%d de %d verificados", ok, len(j.Steps)), "shortcuts": strings.Join(where, " · "), "exe": dst}
	j.mu.Unlock()
	return nil
}

func rollback(j *job) {
	for i := len(j.created) - 1; i >= 0; i-- {
		_ = os.Remove(j.created[i])
	}
	if j.dirNew && len(j.created) > 0 {
		_ = os.Remove(filepath.Dir(j.created[0]))
	}
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o755)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}

// ── desinstalación ──

func (s *server) doUninstall(w http.ResponseWriter, r *http.Request) {
	var q installReq
	_ = decodeJSON(r, &q)
	dir, _ := existingInstall()
	if dir == "" {
		if self, err := os.Executable(); err == nil {
			dir = filepath.Dir(self)
		}
	}
	if _, err := os.Stat(filepath.Join(dir, ExeName)); err != nil {
		jsonOut(w, 404, map[string]string{"error": "no se encontró OpencriptG instalado"})
		return
	}
	if appRunning(filepath.Join(dir, ExeName)) {
		jsonOut(w, 409, map[string]string{"error": "OpencriptG está abierto. Ciérralo y pulsa «Desinstalar» otra vez."})
		return
	}
	steps := []*step{
		{Key: "links", Label: "Accesos directos e inicio con Windows", State: "wait", weight: 25},
		{Key: "files", Label: "Archivos del programa", State: "wait", weight: 50},
		{Key: "reg", Label: "Registro de «Aplicaciones instaladas»", State: "wait", weight: 15},
		{Key: "data", Label: "Datos cifrados y base de datos", State: "wait", weight: 10},
	}
	_, err := s.startJob(steps, func(j *job) error {
		j.set("links", "run", "")
		removeShortcuts()
		_ = setAutostart(dir, false)
		j.set("links", "ok", "")
		j.set("files", "run", "")
		for _, f := range []string{ExeName, "LICENCIA.txt", "THIRD-PARTY-NOTICES.md", "OpencriptG.ico", "LEEME.txt", "install.json", ExeName + ".anterior"} {
			_ = os.Remove(filepath.Join(dir, f))
		}
		j.set("files", "ok", "")
		j.set("reg", "run", "")
		_ = unregisterUninstall()
		j.set("reg", "ok", "")
		j.set("data", "run", "")
		if q.Purge {
			if err := os.RemoveAll(dataDir()); err != nil {
				return fmt.Errorf("no se pudieron borrar los datos: %v", err)
			}
			j.set("data", "ok", "borrados")
		} else {
			j.set("data", "skip", "se conservan en "+dataDir())
		}
		scheduleSelfDelete(dir)
		j.mu.Lock()
		j.Summary = map[string]any{"dir": dir, "purged": q.Purge}
		j.mu.Unlock()
		return nil
	})
	if err != nil {
		jsonOut(w, 409, map[string]string{"error": err.Error()})
		return
	}
	jsonOut(w, 200, map[string]bool{"started": true})
}
