# Go Dev Studio

Ocho herramientas de Go para el JupyterLab de Hashcod Codespace (`/jupyter/`). **Todo corre en el navegador de cada persona**:
el servidor solo entrega archivos estáticos, así que no ejecuta código de nadie ni suma memoria en Railway.

| Herramienta | Qué hace de verdad | Motor |
|---|---|---|
| **Go File Creator** | Crea archivos `.go`, structs, interfaces, funciones, pruebas, benchmarks, plantillas `text/template`, `go.mod` (`go mod init`) y proyectos completos; valida nombres, paquetes, rutas de módulo y carpetas; nunca sobrescribe sin preguntar; abre el archivo nuevo. | `internal/create` (gofmt + parser) |
| **Smart Completion** | Autocompletado en el editor con `go/types`: variables, funciones, métodos, campos, paquetes; importa solo el paquete que falta; plantillas y *postfix* (`.nn`, `.for`, `.var`…); coincidencia parcial (`TS` → `TrimSpace`); tipos que cumplen una interfaz tras `x.(`; firma con nombres de parámetros y documentación en vivo. | `internal/complete` |
| **Code Inspector** | Errores del compilador (`go/types`), los 28 analizadores de `go vet` que trabajan sobre el código fuente, más `nilness`, y gofmt. Archivo, línea, columna, severidad, analizador; ir al error; correcciones seguras con vista previa. Analiza al dejar de escribir, en segundo plano. | `internal/diag` (x/tools/go/analysis) |
| **Smart Refactor** | Renombrar (todas las referencias del paquete, resueltas por tipos, no por texto), organizar importaciones, extraer variable / constante, implementar interfaz, extraer interfaz. Vista previa, aceptar/cancelar, copia en `.godev-backups/` restaurable. Rechaza lo que cambiaría el comportamiento o dejaría errores. | `internal/refactor` |
| **Go Test Lab** | Lista y ejecuta pruebas, una prueba, una subprueba, benchmarks (`testing.MainStart`, semántica de `go test -v`, resultados estructurados como `go test -json`), historial, detener. | Yaegi (`internal/runner`) |
| **Go Debugger** | Puntos de interrupción, iniciar, continuar, pausar, entrar/saltar/salir, pila, variables desplegables, expresiones vigiladas (rutas de variables), goroutines, salida del programa, detener. | depurador de Yaegi |
| **Go Module Manager** | `go mod init`, lectura de `go.mod`/`go.sum` (parser de `golang.org/x/mod`), tabla de dependencias con estado, `go mod tidy` (proxy.golang.org + selección MVS + sumas verificadas en sum.golang.org con su firma), `go mod download` (hash del zip comprobado), grafo, versiones disponibles y versiones retiradas (`retract`). Todo cambio se confirma con un diff. | `internal/gomod` |
| **Database Explorer** | SQLite (archivos del explorador) y PostgreSQL 17 (bases guardadas en este navegador): probar conexión, tablas y columnas, SQL, resultados, cancelar, exportar CSV/JSON. Solo lectura por defecto, impuesto por el propio motor; escribir pide confirmación cada vez. | sql.js, PGlite |

Se abren desde la sección **Go Dev Studio** del Launcher o desde los ocho iconos de la barra superior, a la derecha de *Help*.
Los iconos son los que entregó el dueño (`src/icons/`).

## Cómo está hecho

