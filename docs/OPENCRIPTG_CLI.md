# OpencriptG › consola `ocg` para scripts y agentes

La consola de OpencriptG funciona igual en la ventana (Consola de Operación) y desde la terminal (`-exec`). Sigue los patrones de
**cli-for-agents** (github.com/cursor/plugins, MIT; copia en `.claude/skills/cli-for-agents/`), adaptados al motor
(`internal/engine/cli.go`).

## Opciones (en cualquier comando y en cualquier posición)

| Opción | Qué hace |
|---|---|
| `--help`, `-h` | Ayuda de ese comando, con uso y ejemplos reales. También: `ocg help <comando>`. |
| `--json` | Respuesta como objeto JSON: `ok`, `command`, `output`, `path`, `changed`, `dryRun` y `data` (datos estructurados). |
| `--dry-run` | Para los comandos que escriben (`gen`, `keygen`, `sign`, `seal`, `variables set/delete`). Valida igual que de verdad y no escribe nada. |
| `--` | Fin de las opciones: lo que sigue es texto, aunque empiece por guiones (`ocg hash sha256 -- --json`). |

Contenido de `data` con `--json`:

| Comando | `data` |
|---|---|
| `hash`, `token`, `uuid` | `value` |
| `list` | `files` |
| `catalog` | `entries` |
| `count` | `bytes`, `chars`, `words`, `lines` |
| `keygen` | `publicKey` |
| `seal` | `sha256` |

## Errores que dicen qué hacer

- **Faltan datos:** el error trae el uso, un ejemplo para copiar y dónde ver más.

  ```
  ✕ faltan datos.
  Uso: ocg gen <preset> [nombre]
  Ejemplo: ocg gen sha256
  Más ejemplos: ocg gen --help
  ```
- **Un comando mal escrito:** recibe una sugerencia, por ejemplo `¿Quisiste decir «ocg token»?`. Si falta el `ocg`, también:
  `gen sha256 demo` sugiere `«ocg gen sha256 demo»`.
- **Un archivo que ya existe** (`gen` no sobrescribe): el error propone otro nombre.

## Desde la terminal: `-exec`

```bash
OpencriptG -exec "ocg hash sha256 hola --json" -access OpencriptG_acceso_….coffee
```

```bash
cat OpencriptG_acceso_….coffee | OpencriptG -exec "ocg gen ed25519 api --dry-run" -access -
```

```bash
OpencriptG -exec "ocg gen --help"
```

- **No abre ventana ni servidor.** Ejecuta el comando con el motor Go y sale.
- **No se salta el candado de entrada.** Exige el archivo `.coffee` con tu code de acceso, y lo comprueba con el mismo Argon2id
  que la app.
  - El archivo de acceso inicial no sirve: antes hay que crear el code de usuario en la app.
  - La ayuda (`--help`, `ocg help`) no necesita acceso, para que un agente pueda descubrir los comandos.
- **Códigos de salida:** `0` bien, `1` el comando falló, `2` falta el acceso o no vale.
- **Salida:** el resultado va a stdout y los errores a stderr. Con `--json`, todo va a stdout como JSON.
- **Espacio de trabajo:** con `-workspace <ruta>` eliges otro; por omisión se usa el de la app.
