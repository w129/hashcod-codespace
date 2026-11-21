// Instalador de OpencriptG Desktop 10.1.0.
//
// Un único .exe sin dependencias: lleva dentro el programa (comprimido), la licencia, los avisos de
// terceros y el icono. Muestra el asistente (bienvenida → licencia → opciones → instalación → listo)
// en una ventana de Microsoft Edge en modo aplicación servida desde 127.0.0.1 con un token aleatorio,
// instala en la carpeta del usuario (sin permisos de administrador), crea accesos directos y la entrada
// de «Aplicaciones instaladas», y se copia como desinstalador («--uninstall»).
package main

import (
	"crypto/rand"
	"embed"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	Version   = "10.1.0"
	AppName   = "OpencriptG Desktop"
	Publisher = "Hashcod · diktatcart"
	ExeName   = "OpencriptG-Desktop.exe"
	UninstExe = "Desinstalar OpencriptG.exe"
	RegKey    = `Software\Microsoft\Windows\CurrentVersion\Uninstall\OpencriptGDesktop`
)

//go:embed ui/*
var uiFS embed.FS

//go:embed payload/*
var payloadFS embed.FS

type manifest struct {
	Version string `json:"version"`
	GzSHA   string `json:"gzSha256"`
	ExeSHA  string `json:"exeSha256"`
	ExeSize int64  `json:"exeSize"`
}

func loadManifest() (manifest, error) {
	var m manifest
	b, err := payloadFS.ReadFile("payload/manifest.json")
	if err != nil {
		return m, err
	}
	return m, json.Unmarshal(b, &m)
}

type server struct {
	token     string
	uninstall bool
	mu        sync.Mutex
	lastPing  time.Time
	pinged    bool
	busy      bool
	job       *job
	quit      chan struct{}
	quitOnce  sync.Once
}

func (s *server) stop() { s.quitOnce.Do(func() { close(s.quit) }) }

func jsonOut(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func (s *server) guard(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Setup-Token") != s.token {
			jsonOut(w, 403, map[string]string{"error": "token no válido"})
			return
		}
		h(w, r)
	}
}

func main() {
	uninstall := flag.Bool("uninstall", false, "desinstalar")
	noBrowser := flag.Bool("no-browser", false, "no abrir la ventana (pruebas)")
	port := flag.Int("port", 0, "puerto local")
	flag.Parse()
	logSetup()
	defer func() {
		if r := recover(); r != nil {
			log.Printf("error inesperado: %v", r)
			fatal(fmt.Sprintf("El instalador encontró un error inesperado: %v\n\nDetalles en %s", r, logPath()))
		}
	}()
	log.Printf("OpencriptG Setup %s · desinstalar=%v", Version, *uninstall)

	b := make([]byte, 16)
	_, _ = rand.Read(b)
	s := &server{token: hex.EncodeToString(b), uninstall: *uninstall, lastPing: time.Now(), quit: make(chan struct{})}

	ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", *port))
	if err != nil {
		fatal("No se pudo iniciar el instalador: " + err.Error())
	}
	sub, _ := fs.Sub(uiFS, "ui")
	static := http.FileServer(http.FS(sub))
	mux := http.NewServeMux()
	mux.HandleFunc("/api/info", s.guard(s.info))
	mux.HandleFunc("/api/space", s.guard(s.space))
	mux.HandleFunc("/api/browse", s.guard(s.browse))
	mux.HandleFunc("/api/install", s.guard(s.install))
	mux.HandleFunc("/api/uninstall", s.guard(s.doUninstall))
	mux.HandleFunc("/api/progress", s.guard(s.progress))
	mux.HandleFunc("/api/cancel", s.guard(s.cancel))
	mux.HandleFunc("/api/finish", s.guard(s.finish))
	mux.HandleFunc("/api/ping", s.guard(func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		if !s.pinged {
			log.Printf("ventana conectada")
		}
		s.lastPing, s.pinged = time.Now(), true
		s.mu.Unlock()
		jsonOut(w, 200, map[string]bool{"ok": true})
	}))
	mux.HandleFunc("/licencia.txt", func(w http.ResponseWriter, r *http.Request) {
		b, _ := payloadFS.ReadFile("payload/LICENCIA.txt")
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = w.Write(b)
	})
	mux.HandleFunc("/icon.png", func(w http.ResponseWriter, r *http.Request) {
		b, _ := payloadFS.ReadFile("payload/mark.png")
		w.Header().Set("Content-Type", "image/png")
		_, _ = w.Write(b)
	})
	mux.Handle("/", static)
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.Host, "127.0.0.1:") {
			http.Error(w, "host", 403)
			return
		}
		w.Header().Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		mux.ServeHTTP(w, r)
	})
	url := fmt.Sprintf("http://%s/#%s", ln.Addr().String(), s.token)
	if *uninstall {
		url = fmt.Sprintf("http://%s/?modo=desinstalar#%s", ln.Addr().String(), s.token)
	}
	log.Printf("interfaz en %s", strings.SplitN(url, "#", 2)[0])
	if *noBrowser {
		fmt.Println(url)
	} else {
		openWindow(url)
	}
	start := time.Now()
	warned := false
	go func() { _ = http.Serve(ln, handler) }()
	// la ventana manda un latido; si se cierra y no hay nada en curso, el instalador termina
	t := time.NewTicker(time.Second)
	defer t.Stop()
	grace := 40 * time.Second // primera carga de Edge
	for {
		select {
		case <-s.quit:
			time.Sleep(300 * time.Millisecond)
			return
		case <-t.C:
			s.mu.Lock()
			idle := time.Since(s.lastPing)
			busy, pinged := s.busy, s.pinged
			s.mu.Unlock()
			// la ventana no llegó a abrirse: se avisa y se ofrece el navegador predeterminado
			if !pinged && !warned && !*noBrowser && time.Since(start) > 20*time.Second {
				warned = true
				log.Printf("la ventana no se conectó en 20 s")
				s.mu.Lock()
				s.lastPing = time.Now().Add(10 * time.Minute)
				s.mu.Unlock()
				go noWindow(url)
			}
			if !busy && idle > grace {
				return
			}
			if idle < 10*time.Second {
				grace = 10 * time.Second
			}
		}
	}
}

func logPath() string { return filepath.Join(os.TempDir(), "OpencriptG-Setup.log") }

// logSetup guarda el registro de diagnóstico en %TEMP%\OpencriptG-Setup.log.
func logSetup() {
	if f, err := os.OpenFile(logPath(), os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o644); err == nil {
		log.SetOutput(f)
	}
}
