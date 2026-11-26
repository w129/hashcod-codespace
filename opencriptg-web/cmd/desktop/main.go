package main

import (
	"os/signal"
	"regexp"
	"sync"
	"syscall"

	"bytes"
	"compress/gzip"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"opencriptg.local/desktop/internal/store"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	desktop "opencriptg.local/desktop"
	"opencriptg.local/desktop/internal/engine"
)

type api struct {
	core    *engine.Engine
	token   string
	origin  string
	lock    *lockGate // nil = sin bloqueo (pruebas de API)
	db      *store.DB // base interna (solo backend); nil en pruebas
	idx     *dbIndex  // índice del buscador
	idxOnce sync.Once
}

// archivos de WordCraft con su huella en el nombre (no cambian nunca con ese nombre)
var craftHashed = regexp.MustCompile(`^/wordcraft/[^/]*-[0-9a-f]{16}(_bg)?\.(js|wasm|ico)$`)

func jsonOut(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(webDecorate(v))
}
func (a *api) tokenGuard(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-OpencriptG-Token") != a.token {
			jsonOut(w, 403, map[string]string{"error": "token de sesión inválido"})
			return
		}
		if ori := r.Header.Get("Origin"); ori != "" && ori != a.origin && !webOriginOK(ori) {
			jsonOut(w, 403, map[string]string{"error": "origen no autorizado"})
			return
		}
		next(w, r)
	}
}
func (a *api) serve() http.Handler {
	mux := http.NewServeMux()
	root, err := fs.Sub(desktop.WebAssets, "web")
	if err != nil {
		panic(err)
	}
	static := http.FileServer(http.FS(root))
	initAssetVersion(root)
	mux.HandleFunc("/api/session", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" {
			http.Error(w, "method", 405)
			return
		}
		jsonOut(w, 200, map[string]string{"token": a.token})
	})
	mux.HandleFunc("/api/health", func(w http.ResponseWriter, r *http.Request) {
		jsonOut(w, 200, map[string]any{"status": "ok", "version": "10.1.0", "engine": a.core.KotlinInfo(), "workspace": a.core.Root, "catalogReady": 7, "catalogPending": 6})
	})
	mux.HandleFunc("/api/catalog", func(w http.ResponseWriter, r *http.Request) {
		jsonOut(w, 200, map[string]any{"items": engine.Catalog(), "info": "Inventario local parcial; no equivale a 10,100 implementaciones"})
	})
	mux.HandleFunc("/api/files", a.tokenGuard(func(w http.ResponseWriter, r *http.Request) {
		f, er := a.core.ListFiles()
		if er != nil {
			jsonOut(w, 500, map[string]string{"error": er.Error()})
			return
		}
		jsonOut(w, 200, map[string]any{"files": f})
	}))
	mux.HandleFunc("/api/read", a.tokenGuard(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" {
			http.Error(w, "method", 405)
			return
		}
		path := r.URL.Query().Get("path")
		if strings.HasPrefix(path, ".ocg-keys/") || strings.HasPrefix(path, ".ocg-keys\\") {
			jsonOut(w, 403, map[string]string{"error": "archivo privado"})
			return
		}
		s, er := a.core.ReadFile(path)
		if er != nil {
			jsonOut(w, 400, map[string]string{"error": er.Error()})
			return
		}
		jsonOut(w, 200, map[string]string{"text": s, "path": path})
	}))
	mux.HandleFunc("/api/save", a.tokenGuard(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" {
			http.Error(w, "method", 405)
			return
		}
		var req struct {
			Path      string `json:"path"`
			Text      string `json:"text"`
			Generated bool   `json:"generated"`
		}
		if er := decode(w, r, &req); er != nil {
			return
		}
		if !strings.HasPrefix(filepath.ToSlash(req.Path), "codes/") || !strings.HasSuffix(req.Path, ".coffee") {
			jsonOut(w, 400, map[string]string{"error": "Solo se guardan archivos .coffee dentro de codes/"})
			return
		}
		ext, er := a.core.SaveCode(req.Path, req.Text, req.Generated)
		if er != nil {
			jsonOut(w, 400, map[string]string{"error": er.Error()})
			return
		}
		jsonOut(w, 200, map[string]any{"ok": true, "external": ext})
	}))
	a.registerDownloads(mux)
	a.registerOutbox(mux)
	a.registerPdfCraft(mux)
	a.registerExport(mux)
	a.registerEOC(mux)
	a.registerDVC(mux)
	a.registerCEV(mux)
	a.registerPullInyec(mux)
	a.registerIAD(mux)
	a.registerVB(mux)
	a.registerTools(mux)
	if a.lock != nil {
		a.registerLock(mux)
	}
	mux.HandleFunc("/api/vault", a.tokenGuard(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" {
			http.Error(w, "method", 405)
			return
		}
		if r.Header.Get("Content-Type") != "application/octet-stream" {
			jsonOut(w, 415, map[string]string{"error": "binario requerido"})
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, engine.MaxVaultBytes+1)
		data, er := io.ReadAll(r.Body)
		if er != nil {
			jsonOut(w, 413, map[string]string{"error": "archivo superior a 64 MiB"})
			return
		}
		rel, ext, er := a.core.SaveVault(r.URL.Query().Get("folder"), r.URL.Query().Get("name"), data)
		if er != nil {
			jsonOut(w, 400, map[string]string{"error": er.Error()})
			return
		}
		jsonOut(w, 200, map[string]any{"ok": true, "path": rel, "external": ext})
	}))
	mux.HandleFunc("/api/command", a.tokenGuard(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" {
			http.Error(w, "method", 405)
			return
		}
		var req struct {
			Command string `json:"command"`
		}
		if er := decode(w, r, &req); er != nil {
			return
		}
		jsonOut(w, 200, a.core.Execute(req.Command))
	}))
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if webEnabled() && (r.URL.Path == "/" || r.URL.Path == "/index.html") {
			if raw, err := fs.ReadFile(root, "index.html"); err == nil {
				webIndex(w, raw)
				return
			}
		}
		if r.URL.Path != "/" && r.URL.Path != "/index.html" {
			switch {
			case craftHashed.MatchString(r.URL.Path):
				// WordCraft lleva la huella en el nombre de cada archivo (wordcraft-web-<hash>_bg.wasm…): se descarga una sola vez
				w.Header().Set("Cache-Control", map[bool]string{true: "private", false: "public"}[webEnabled()]+", max-age=31536000, immutable")
			case webEnabled() && assetVersion != "" && r.URL.Query().Get("v") == assetVersion:
				// scripts y estilos de index.html con su huella: no cambian nunca con esa URL (privado: van tras la puerta del panel)
				w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
			case webEnabled():
				// el resto (Univer, VectorCraft y sus WASM, imágenes): un día en la caché del navegador; abrir de nuevo una herramienta es inmediato
				w.Header().Set("Cache-Control", "private, max-age=86400")
			default:
				w.Header().Set("Cache-Control", "public, max-age=60")
			}
		}
		// archivos grandes guardados comprimidos (p. ej. el WASM de VectorCraft): se sirven con gzip
		if strings.HasSuffix(r.URL.Path, ".wasm") {
			if gz, err := fs.ReadFile(root, strings.TrimPrefix(path.Clean(r.URL.Path), "/")+".gz"); err == nil {
				w.Header().Set("Content-Type", "application/wasm")
				if strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
					w.Header().Set("Content-Encoding", "gzip")
					w.Header().Set("Content-Length", strconv.Itoa(len(gz)))
					_, _ = w.Write(gz)
					return
				}
				zr, err := gzip.NewReader(bytes.NewReader(gz))
				if err == nil {
					_, _ = io.Copy(w, zr)
					return
				}
			}
		}
		static.ServeHTTP(w, r)
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		if up := path.Clean("/" + r.URL.Path); up == "/vectorcraft" || strings.HasPrefix(up, "/vectorcraft/") {
			// VectorCraft (WASM + WebGPU/WebGL2) en un iframe del mismo origen dentro de CipherLine: sin red externa
			w.Header().Set("X-Frame-Options", "SAMEORIGIN")
			w.Header().Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; worker-src 'self' blob:; frame-ancestors 'self'; object-src 'none'; base-uri 'none'; form-action 'none'")
		} else if up == "/pdfcraft" || strings.HasPrefix(up, "/pdfcraft/") || up == "/wordcraft" || strings.HasPrefix(up, "/wordcraft/") {
			// PdfCraft (WASM + WebGL2, worker de OCR) y WordCraft en un iframe del mismo origen: sin red externa; PdfCraft lee sus modelos
			// de OCR de /pdfcraft/models/ y WordCraft trae sus fuentes dentro del motor
			w.Header().Set("X-Frame-Options", "SAMEORIGIN")
			w.Header().Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' blob: data:; worker-src 'self' blob:; frame-ancestors 'self'; object-src 'none'; base-uri 'none'; form-action 'none'")
		} else if up == "/univer" || strings.HasPrefix(up, "/univer/") {
			// hoja de cálculo (Univer) en un iframe del mismo origen: sin red y sin API; Univer necesita estilos en línea
			w.Header().Set("X-Frame-Options", "SAMEORIGIN")
			w.Header().Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; script-src 'self'; connect-src 'none'; frame-ancestors 'self'; object-src 'none'; base-uri 'none'; form-action 'none'")
		} else if webEnabled() {
			// dentro del admin de la plataforma: se muestra enmarcado por el panel (mismo origen)
			w.Header().Set("X-Frame-Options", "SAMEORIGIN")
			w.Header().Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; media-src 'self' blob:; frame-ancestors 'self'; object-src 'none'; base-uri 'none'; form-action 'none'")
		} else {
			w.Header().Set("X-Frame-Options", "DENY")
			w.Header().Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'")
		}
		if !strings.HasPrefix(r.Host, "127.0.0.1:") && r.Host != "localhost" && !strings.HasPrefix(r.Host, "localhost:") {
			http.Error(w, "bad host", 403)
			return
		}
		cp := path.Clean("/" + r.URL.Path)
		if a.lock != nil && strings.HasPrefix(strings.ToLower(cp), "/api") && !lockAllowed(cp) && !a.lock.isOpen() {
			jsonOut(w, 423, map[string]string{"error": "bloqueado"})
			return
		}
		a.dbWrap(w, r, cp, mux.ServeHTTP)
	})
}
func decode(w http.ResponseWriter, r *http.Request, v any) error {
	r.Body = http.MaxBytesReader(w, r.Body, 300*1024)
	if !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
		jsonOut(w, 415, map[string]string{"error": "json requerido"})
		return fmt.Errorf("bad type")
	}
	err := json.NewDecoder(r.Body).Decode(v)
	if err != nil {
		jsonOut(w, 400, map[string]string{"error": "json inválido"})
		return err
	}
	return nil
}
func openBrowser(url string) {
	var c *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		c = exec.Command("cmd", "/c", "start", "", "msedge", "--app="+url)
	case "darwin":
		c = exec.Command("open", url)
	default:
		c = exec.Command("xdg-open", url)
	}
	if err := c.Start(); err != nil && runtime.GOOS == "windows" {
		_ = exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
	}
}
func main() {
	disableQuickEdit()
	log.SetOutput(newAsyncWriter(os.Stderr))
	noBrowser := flag.Bool("no-browser", false, "Do not open browser automatically")
	port := flag.Int("port", 0, "Local TCP port (0 chooses a free port)")
	workspace := flag.String("workspace", "", "Local workspace path")
	execCmd := flag.String("exec", "", "Ejecutar un comando ocg y salir, p. ej. -exec \"ocg hash sha256 hola --json\" (ayuda: -exec \"ocg help\")")
	access := flag.String("access", "", "Con -exec: archivo .coffee con tu code de acceso, o «-» para leerlo de la entrada estándar")
	flag.Parse()
	if *execCmd == "" {
		initWeb()
	}
	if *workspace == "" {
		c, err := os.UserConfigDir()
		if err != nil {
			log.Fatal(err)
		}
		*workspace = filepath.Join(c, "OpencriptG", "workspace")
	}
	core, err := engine.New(*workspace)
	if err != nil {
		log.Fatal(err)
	}
	if *execCmd != "" { // sin ventana ni servidor: motor Go, resultado y código de salida (exec.go)
		os.Exit(runExec(core, *execCmd, *access, os.Stdin, os.Stdout, os.Stderr))
	}
	if _, err := exec.LookPath("java"); err == nil {
		runtimeDir := filepath.Join(filepath.Dir(*workspace), "runtime")
		if er := os.MkdirAll(runtimeDir, 0700); er == nil {
			jarPath := filepath.Join(runtimeDir, "opencriptg-kotlin-core.jar")
			if er = os.WriteFile(jarPath, desktop.KotlinJVM, 0600); er == nil {
				testCmd := exec.Command("java", "-jar", jarPath, "selftest")
				if out, er := testCmd.CombinedOutput(); er == nil && strings.Contains(string(out), " OK") {
					core.KotlinJar = jarPath
				}
			}
		}
	}
	log.Printf("Motor activo: %s", core.KotlinInfo())
	var randToken [32]byte
	if _, err = io.ReadFull(rand.Reader, randToken[:]); err != nil {
		log.Fatal(err)
	}
	token := hex.EncodeToString(randToken[:])
	listener, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", *port))
	if err != nil {
		log.Fatal(err)
	}
	url := "http://" + listener.Addr().String()
	a := &api{core: core, token: token, origin: url, lock: newLockGate(core.Root)}
	if db, err := store.Open(filepath.Join(core.Root, ".ocg-keys", "ocg-data.db"), a.dataKey); err == nil {
		a.db = db
		db.OnKey(a.dbMigrate)
		sig := make(chan os.Signal, 1)
		signal.Notify(sig, os.Interrupt, syscall.SIGTERM)
		go func() { <-sig; _ = db.Close(); os.Exit(0) }()
	} else {
		log.Printf("base interna no disponible: %v", err)
	}
	server := &http.Server{Handler: a.serve(), ReadHeaderTimeout: 6 * time.Second, IdleTimeout: 60 * time.Second}
	if !*noBrowser { // el navegador se abre antes de escribir en la consola
		go func() { time.Sleep(320 * time.Millisecond); openBrowser(url) }()
	}
	log.Printf("OpencriptG Desktop iniciado en %s\nWorkspace: %s\nCierra la ventana de consola para detener el servicio.", url, *workspace)
	if err = server.Serve(listener); err != nil && err != http.ErrServerClosed {
		log.Fatal(err)
	}
}
