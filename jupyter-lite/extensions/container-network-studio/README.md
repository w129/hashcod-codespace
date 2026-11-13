# Container Network Studio

Ocho herramientas para **diseñar, validar, simular, analizar y exportar redes de contenedores (CNI)** desde el JupyterLab de
Hashcod Codespace (`hashcodcodespace.dev/jupyter`) o desde un JupyterLab 4 local en Windows, macOS o Linux. Sección
**«Container Network Studio»** del Launcher (ocho tarjetas con su icono) y un botón en la barra superior con el icono del dueño,
a continuación del de Vim Motion Studio, que abre el menú de las ocho herramientas.

> **Lo esencial.** Los plugins CNI configuran redes para contenedores, pero no ejecutan contenedores. Por eso hay dos modos, y
> nunca se mezclan:
> - **Modo local** (siempre, también en Windows sin Docker): diseño, validación, simulación y exportación. Todo lo simulado está
>   marcado como «simulado».
> - **Modo runtime** (opcional): solo si la extensión de servidor está instalada en un JupyterLab local **y** un adaptador encuentra
>   un runtime compatible. Los adaptadores leen redes reales; las operaciones de red reales están **desactivadas por defecto**.
>
> En `hashcodcodespace.dev/jupyter` (JupyterLite) no hay servidor: es siempre modo local, y la herramienta lo dice.

## Herramientas

| Herramienta | Qué hace de verdad | Comando · Vim |
|---|---|---|
| **Network Designer** | Editor visual con React Flow: contenedores, redes (bridge, macvlan, ipvlan, ptp, vlan, host-device, dummy, loopback), hosts externos; arrastrar de un contenedor a una red crea una interfaz, de una red a otra (o a un host) crea una ruta lógica. Inspector de propiedades, validación en vivo, zoom, minimapa, guardar/abrir proyectos (`*.cnsnet.json`), importar y exportar CNI (solo exporta lo que valida). | `cns:designer` · `:CniDesigner` |
| **IP Address Manager** | Calculadora IPv4/IPv6 (red, primera/última utilizable, broadcast, división), subred libre sugerida, rangos/gateways de host-local, direcciones estáticas, IP pedida por interfaz, tabla Subred · Dirección · Gateway · Tipo · Estado de reserva · Contenedor, duplicados y solapes, exportar IPAM. | `cns:ip` · `:CniIP` |
| **Firewall Rules Studio** | Reglas (dirección, protocolo, origen, destino, puertos, acción, prioridad), errores por campo, contradicciones, reglas redundantes y ensombrecidas, riesgos (SSH, RDP, bases de datos abiertas…), prueba de tráfico, matriz entre contenedores, comparación con una base antes de aplicar, exportación. | `cns:firewall` · `:CniFirewall` |
| **Network Monitor** | Estado y tráfico por interfaz, uso frente al límite del plugin `bandwidth`, disponibilidad de puertos publicados, eventos, historial. Fuente **Simulación** (cifras generadas, etiquetadas) o **Runtime** (solo con adaptador autorizado). Frecuencia configurable, búfer limitado, se detiene al cerrar. | `cns:monitor` · `:CniMonitor` |
| **CNI Configuration Editor** | Editor JSON con plantillas de cada familia de plugins, selector de versión, errores por campo (ruta `$.plugins[0].mode`), **veredicto de la biblioteca oficial libcni**, formateo, importar (equipo o Jupyter), exportar, comparar y «Añadir al diseño». | `cns:cni` · `:CniConfig` |
| **Network Simulator** | Asignación de IP con el **asignador real de host-local**, rutas, puertos publicados y política de acceso; pruebas de tráfico salto a salto; escenarios guardados; informe Markdown. | `cns:simulator` · `:CniSimulate` |
| **Container Connectivity Inspector** | Por qué A llega (o no) a B: interfaces, direcciones, subred común, gateway, puertos, DNS, firewall y ruta completa, con evidencia, causa probable y acción. | `cns:inspector` · `:CniInspect` |
| **Network Diagnostics Center** | Ejecuta todos los análisis (diseño, CNI + libcni, simulación, firewall, conectividad, runtime), clasifica, detalla, sugiere, guarda historial con fechas reales, compara ejecuciones y exporta JSON/Markdown y evidencia. | `cns:diagnostics` · `:CniDiagnostics` |

Además: **Nuevo plugin CNI en Go** (`cns:go-plugin`) crea un proyecto Go con la biblioteca oficial (`skel.PluginMainFuncs`,
`go.mod` con `github.com/containernetworking/cni v1.3.1`, pruebas) y abre **Go Module Manager** de Go Dev Studio.