- `engine/` — Go compilado a WebAssembly:
  - `godev-analysis.wasm`: `go/types`, analizadores de `golang.org/x/tools`, `go/format`, `golang.org/x/mod` y el cliente de la
    base de sumas. Los tipos de la biblioteca estándar van en `std.types.gz` (334 paquetes, 0,97 MB; `cmd/stdgen`).
  - `godev-runner.wasm`: el intérprete [Yaegi](https://github.com/traefik/yaegi) (Apache-2.0) para ejecutar, probar y depurar.
  - Un único punto de entrada, `internal/api.Call(método, JSON)`: lo mismo que prueban los tests es lo que corre en el navegador.
- `src/` — la extensión de JupyterLab (TypeScript): `launcher/` (comandos, iconos, Launcher, barra superior), `shared/` (clientes
  de los motores en Web Workers, archivos del explorador, notificaciones y registro de diagnóstico, ajustes, interfaz), `tools/<herramienta>/`.
- Cada motor vive en un Web Worker: escribir nunca espera al análisis. El intérprete arranca uno nuevo por ejecución, prueba o
  sesión de depuración, y «Detener» lo termina.
- Los motores se descargan la primera vez que se usa una herramienta (no al abrir JupyterLab) y se guardan en caché del navegador;
  `godev.json` lleva la versión para que cada despliegue se vea al instante.
- Errores: notificación y una línea con detalles en `.godev/diagnostico.log` del explorador.

## Probado

- Motor (Go, nativo): `cd engine && go test ./...` — inspector (etiquetas duplicadas, conversiones, cancelación de contexto,
  formatos), autocompletado (un caso por cada consejo de GoLand de completion), refactorizaciones (incluidos rechazos), módulos
  (MVS, `retract`, zip manipulado rechazado, contra un proxy y una base de sumas firmada de prueba), creador, ejecutor y depurador.
  Con red: `GODEV_NET=1 go test ./internal/gomod/` contra proxy.golang.org y sum.golang.org reales.
- Motores compilados: `node engine/tests/wasm_smoke.cjs`, `node engine/tests/runner_smoke.cjs`.
- Extensión: `node tests/unit.cjs` (lector de salida de `go test -v`, patrones, plantillas).
- En el navegador, de punta a punta: `node tests/e2e/test_go_dev_studio.js` (desde la raíz del repositorio) usa las ocho
  herramientas sobre un JupyterLite real; con `GODEV_NET=1` también `go mod tidy` y `go mod download` contra los servidores de Go.

## Limitaciones (dichas tal cual)

- **No hay `gopls`, Delve, `go vet` binario ni `staticcheck`**: necesitan un sistema operativo. Se usan las mismas bibliotecas
  (`go/types`, `x/tools/go/analysis`, `x/mod`) compiladas a WebAssembly; el depurador es el de Yaegi.
- **Ejecutar, probar y depurar usan un intérprete** (Yaegi): casi todo Go funciona, pero no `cgo`, `unsafe` avanzado, `os/exec`,
  servidores de red ni leer de la entrada estándar; algunos genéricos complejos pueden fallar. Los módulos descargados se interpretan
  desde su código fuente.
- **Cobertura**: no disponible (necesita que el compilador instrumente el código). Nunca se muestra un porcentaje.
- **Vigilar** admite rutas de variables (`a.b`, `a[2]`, `m["k"]`, `*p`, `len(a)`), no expresiones arbitrarias; etiquetas de
  `pprof` en el depurador: no disponibles.
- **La línea de `t.Errorf`** que imprime el intérprete no es la del archivo de prueba; el Test Lab quita esa referencia engañosa.
- **`go mod tidy`** hace la selección MVS sobre el grafo completo (sin la poda de módulos de Go 1.17): puede listar como
  indirectas dependencias que `go mod tidy` omitiría. El resultado es válido y todas sus sumas están verificadas.
- **Smart Refactor**: cambiar firmas y mover código no están disponibles (necesitan `gopls`); renombrar un método que cumple una
  interfaz del paquete o un tipo incrustado se rechaza en vez de hacerse a medias.
- **Bases de datos remotas** (PostgreSQL en un servidor, MySQL, MongoDB): el navegador no puede abrir conexiones TCP; no hay
  contraseñas que guardar porque los dos motores son locales.

## Construir

```bash
NODE_MODULES=<carpeta con sql.js y @electric-sql/pglite> bash scripts/build-engine.sh   # motores → engine/dist
```

```bash
PATH=<venv con jupyterlab 4.5.7>/bin:$PATH bash scripts/build-extension.sh /tmp/godev-build   # extensión → copiar su labextension/
```

En producción el Dockerfile compila los motores (etapa `godev-builder`, que además pasa `go test ./...`) y los copia a
`/var/www/html/jupyter/godev/`; la extensión ya compilada (`labextension/`) entra con `jupyter lite build`.

## Créditos y licencias

Yaegi (Apache-2.0), golang.org/x/tools y golang.org/x/mod (BSD-3-Clause), sql.js (MIT), PGlite (Apache-2.0; PostgreSQL License),
JupyterLab (BSD-3-Clause). Diseño de los paneles derivado del lenguaje visual del propio JupyterLab (sus tokens `--jp-*`, modo
oscuro incluido). Referencias de comportamiento: los ejemplos de JetBrains `golandtipsandtricks` (sin copiar su código; el
repositorio no contiene el del IDE).
