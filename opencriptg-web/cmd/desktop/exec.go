package main

// -exec: ejecutar un comando ocg sin abrir la app, para scripts y agentes (patrones de cli-for-agents, github.com/cursor/plugins, MIT).
//
//	OpencriptG -exec "ocg hash sha256 hola --json" -access OpencriptG_acceso_….coffee
//	type acceso.coffee | OpencriptG -exec "ocg gen sha256 api --dry-run" -access -
//
// Exige el code de acceso del usuario (el mismo archivo .coffee con el que se entra), con la misma comprobación Argon2id
// que la app: no se salta el candado. El archivo de acceso inicial no sirve aquí; la ayuda (--help) no necesita acceso.
// Salida: 0 bien · 1 el comando falló · 2 falta o no vale el acceso. El resultado va a stdout y los errores a stderr
// (con --json, todo va a stdout como JSON).

import (
	"fmt"
	"io"
	"os"
	"strings"

	"opencriptg.local/desktop/internal/engine"
)

func execIsHelp(cmd string) bool {
	f := strings.Fields(cmd)
	if len(f) == 0 {
		return true
	}
	if f[0] == "help" || (len(f) > 1 && f[0] == "ocg" && f[1] == "help") {
		return true
	}
	for _, x := range f {
		if x == "--" {
			return false
		}
		if x == "--help" || x == "-h" {
			return true
		}
	}
	return false
}

func runExec(core *engine.Engine, cmd, access string, stdin io.Reader, stdout, stderr io.Writer) int {
	if !execIsHelp(cmd) {
		if access == "" {
			fmt.Fprintln(stderr, "✕ Falta el code de acceso.\n  OpencriptG -exec \"ocg hash sha256 hola\" -access ruta/OpencriptG_acceso.coffee\n  (o -access - para leerlo de la entrada estándar)")
			return 2
		}
		var raw []byte
		var err error
		if access == "-" {
			raw, err = io.ReadAll(io.LimitReader(stdin, 64<<10))
		} else {
			raw, err = os.ReadFile(access)
		}
		if err != nil {
			fmt.Fprintln(stderr, "✕ No se pudo leer el archivo de acceso:", err)
			return 2
		}
		g := newLockGate(core.Root)
		if rec, rerr := g.record(); rerr != nil || rec == nil {
			fmt.Fprintln(stderr, "✕ Todavía no hay un code de acceso de usuario: abre OpencriptG una vez y créalo. -exec no acepta el archivo de acceso inicial.")
			return 2
		}
		if st, uerr := g.unlock(string(raw)); uerr != nil || st != "open" {
			fmt.Fprintln(stderr, "✕ Acceso no válido:", uerr)
			return 2
		}
	}
	r := core.Execute(cmd)
	out := strings.TrimRight(r.Output, "\n")
	if r.OK || strings.HasPrefix(out, "{") {
		fmt.Fprintln(stdout, out)
	} else {
		fmt.Fprintln(stderr, out)
	}
	if r.OK {
		return 0
	}
	return 1
}
