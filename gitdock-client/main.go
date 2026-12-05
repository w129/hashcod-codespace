// gitdock-hashcod: el programa de escritorio de GitDock para Hashcod (docs/GITDOCK.md). Sincroniza una carpeta de .md de tu equipo
// con la bóveda GitDock de tu cuenta, por HTTPS, y en vivo por WSS. Solo biblioteca estándar de Go.
//
//	gitdock-hashcod conectar --url https://hashcodcodespace.dev/gitdock --token gdk_… [--carpeta C:\…]
//	gitdock-hashcod sincronizar [--carpeta …] [--json]
//	gitdock-hashcod vivo [--carpeta …]
//	gitdock-hashcod estado | desconectar | version
//
// Sin argumentos (doble clic) abre un menú en español.
package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"time"
)

var version = "1.0.0"

const defaultURL = "https://hashcodcodespace.dev/gitdock"

var color = false

func paint(code, s string) string {
	if !color {
		return s
	}
	return "\x1b[" + code + "m" + s + "\x1b[0m"
}

func ok(s string) string   { return paint("32", s) }
func bad(s string) string  { return paint("31", s) }
func dim(s string) string  { return paint("90", s) }
func bold(s string) string { return paint("1", s) }

const usage = `gitdock-hashcod %s — sincroniza tus .md con GitDock en Hashcod (HTTPS + WSS)

Uso:
  gitdock-hashcod conectar --url URL --token TOKEN [--carpeta CARPETA]
      Guarda la dirección y el token (protegido con DPAPI en Windows) y prueba la conexión.
      El token se crea en Hashcod: editor → archivo .md → botón GitDock → «Crear token».
  gitdock-hashcod sincronizar [--carpeta CARPETA] [--json]
      Una pasada en los dos sentidos: sube lo nuevo o cambiado aquí y baja lo de Hashcod.
  gitdock-hashcod vivo [--carpeta CARPETA]
      Se queda conectado: cada cambio en Hashcod o en la carpeta se sincroniza al momento. Ctrl+C para salir.
  gitdock-hashcod estado        Muestra la conexión, la carpeta y cuántos recursos hay.
  gitdock-hashcod desconectar   Borra la configuración de este equipo (el token sigue vivo hasta que lo revoques en Hashcod).
  gitdock-hashcod version

Ejemplo:
  gitdock-hashcod conectar --url https://hashcodcodespace.dev/gitdock --token gdk_XXXX
  gitdock-hashcod vivo

Sin argumentos abre un menú. Salida: 0 bien, 1 error, 2 uso incorrecto, 3 token no válido.
`

func main() {
	color = enableColors()
	if len(os.Args) < 2 {
		os.Exit(menu(os.Stdin, os.Stdout))
	}
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
}

func exitFor(err error) int {
	if errors.Is(err, errAuth) || errors.Is(err, errClosed1008) {
		return 3
	}
	return 1
}

func run(args []string, out, errOut io.Writer) int {
	cmd := args[0]
	fs := flag.NewFlagSet(cmd, flag.ContinueOnError)
	fs.SetOutput(errOut)
	url := fs.String("url", "", "dirección de GitDock (https://…/gitdock)")
	token := fs.String("token", "", "token gdk_… creado en Hashcod")
	folder := fs.String("carpeta", "", "carpeta de .md a sincronizar")
	asJSON := fs.Bool("json", false, "salida en JSON")
	switch cmd {
	case "-h", "--help", "help", "ayuda":
		fmt.Fprintf(out, usage, version)
		return 0
	case "version", "--version", "-v":
		fmt.Fprintln(out, "gitdock-hashcod", version)
		return 0
	}
	if err := fs.Parse(args[1:]); err != nil {
		return 2
	}
	switch cmd {
	case "conectar", "connect":
		if *url == "" {
			*url = defaultURL
		}
		if *token == "" {
			fmt.Fprintln(errOut, bad("Falta --token.")+" Créalo en Hashcod: editor → archivo .md → botón GitDock → «Crear token».")
			return 2
		}
		dir := *folder
		if dir == "" {
			dir = defaultFolder()
		}
		if err := connect(*url, strings.TrimSpace(*token), dir, out); err != nil {
			fmt.Fprintln(errOut, bad("Error: ")+err.Error())
			return exitFor(err)
		}
		return 0
	case "sincronizar", "sync", "sync-once":
		c, tok, err := loadConfig()
		if err != nil {
			fmt.Fprintln(errOut, bad("Error: ")+err.Error())
			return 1
		}
		dir := pick(*folder, c.Folder)
		a, err := newAPI(c.URL, tok)
		if err != nil {
			fmt.Fprintln(errOut, bad("Error: ")+err.Error())
			return 1
		}
		rep, err := syncOnce(a, dir)
		if *asJSON {
			b, _ := json.MarshalIndent(map[string]any{"carpeta": dir, "resultado": rep, "error": errString(err)}, "", "  ")
			fmt.Fprintln(out, string(b))
		} else {
			printReport(out, dir, rep)
		}
		if err != nil {
			if !*asJSON {
				fmt.Fprintln(errOut, bad("Error: ")+err.Error())
			}
			return exitFor(err)
		}
		return 0
	case "vivo", "live", "watch":
		c, tok, err := loadConfig()
		if err != nil {
			fmt.Fprintln(errOut, bad("Error: ")+err.Error())
			return 1
		}
		stop := make(chan os.Signal, 1)
		signal.Notify(stop, os.Interrupt)
		err = live(c.URL, tok, pick(*folder, c.Folder), out, stop)
		if err != nil {
			fmt.Fprintln(errOut, bad("Error: ")+err.Error())
			return exitFor(err)
		}
		return 0
	case "estado", "status":
		return status(out, errOut)
	case "desconectar", "disconnect":
		p, err := configPath()
		if err == nil {
			err = os.Remove(p)
		}
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			fmt.Fprintln(errOut, bad("Error: ")+err.Error())
			return 1
		}
		fmt.Fprintln(out, ok("Listo:")+" este equipo ya no guarda tu token. Para cortarlo del todo, revócalo en Hashcod (botón GitDock).")
		return 0
	}
	fmt.Fprintf(errOut, "Comando desconocido: %s\n\n", cmd)
	fmt.Fprintf(errOut, usage, version)
	return 2
}