## Arquitectura

```text
container-network-studio/
├── src/                      TypeScript (extensión de JupyterLab 4)
│   ├── index.ts              plugin: comandos, Launcher, botón, integraciones (nada pesado al arrancar)
│   ├── launcher/             registerCommands · registerLauncher · registerIcons · iconData (generado)
│   ├── core/                 lógica pura, probada en Node:
│   │   ├── ip.ts             IPv4/IPv6 (ipaddr.js + BigInt)
│   │   ├── cniSchema.ts      campos reales de cada plugin de containernetworking/plugins v1.9.0
│   │   ├── networkValidator  validación CNI por campo y de la topología
│   │   ├── topologyManager   CNI ↔ diseño, proyectos y migraciones de esquema
│   │   ├── simulationEngine  asignación (host-local real), rutas, puertos, firewall
│   │   ├── firewall.ts       evaluación, análisis y diff de políticas
│   │   ├── inspector.ts      comprobaciones de conectividad
│   │   ├── diagnostics.ts    catálogo de ids estables, ejecuciones, JSON/Markdown
│   │   ├── metrics.ts        fuentes de métricas (simulada / runtime) y búfer
│   │   └── runtimeDetector   modo local / runtime
│   ├── tools/                las ocho herramientas (Designer en React + React Flow; el resto, DOM)
│   ├── integrations/         cni.ts (motor WASM) · jupyterlab.ts (Contents API) · goDevStudio · vimMotionStudio · cniAdapters
│   ├── shared/               workspace (estado común) · models · schemas · settings · apiClient · notifications
│   ├── ui/                   dom · panel · art (dibujos vectoriales de contenedores, redes y hosts)
│   └── icons/                9 SVG (8 herramientas + icono del dueño)
├── go/                       motor en Go: bibliotecas oficiales de CNI
│   ├── cmd/cns-wasm          → go/dist/cns.wasm (navegador)
│   ├── cmd/cns-cli           → la misma lógica para el servidor (JSON por stdin)
│   ├── internal/cni          libcni.ConfListFromBytes / ConfFromBytes + tabla de versiones
│   ├── internal/ipam         asignador real de host-local sobre un almacén en memoria
│   ├── internal/runtime      capacidades honestas del motor
│   └── internal/diagnostics  ids compartidos
├── server/                   extensión de Jupyter Server (Python, opcional)
│   └── container_network_studio/{extension, handlers, services, adapters, security, audit}
├── schemas/ · examples/ · tests/ · scripts/
```

**Sin duplicar CNI.** La lectura de configuraciones usa `libcni` y la asignación de direcciones usa el `allocator` de host-local,
compilados a WebAssembly. Lo que el estudio añade (detalle por campo, orden de plugins, reglas de cada plugin, simulación,
firewall) se basa en el código fuente de los plugins (`source` de cada entrada de `cniSchema.ts`). Un detalle comprobado:
host-local **acepta** un gateway fuera de la subred; el motor no lo rechaza y el estudio lo marca como aviso.

**Por qué compila con un archivo extra.** `libcni` importa `pkg/invoke`, que no declara `ExecutableFileExtensions` para js/wasm.
`scripts/build-engine.sh` compila desde una copia temporal *vendorizada* que recibe `go/wasm-overlay/invoke_os_js.go`. No se
modifica nada del repositorio ni de la caché de módulos. En el navegador nunca se ejecuta un plugin.

## Seguridad

- El navegador nunca habla con un runtime ni con un socket de Docker o Podman. Solo usa `/cns/api/*` de la extensión de
  servidor, protegido por la autenticación de Jupyter y su XSRF.
- No hay ningún endpoint de comandos arbitrarios. Los programas (`podman`, `nerdctl`) se ejecutan con argumentos fijos y sin
  `shell=True`. Hay tiempo límite, salida acotada, como mucho 2 a la vez y validación de nombres y rutas.
- Las operaciones reales (métricas y diagnóstico en vivo) están desactivadas por defecto
  (`c.ContainerNetworkStudio.real_operations = False`). Aunque se activen, esta versión las rechaza (501) porque no incluye un
  adaptador verificado para ellas.
- Hay un registro de auditoría (`<jupyter data dir>/container-network-studio/audit.log`) con las credenciales enmascaradas. El
  token de Dokploy solo se lee de la variable `DOKPLOY_TOKEN` del servidor y solo se acepta `https`.
- El firewall es un modelo de simulación: no toca iptables, nftables ni firewalld. El plugin CNI `firewall` no recibe reglas (solo
  `backend`, `ingressPolicy` y la zona o cadena), y la exportación lo dice.

