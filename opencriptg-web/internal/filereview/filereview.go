// Package filereview revisa un archivo como lo que es, sin ejecutarlo, para «hashcod ver» de Hashcod Command: su huella
// SHA-256, si su contenido es un programa aunque su nombre diga otra cosa y, si es un script, qué hacen sus órdenes dicho en
// palabras simples.
//
// Derivado de LazaScope (github.com/kimineechan/LazaScope, MIT, © 2026 LazaScope contributors): internal/scripts (las señales
// de un script, la limpieza de las palabras partidas con ^ y `, la lectura de texto UTF-16) y la huella de internal/files.
// Traducido al español y ampliado con los scripts de Linux y con el contenido que no coincide con el nombre.
//
// Es una lectura, no una prueba: nada se ejecuta. Un script puede esconder lo que hace y uno honrado puede hacer todo lo que
// se lista aquí, así que lo que se encuentra es un hecho sobre el texto y nunca un veredicto.
package filereview

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"path/filepath"
	"strings"
	"unicode/utf16"
)

// Review es lo que se sabe de un archivo sin ejecutarlo.
type Review struct {
	SHA256  string   `json:"sha256"`
	Kind    string   `json:"kind,omitempty"`  // lo que el contenido dice que es, si es un programa: «programa de Windows»…
	Script  bool     `json:"script"`          // su nombre es el de un script
	Notes   []string `json:"notes,omitempty"` // sobre el archivo: nombre engañoso, contenido que no coincide…
	Signs   []string `json:"signs,omitempty"` // lo que hacen las órdenes de un script
	Notable bool     `json:"notable"`         // vale la pena mirarlo: hay al menos una nota o una señal
}

// Las terminaciones de los archivos que una herramienta de scripts ejecuta como texto (LazaScope + los de Linux).
var scriptEndings = set(".bat", ".cmd", ".vbs", ".vbe", ".js", ".jse", ".wsf", ".wsh", ".ps1", ".hta", ".py", ".pyw", ".mjs", ".cjs", ".ahk", ".au3", ".sh", ".bash", ".zsh")