func pick(a, b string) string {
	if a != "" {
		return a
	}
	if b != "" {
		return b
	}
	return defaultFolder()
}

func errString(err error) any {
	if err == nil {
		return nil
	}
	return err.Error()
}

func connect(url, token, dir string, out io.Writer) error {
	if !strings.HasPrefix(token, "gdk_") {
		return errors.New("ese no parece un token de GitDock (empieza con gdk_)")
	}
	a, err := newAPI(url, token)
	if err != nil {
		return err
	}
	if _, err := a.health(); err != nil {
		return err
	}
	items, err := a.list() // prueba el token de verdad
	if err != nil {
		return err
	}
	abs, err := filepath.Abs(dir)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(abs, 0o755); err != nil {
		return fmt.Errorf("no se pudo crear la carpeta %s: %w", abs, err)
	}
	if err := saveConfig(&config{URL: a.base, Folder: abs}, token); err != nil {
		return err
	}
	fmt.Fprintf(out, "%s Conectado a %s\n  Carpeta: %s\n  En tu bóveda hay %d recurso(s).\n  Ahora: %s\n",
		ok("✓"), a.base, abs, len(items), bold("gitdock-hashcod sincronizar")+" o "+bold("gitdock-hashcod vivo"))
	return nil
}

func status(out, errOut io.Writer) int {
	c, tok, err := loadConfig()
	if err != nil {
		fmt.Fprintln(errOut, bad("Error: ")+err.Error())
		return 1
	}
	fmt.Fprintf(out, "Dirección: %s\nCarpeta:   %s\nToken:     %s… (%s)\n", c.URL, c.Folder, c.Prefix, c.Scheme)
	a, err := newAPI(c.URL, tok)
	if err == nil {
		var items []resourceSummary
		if items, err = a.list(); err == nil {
			fmt.Fprintf(out, "Estado:    %s · %d recurso(s) en tu bóveda\n", ok("conectado"), len(items))
			return 0
		}
	}
	fmt.Fprintf(out, "Estado:    %s\n", bad(err.Error()))
	return exitFor(err)
}

func printReport(out io.Writer, dir string, r report) {
	line := func(label string, items []string, paintf func(string) string) {
		for _, it := range items {
			fmt.Fprintf(out, "  %s %s\n", paintf(label), it)
		}
	}
	line("↑ subido     ", r.Uploaded, ok)
	line("↓ bajado     ", r.Downloaded, ok)
	line("✕ borrado aquí", r.DeletedHere, dim)
	line("✕ borrado en Hashcod", r.DeletedThere, dim)
	line("! conflicto  ", r.Conflicts, bad)
	line("· omitido    ", r.Skipped, dim)
	if !r.changed() {
		fmt.Fprintf(out, "%s Todo al día (%d archivo(s)) en %s\n", ok("✓"), r.Same, dir)
	} else {
		fmt.Fprintf(out, "%s Sincronizado %s %s\n", ok("✓"), dim("·"), dir)
	}
}

