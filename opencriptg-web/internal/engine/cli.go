package engine

// La consola «ocg», apta para agentes y scripts. Patrones adaptados de cli-for-agents (github.com/cursor/plugins, MIT):
//   - cada comando tiene su propia ayuda con ejemplos reales:  ocg gen --help  ·  ocg help gen
//   - un error dice qué falta, con el uso y un ejemplo que se puede copiar; un comando mal escrito recibe una sugerencia
//   - --dry-run en los comandos que escriben: valida igual que de verdad y no escribe nada
//   - --json: la respuesta como objeto JSON (ok, command, output, path, changed, dryRun, data)
//   - «--» termina las opciones: lo que sigue es texto aunque empiece por guiones
// Las opciones valen en cualquier posición del comando.

import (
	"encoding/json"
	"fmt"
	"strings"
)

type cmdSpec struct {
	name     string
	aliases  []string
	args     string
	summary  string
	examples []string
	writes   bool // escribe en el espacio de trabajo: admite --dry-run
}

var cmdSpecs = []cmdSpec{
	{"catalog", []string{"types"}, "[filtro]", "Buscar algoritmos disponibles", []string{"ocg catalog", "ocg catalog hash", "ocg catalog aead --json"}, false},
	{"gen", []string{"generate", "new"}, "<preset> [nombre]", "Crear un código CoffeeScript en codes/ (no sobrescribe)", []string{"ocg gen sha256", "ocg gen ed25519 firma_api", "ocg gen token sesion --dry-run"}, true},
	{"list", nil, "", "Listar los archivos .coffee", []string{"ocg list", "ocg list --json"}, false},
	{"open", nil, "<ruta>", "Leer un archivo del espacio de trabajo", []string{"ocg open codes/hash/sha256.coffee"}, false},
	{"run", nil, "<ruta>", "Ejecutar el motor validado de un preset", []string{"ocg run codes/hash/sha256.coffee"}, false},
	{"hash", nil, "sha256|sha512 <texto>", "Calcular un resumen", []string{`ocg hash sha256 "hola mundo"`, "ocg hash sha512 abc --json", "ocg hash sha256 -- --texto-con-guiones"}, false},
	{"token", nil, "[8..256]", "Token aleatorio criptográfico (bytes, en hex)", []string{"ocg token", "ocg token 64 --json"}, false},
	{"uuid", nil, "", "Crear un UUID v4", []string{"ocg uuid", "ocg uuid --json"}, false},
	{"keygen", nil, "ed25519", "Generar el par de claves local (no sobrescribe)", []string{"ocg keygen ed25519", "ocg keygen ed25519 --dry-run"}, true},
	{"sign", nil, "<ruta>", "Firmar un archivo con Ed25519 (crea <ruta>.sig.json)", []string{"ocg sign codes/hash/sha256.coffee", "ocg sign codes/hash/sha256.coffee --dry-run"}, true},
	{"verify-signature", nil, "<ruta>", "Validar la firma de un archivo", []string{"ocg verify-signature codes/hash/sha256.coffee"}, false},
	{"seal", nil, "<ruta>", "Registro local de integridad (crea <ruta>.proof.json)", []string{"ocg seal codes/hash/sha256.coffee", "ocg seal codes/hash/sha256.coffee --dry-run"}, true},
	{"verify", nil, "<ruta>", "Comprobar el registro local de integridad", []string{"ocg verify codes/hash/sha256.coffee"}, false},
	{"count", nil, "<ruta>", "Contar bytes, caracteres, palabras y líneas", []string{"ocg count codes/hash/sha256.coffee", "ocg count codes/hash/sha256.coffee --json"}, false},
	{"variables", nil, "set|get|list|delete …", "Variables de proyecto", []string{"ocg variables list", "ocg variables set API_URL https://api.ejemplo.com", "ocg variables delete API_URL --dry-run"}, true},
	{"test", nil, "", "Autopruebas criptográficas", []string{"ocg test"}, false},
	{"status", nil, "", "Estado del motor", []string{"ocg status", "ocg status --json"}, false},
}

func findSpec(name string) *cmdSpec {
	name = strings.ToLower(name)
	for i := range cmdSpecs {
		if cmdSpecs[i].name == name {
			return &cmdSpecs[i]
		}
		for _, a := range cmdSpecs[i].aliases {
			if a == name {
				return &cmdSpecs[i]
			}
		}
	}
	return nil
}

type cliOpts struct{ json, dry, help bool }

// cliFlags separa las opciones del resto. «--» termina las opciones y no se incluye.
func cliFlags(a []string) ([]string, cliOpts) {
	var o cliOpts
	out := make([]string, 0, len(a))
	for i := 0; i < len(a); i++ {
		switch a[i] {
		case "--json":
			o.json = true
		case "--dry-run":
			o.dry = true
		case "--help", "-h":
			o.help = true
		case "--":
			return append(out, a[i+1:]...), o
		default:
			out = append(out, a[i])
		}
	}
	return out, o
}