// Lo que se ejecuta al abrirlo: un nombre «factura.pdf.exe» engaña a quien solo ve el principio.
var runnable = set(".exe", ".scr", ".com", ".pif", ".bat", ".cmd", ".vbs", ".vbe", ".js", ".jse", ".wsf", ".hta", ".msi", ".lnk", ".ps1", ".jar", ".dll", ".cpl")
var looksLikeDocument = set(".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".txt", ".jpg", ".jpeg", ".png", ".gif", ".mp3", ".mp4", ".zip", ".rtf", ".odt", ".csv")

func set(items ...string) map[string]bool {
	out := map[string]bool{}
	for _, item := range items {
		out[item] = true
	}
	return out
}

// IsScript dice si un archivo es un script, por su nombre.
func IsScript(name string) bool { return scriptEndings[strings.ToLower(filepath.Ext(name))] }

// Una señal: algo que un script deja ver que hace y las palabras que lo delatan (en minúsculas).
type sign struct {
	says  string
	words []string
}

// Las señales, las de más peso primero (LazaScope internal/scripts, traducidas).
var signs = []sign{
	{"Cambia la configuración de Microsoft Defender.", []string{"set-mppreference", "add-mppreference", "disableantispyware", "disablerealtimemonitoring", `windows defender\exclusions`, "windows defender/exclusions"}},
	{"Borra las copias de seguridad de archivos que guarda Windows.", []string{"vssadmin delete", "vssadmin.exe delete", "shadowcopy delete", "wbadmin delete", "resize shadowstorage"}},
	{"Vacía los registros de eventos de Windows.", []string{"wevtutil cl", "wevtutil.exe cl", "wevtutil clear-log", "clear-eventlog"}},
	{"Cambia el cortafuegos.", []string{"netsh advfirewall", "netsh firewall", "new-netfirewallrule", "set-netfirewallprofile", "set-netfirewallrule", "remove-netfirewallrule", "ufw disable", "iptables -f"}},
	{"Crea o cambia cuentas de usuario.", []string{"net user ", "net.exe user ", "net1 user ", "new-localuser", "net localgroup", "add-localgroupmember", "set-localuser", "useradd ", "usermod ", "chpasswd"}},
	{"Descarga algo de internet.", []string{"invoke-webrequest", "invoke-restmethod", "iwr ", "irm ", "downloadstring", "downloadfile", "downloaddata", "net.webclient", "start-bitstransfer", "bitsadmin",
		"curl ", "curl.exe", "wget ", "-urlcache", "msxml2.xmlhttp", "msxml2.serverxmlhttp", "winhttp.winhttprequest", "urllib.request", "requests.get", "requests.post", "fetch(", "https.get(", "http.get(", "https.request(", "xmlhttprequest"}},
	{"Ejecuta un texto como órdenes, así que lo que hace puede cambiar sin que cambie el archivo.", []string{"invoke-expression", "iex ", "iex(", "|iex", "| iex", "eval(", "executeglobal", "new function(", "exec(compile", "invoke-command -scriptblock ([scriptblock]::create", "| sh", "|sh", "| bash", "|bash"}},
	{"Desempaqueta texto guardado en forma codificada.", []string{"frombase64string", "atob(", "b64decode", "-encodedcommand", " -enc ", "certutil -decode", "certutil.exe -decode", "[convert]::frombase64", "base64 -d", "base64 --decode"}},
	{"Cambia lo que se inicia con el sistema.", []string{"schtasks /create", "schtasks.exe /create", "register-scheduledtask", "new-scheduledtask", `currentversion\run`, "currentversion/run", "sc create", "sc.exe create", "new-service",
		`start menu\programs\startup`, "userinit", "image file execution options", "crontab ", "systemctl enable", "/etc/rc.local", "launchctl load"}},
	{"Detiene o desactiva servicios.", []string{"stop-service", "sc stop", "sc.exe stop", "net stop", "start= disabled", "-startuptype disabled", "start=disabled", "systemctl stop", "systemctl disable"}},
	{"Quita aplicaciones o partes del sistema.", []string{"remove-appxpackage", "remove-appxprovisionedpackage", "remove-windowscapability", "disable-windowsoptionalfeature", "/disable-feature", "/remove-package", "uninstall-package", "winget uninstall", "msiexec /x", "msiexec.exe /x", "apt-get remove", "apt remove"}},
	{"Cambia ajustes en el registro, la base de datos de configuración de Windows.", []string{"reg add", "reg.exe add", "reg delete", "reg.exe delete", "reg import", "set-itemproperty", "new-itemproperty", "remove-itemproperty", "regwrite", "regdelete", "winreg.setvalue"}},
	{"Borra archivos o carpetas.", []string{"remove-item", "del /", "del \"", "erase /", "rd /s", "rmdir /s", "fs.unlink", "fs.rm(", "fs.rmsync", "fs.rmdir", "os.remove(", "os.unlink(", "shutil.rmtree", "deletefile", "deletefolder", "ri -r", "rm -rf", "rm -fr"}},
	{"Pide a PowerShell que trabaje sin mostrar ninguna ventana.", []string{"-windowstyle hidden", "-w hidden", "-window hidden", "-win hidden", "-windowstyle h ", "-noni -w h"}},
}

// Signs lee el texto de un script y devuelve lo que hace, cada cosa como una frase.
func Signs(text string) []string {
	// Lo que parte las palabras para esconderlas se quita antes de mirar.
	plain := strings.NewReplacer("^", "", "`", "", "\r", "", "\t", " ").Replace(strings.ToLower(text))
	plain = strings.Join(strings.Fields(plain), " ")
	var out []string
	for _, s := range signs {
		for _, word := range s.words {
			if strings.Contains(plain, word) {
				out = append(out, s.says)
				break
			}
		}
	}
	return out
}

// Text convierte los bytes de un archivo de texto en texto: UTF-8 (con o sin marca) o UTF-16, como suelen escribir las
// herramientas de Windows. readable es falso si tiene bytes nulos: entonces no es texto, diga lo que diga su nombre.
func Text(data []byte) (text string, readable bool) {
	switch {
	case len(data) >= 3 && data[0] == 0xEF && data[1] == 0xBB && data[2] == 0xBF:
		data = data[3:]
	case len(data) >= 2 && data[0] == 0xFF && data[1] == 0xFE:
		return wide(data[2:], false), true
	case len(data) >= 2 && data[0] == 0xFE && data[1] == 0xFF:
		return wide(data[2:], true), true
	case len(data) >= 8 && data[1] == 0 && data[3] == 0 && data[5] == 0 && data[7] == 0 && data[0] != 0:
		return wide(data, false), true // dos bytes por letra, sin marca
	}
	if bytes.IndexByte(data[:min(len(data), 4096)], 0) >= 0 {
		return "", false
	}
	return string(data), true
}

// IsWide dice si el archivo es texto UTF-16 (que el conversor de documentos no lee directamente).
func IsWide(data []byte) bool {
	return len(data) >= 2 && (data[0] == 0xFF && data[1] == 0xFE || data[0] == 0xFE && data[1] == 0xFF) ||
		len(data) >= 8 && data[1] == 0 && data[3] == 0 && data[5] == 0 && data[7] == 0 && data[0] != 0
}

func wide(data []byte, bigEnd bool) string {
	units := make([]uint16, len(data)/2)
	for i := range units {
		if bigEnd {
			units[i] = uint16(data[2*i])<<8 | uint16(data[2*i+1])
		} else {
			units[i] = uint16(data[2*i]) | uint16(data[2*i+1])<<8
		}
	}
	return string(utf16.Decode(units))
}

// programKind dice qué programa es el contenido, por sus primeros bytes, o "" si no es un programa.
func programKind(data []byte) string {
	switch {
	case bytes.HasPrefix(data, []byte("MZ")):
		return "programa de Windows"
	case bytes.HasPrefix(data, []byte("\x7fELF")):
		return "programa de Linux"
	case bytes.HasPrefix(data, []byte{0xCF, 0xFA, 0xED, 0xFE}), bytes.HasPrefix(data, []byte{0xCE, 0xFA, 0xED, 0xFE}), bytes.HasPrefix(data, []byte{0xCA, 0xFE, 0xBA, 0xBE}):
		return "programa de macOS"
	}
	return ""
}

// Inspect revisa un archivo: huella, contenido frente a nombre y, si es un script, sus señales.
func Inspect(name string, data []byte) Review {
	sum := sha256.Sum256(data)
	r := Review{SHA256: hex.EncodeToString(sum[:]), Kind: programKind(data), Script: IsScript(name)}
	lower := strings.ToLower(filepath.Base(name))
	ext := filepath.Ext(lower)
	inner := filepath.Ext(strings.TrimSuffix(lower, ext))
	if runnable[ext] && looksLikeDocument[inner] {
		r.Notes = append(r.Notes, "Su nombre termina en «"+inner+ext+"»: parece un "+strings.TrimPrefix(inner, ".")+", pero se abre como "+strings.TrimPrefix(ext, ".")+". Es un truco habitual para que un programa pase por documento.")
	}
	if r.Kind != "" && !runnable[ext] && ext != ".so" && ext != ".bin" && ext != ".elf" && ext != ".dylib" && ext != ".app" {
		label := "un archivo sin terminación"
		if ext != "" {
			label = "un «" + strings.TrimPrefix(ext, ".") + "»"
		}
		r.Notes = append(r.Notes, "Por dentro es un "+r.Kind+", aunque su nombre dice que es "+label+".")
	}
	if ext == ".vbe" || ext == ".jse" {
		r.Notes = append(r.Notes, "Es un script guardado en forma codificada: no se puede leer como texto.")
	}
	if r.Script && r.Kind == "" {
		if text, ok := Text(data); ok {
			r.Signs = Signs(text)
		}
	}
	r.Notable = len(r.Notes) > 0 || len(r.Signs) > 0
	return r
}