// live: sincroniza al conectar, con cada evento del WSS y cada vez que cambia algo en la carpeta. Se reconecta solo.
func live(url, token, dir string, out io.Writer, stop <-chan os.Signal) error {
	a, err := newAPI(url, token)
	if err != nil {
		return err
	}
	doSync := func(why string) error {
		rep, err := syncOnce(a, dir)
		if rep.changed() || err != nil {
			fmt.Fprintf(out, "%s %s\n", dim(time.Now().Format("15:04:05")), dim(why))
			printReport(out, dir, rep)
		}
		return err
	}
	if err := doSync("primera sincronización"); err != nil && exitFor(err) == 3 {
		return err
	}
	fmt.Fprintf(out, "%s En vivo con %s · carpeta %s · Ctrl+C para salir\n", ok("●"), a.base, dir)

	events := make(chan wsEvent, 16)
	fatal := make(chan error, 1)
	go func() { // conexión WSS con reconexión
		backoff := time.Second
		for {
			w, err := dialWS(a.base, token)
			if err == nil {
				backoff = time.Second
				err = w.listen(events)
			}
			if errors.Is(err, errAuth) || errors.Is(err, errClosed1008) {
				fatal <- err
				return
			}
			fmt.Fprintf(out, "%s %s\n", dim(time.Now().Format("15:04:05")), dim("conexión en vivo perdida; reintentando…"))
			time.Sleep(backoff)
			if backoff < 30*time.Second {
				backoff *= 2
			}
		}
	}()

	last := fingerprint(dir)
	tick := time.NewTicker(2 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-stop:
			fmt.Fprintln(out, "Hasta luego.")
			return nil
		case err := <-fatal:
			return err
		case e := <-events:
			if e.Type == "sync.welcome" {
				continue
			}
			time.Sleep(300 * time.Millisecond) // junta ráfagas de eventos
			for len(events) > 0 {
				<-events
			}
			if err := doSync("cambio en Hashcod: " + e.ResourceID); err != nil && exitFor(err) == 3 {
				return err
			}
			last = fingerprint(dir)
		case <-tick.C:
			if fp := fingerprint(dir); fp != last {
				if err := doSync("cambio en la carpeta"); err != nil && exitFor(err) == 3 {
					return err
				}
				last = fingerprint(dir)
			}
		}
	}
}

// fingerprint: nombres, tamaños y fechas de los .md; cambia cuando alguien guarda, crea o borra uno.
func fingerprint(dir string) string {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return ""
	}
	var b strings.Builder
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(strings.ToLower(e.Name()), ".md") {
			continue
		}
		if fi, err := e.Info(); err == nil {
			fmt.Fprintf(&b, "%s|%d|%d\n", e.Name(), fi.Size(), fi.ModTime().UnixNano())
		}
	}
	return b.String()
}

// menu: lo que se ve con doble clic.
func menu(stdin io.Reader, out io.Writer) int {
	in := bufio.NewReader(stdin)
	ask := func(q string) string {
		fmt.Fprint(out, q)
		s, err := in.ReadString('\n')
		if err != nil && s == "" {
			return "\x00"
		}
		return strings.TrimSpace(s)
	}
	pause := func() {
		if doubleClicked() {
			fmt.Fprint(out, dim("\nPulsa Enter para cerrar…"))
			_, _ = in.ReadString('\n')
		}
	}
	fmt.Fprintf(out, "\n  %s  %s\n  %s\n\n", bold("GitDock para Hashcod"), dim("v"+version), dim("Tus .md entre este equipo y tu cuenta de Hashcod (HTTPS + WSS)"))
	if _, _, err := loadConfig(); err != nil {
		fmt.Fprintln(out, "Este equipo todavía no está conectado.")
		fmt.Fprintln(out, dim("Crea un token en Hashcod: editor → archivo .md → botón GitDock (la computadora) → «Crear token»."))
		url := ask(fmt.Sprintf("Dirección [%s]: ", defaultURL))
		if url == "\x00" {
			return 1
		}
		if url == "" {
			url = defaultURL
		}
		fmt.Fprint(out, "Token (gdk_…, no se ve al escribir): ")
		tok, _ := readHidden(in)
		dir := ask(fmt.Sprintf("Carpeta [%s]: ", defaultFolder()))
		if dir == "" || dir == "\x00" {
			dir = defaultFolder()
		}
		if err := connect(url, tok, dir, out); err != nil {
			fmt.Fprintln(out, bad("Error: ")+err.Error())
			pause()
			return exitFor(err)
		}
	}
	for {
		fmt.Fprintf(out, "\n  1  Sincronizar ahora\n  2  En vivo (se queda sincronizando)\n  3  Estado\n  4  Abrir la carpeta en el Explorador\n  5  Desconectar este equipo\n  0  Salir\n\n")
		switch ask("Elige: ") {
		case "1":
			run([]string{"sincronizar"}, out, out)
		case "2":
			run([]string{"vivo"}, out, out)
		case "3":
			status(out, out)
		case "4":
			if c, _, err := loadConfig(); err == nil {
				openFolder(c.Folder)
				fmt.Fprintln(out, c.Folder)
			}
		case "5":
			run([]string{"desconectar"}, out, out)
			return 0
		case "0", "\x00", "salir":
			return 0
		}
	}
}