func generalHelp() string {
	var b strings.Builder
	b.WriteString("OPENCRIPTG DESKTOP · comandos disponibles\nhelp / clear / version / status\n")
	for _, s := range cmdSpecs {
		if s.name == "status" {
			continue
		}
		fmt.Fprintf(&b, "%-31s %s\n", strings.TrimSpace("ocg "+s.name+" "+s.args), s.summary)
	}
	b.WriteString(`cr in (C:\ruta\carpeta)         Crear carpeta y guardar ahí todo código generado
cr in                           Ver la carpeta de salida activa
cr off                          Dejar de guardar en la carpeta de salida

Opciones (en cualquier comando):
  --help, -h     Ayuda de ese comando, con ejemplos      ocg gen --help
  --json         Respuesta en JSON (para scripts y agentes)
  --dry-run      Simular un comando que escribe: valida y no escribe nada
  --             Fin de las opciones: lo que sigue es texto
Nota: el registro de integridad local NO es una certificación PSOT.`)
	return b.String()
}

func specHelp(s *cmdSpec) string {
	var b strings.Builder
	fmt.Fprintf(&b, "ocg %s — %s\nUso: %s\n", s.name, s.summary, strings.TrimSpace("ocg "+s.name+" "+s.args))
	if len(s.aliases) > 0 {
		fmt.Fprintf(&b, "También: %s\n", strings.Join(s.aliases, ", "))
	}
	b.WriteString("Opciones: --json")
	if s.writes {
		b.WriteString(" · --dry-run (no escribe nada)")
	}
	b.WriteString("\nEjemplos:\n")
	for _, x := range s.examples {
		b.WriteString("  " + x + "\n")
	}
	return strings.TrimRight(b.String(), "\n")
}

// usage: el error de un comando al que le faltan datos, con su uso y un ejemplo para copiar.
func usage(name string) Result {
	s := findSpec(name)
	return fail(fmt.Sprintf("faltan datos.\nUso: %s\nEjemplo: %s\nMás ejemplos: ocg %s --help", strings.TrimSpace("ocg "+s.name+" "+s.args), s.examples[0], s.name))
}

func distance(a, b string) int {
	ra, rb := []rune(a), []rune(b)
	prev := make([]int, len(rb)+1)
	for j := range prev {
		prev[j] = j
	}
	for i := 1; i <= len(ra); i++ {
		cur := make([]int, len(rb)+1)
		cur[0] = i
		for j := 1; j <= len(rb); j++ {
			cost := 1
			if ra[i-1] == rb[j-1] {
				cost = 0
			}
			cur[j] = min(prev[j]+1, cur[j-1]+1, prev[j-1]+cost)
		}
		prev = cur
	}
	return prev[len(rb)]
}

// closest: el comando más parecido (hasta 2 letras de diferencia), o "".
func closest(name string) string {
	best, bestD := "", 3
	for _, s := range cmdSpecs {
		for _, n := range append([]string{s.name}, s.aliases...) {
			if d := distance(strings.ToLower(name), n); d < bestD {
				best, bestD = s.name, d
			}
		}
	}
	return best
}

func unknownSubcommand(name string) Result {
	if c := closest(name); c != "" {
		return fail(fmt.Sprintf("subcomando desconocido «%s». ¿Quisiste decir «ocg %s»?\nAyuda: ocg %s --help", name, c, c))
	}
	return fail(fmt.Sprintf("subcomando desconocido «%s». Escribe ocg help para ver todos.", name))
}

func joinArgs(a []string) string {
	q := make([]string, len(a))
	for i, x := range a {
		if strings.ContainsAny(x, " \t\"'") || x == "" {
			x = `"` + strings.ReplaceAll(x, `"`, `\"`) + `"`
		}
		q[i] = x
	}
	return strings.Join(q, " ")
}

func unknownCommand(a []string) Result {
	if findSpec(a[0]) != nil || closest(a[0]) != "" {
		fix := append([]string{"ocg"}, a...)
		if findSpec(a[0]) == nil {
			fix[1] = closest(a[0])
		}
		return fail(fmt.Sprintf("comando no reconocido. ¿Quisiste decir «%s»?", joinArgs(fix)))
	}
	return fail("comando no reconocido; escribe help")
}

// dryRun: lo que haría un comando que escribe, sin escribir nada.
func dryRun(what string) Result {
	return Result{OK: true, Output: "Simulación (--dry-run): " + what + ". No se escribió nada."}
}

// cli recibe el comando ya separado en palabras: aplica las opciones y despacha.
func (e *Engine) cli(raw []string) Result {
	a, o := cliFlags(raw)
	name := ""
	if len(a) > 1 && a[0] == "ocg" {
		name = strings.ToLower(a[1])
	}
	var r Result
	switch {
	case o.help && name != "" && name != "help":
		if s := findSpec(name); s != nil {
			r = ok(specHelp(s))
		} else {
			r = unknownSubcommand(a[1])
		}
	case o.help || len(a) == 0:
		r = ok(generalHelp())
	case name == "help" && len(a) > 2:
		if s := findSpec(a[2]); s != nil {
			r = ok(specHelp(s))
		} else {
			r = unknownSubcommand(a[2])
		}
	default:
		e.dry = o.dry
		r = e.dispatch(a)
		e.dry = false
	}
	if s := findSpec(name); s != nil {
		name = s.name
		if r.OK && r.Data == nil && (name == "hash" || name == "token" || name == "uuid") {
			r.Data = map[string]any{"value": strings.TrimSpace(r.Output)}
		}
	}
	if o.json {
		out, _ := json.Marshal(map[string]any{"ok": r.OK, "command": name, "output": strings.TrimSpace(r.Output), "path": r.Path, "changed": r.Changed, "dryRun": o.dry, "data": r.Data})
		r.Output = string(out)
	}
	return r
}