## Adaptadores de runtime

| Adaptador | Lee | Necesita | Escribe |
|---|---|---|---|
| `podman` | `podman network ls --format json`, versión | podman en el PATH | nunca |
| `containerd` | `nerdctl network ls`, versión | nerdctl en el PATH | nunca |
| `cni` | `/etc/cni/net.d` (`CNI_CONF_DIR`) y binarios de `CNI_PATH` | Linux | nunca (no ejecuta plugins) |
| `dokploy` | proyectos visibles para el token | `DOKPLOY_URL` (https) + `DOKPLOY_TOKEN` | nunca |

Cada adaptador informa: disponibilidad, sistema operativo, versión, capacidades, permisos, redes, operaciones y errores. Docker,
Podman y containerd no administran las redes igual: cada adaptador lee el formato de su propio runtime.

## Simulación frente a kernel y runtime real

El simulador es un **modelo lógico**. Diferencias conocidas:

- No hay ARP, MTU, fragmentación, conntrack, NAT real ni el orden real de iptables o nftables.
- `macvlan vepa` y `passthru` dependen del switch externo y salen como «indeterminado».
- `ptp` se modela como rutas por host.
- DHCP no se simula: depende de un servidor real.
- Las rutas entre redes solo existen si se dibujan.
- Las reservas de host-local viven en memoria del navegador, no en `/var/lib/cni/networks`.
- Que el modelo no encuentre conflictos **no prueba** que la red sea segura.

## Windows y rendimiento

- **Windows:** el modo local funciona completo sin Docker Desktop, sin VPS, sin GitHub Pages ni Codespaces, sin permisos de
  administrador y sin instalar controladores de red. Los adaptadores Linux dicen claramente que necesitan un entorno compatible
  (WSL2, VM o servidor).
- **Rendimiento:** al arrancar solo se registran comandos y un botón. Herramientas, motor WASM (5,5 MB, se descarga con la primera
  herramienta que lo use) y monitores cargan bajo demanda. No se arrancan runtimes ni se compila Go al iniciar. Cerrar una
  herramienta libera sus temporizadores.

## Instalación local y actualizaciones

```text
powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1     (Windows)
python scripts/install.py            python scripts/install.py --check   (macOS / Linux)
```

- **Integridad:** se comprueba cada archivo contra `install-manifest.json` (SHA-256) antes de tocar nada.
- **Versiones:** si la misma versión ya está, no hace nada, tampoco reinstala el paquete Python.
- **Copia de seguridad:** guarda la versión anterior (las 3 últimas) y vuelve atrás sola si JupyterLab no reconoce la nueva.
- **Servidor y motor:** instala la extensión de servidor con `pip --no-deps --no-index`, sin descargas, y copia el motor a
  `share/jupyter/container-network-studio/engine`.
- **Lo que no toca:** notebooks, proyectos y ajustes.
- **Versiones y migraciones:** la versión es independiente del resto de extensiones. Los cambios de esquema de los proyectos se
  migran de forma explícita (`deserialize` en `topologyManager.ts`); una versión desconocida se rechaza, no se adivina.
- **Distribución:** se instala desde el ZIP o la fuente local; no hace falta GitHub.

## Pruebas

| Qué | Cómo | Cubre |
|---|---|---|
| Go | `cd go && go test ./...` | validación con libcni, canonización y asignación de host-local, agotamiento, IP pedida |
| Unidad (Node) | `bash scripts/build-engine.sh && node tests/unit/run.cjs` | IPv4/IPv6, CIDR, CNI por campo y versiones, export/import aceptados por libcni, topologías, simulador con el motor real, firewall, diagnósticos, monitor, ejemplos |
| Servidor | `cd server && python -m pytest tests` | validación, sin shell, redacción de secretos, adaptadores, operaciones reales apagadas, proyectos, API autenticada, auditoría |
| Navegador | `node tests/e2e/test_container_network_studio.js` (desde la raíz del repositorio, con `JUPYTER_BUILD_DIR`) | las ocho tarjetas, el botón y su menú, las ocho herramientas de punta a punta, `:CniDiagnostics` de Vim, proyecto Go, teléfono |

## Licencias

- Código MIT (`LICENSE`).
- Dependencias: React Flow (@xyflow/react, MIT), ipaddr.js (MIT), containernetworking/cni y plugins (Apache-2.0, compilados en
  `cns.wasm`), JupyterLab (BSD-3-Clause).
- Iconos y dibujos: originales de este proyecto, en el estilo de Go Dev Studio y Vim Motion Studio; el icono del estudio es el que
  aportó el dueño.
